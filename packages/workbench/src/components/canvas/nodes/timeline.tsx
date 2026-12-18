import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { ChevronLeft, ChevronRight, Clapperboard, Download, Music, Pause, Play, RotateCcw } from "lucide-react";
import type { CanvasNodeContentProps } from "@infinite-canvas/plugin-sdk";
import { canvasApply } from "@infinite-canvas/plugin-sdk/builtin";
import { CanvasNodeType } from "@infinite-canvas/shared/canvas/schema/canvas";
import { getPluginErrorMessage } from "@infinite-canvas/shared/plugins";
import { readNodeResource } from "@workbench/lib/canvas/node-registry";

// 饭与日子画布新增：时间线节点（轻量剪辑）。
// 把多个视频（或图片）节点连进来排序，预览连播，段间 0.5 秒叠化转场，浏览器内实时录制导出 MP4。
// 音频节点连入作配乐（预览同步播放、导出混入音轨并结尾淡出）；每段可编辑字幕，预览与导出底部居中显示。
const TRANSITION = 0.5;
// 元素接力转场：叠化 / 涟漪放大（花瓣落水）/ 水珠滑落（荷叶水珠带出下一景）/ 季节变换（同机位）/ 升空穿云 / 日落星空。
const TRANSITIONS = [
    { id: "dissolve", label: "叠化" },
    { id: "ripple", label: "涟漪放大" },
    { id: "droplet", label: "水珠滑落" },
    { id: "season", label: "季节变换" },
    { id: "rise", label: "升空穿云" },
    { id: "nightfall", label: "日落星空" },
] as const;
type TransitionId = typeof TRANSITIONS[number]["id"];
const IMAGE_SECONDS = 3;

type Clip = {
    id: string;
    title: string;
    kind: "video" | "image";
    key: string;
    storageKey?: string;
    url?: string;
};
type LoadedClip = Clip & { src: string; duration: number; width: number; height: number };

function probeVideo(src: string): Promise<{ duration: number; width: number; height: number }> {
    return new Promise((resolve, reject) => {
        const video = document.createElement("video");
        video.preload = "metadata";
        video.muted = true;
        video.onloadedmetadata = () => resolve({ duration: Number.isFinite(video.duration) ? video.duration : 5, width: video.videoWidth || 720, height: video.videoHeight || 1280 });
        video.onerror = () => reject(new Error("视频读取失败"));
        video.src = src;
    });
}
function probeImage(src: string): Promise<{ duration: number; width: number; height: number }> {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve({ duration: IMAGE_SECONDS, width: image.naturalWidth || 720, height: image.naturalHeight || 1280 });
        image.onerror = () => reject(new Error("图片读取失败"));
        image.src = src;
    });
}
function drawCover(ctx: CanvasRenderingContext2D, source: CanvasImageSource, sw: number, sh: number, w: number, h: number, zoom = 1, dx = 0, dy = 0) {
    const scale = Math.max(w / sw, h / sh) * zoom;
    const dw = sw * scale, dh = sh * scale;
    ctx.drawImage(source, (w - dw) / 2 + dx, (h - dh) / 2 + dy, dw, dh);
}
// 导出时按转场类型绘制 incoming 片段，progress 0→1。
function drawTransition(ctx: CanvasRenderingContext2D, type: TransitionId, progress: number, draw: (zoom: number, dx: number, dy: number) => void, w: number, h: number) {
    const p = Math.min(1, Math.max(0, progress));
    ctx.save();
    try {
        if (type === "ripple") {
            ctx.beginPath();
            ctx.arc(w / 2, h * 0.65, p * Math.hypot(w, h) * 0.75, 0, Math.PI * 2);
            ctx.clip();
            draw(1 + 0.08 * (1 - p), 0, 0);
        } else if (type === "droplet") {
            ctx.beginPath();
            ctx.rect(0, 0, w, p * h);
            ctx.clip();
            draw(1, 0, -(1 - p) * h * 0.06);
        } else if (type === "season") {
            ctx.globalAlpha = p;
            ctx.filter = `saturate(${0.35 + 0.65 * p}) brightness(${0.85 + 0.15 * p})`;
            draw(1 + 0.03 * (1 - p), 0, 0);
        } else if (type === "rise") {
            ctx.globalAlpha = p;
            draw(1 + 0.05 * (1 - p), 0, -(1 - p) * h * 0.08);
        } else if (type === "nightfall") {
            ctx.globalAlpha = p;
            ctx.filter = `brightness(${0.3 + 0.7 * p})`;
            draw(1, 0, 0);
            ctx.globalAlpha = Math.sin(Math.PI * p) * 0.35;
            ctx.fillStyle = "#000";
            ctx.fillRect(0, 0, w, h);
        } else {
            ctx.globalAlpha = p;
            draw(1, 0, 0);
        }
    } catch { /* 帧未就绪 */ }
    ctx.restore();
}
// 预览时 incoming/outgoing 的 CSS 样式（与导出效果对应）。
function previewStyle(type: TransitionId, role: "in" | "out" | "idle"): React.CSSProperties {
    const base: React.CSSProperties = { transition: `opacity ${TRANSITION}s linear, transform ${TRANSITION}s linear, clip-path ${TRANSITION}s linear, filter ${TRANSITION}s linear` };
    if (role === "idle") return { ...base, opacity: 0, clipPath: type === "ripple" ? "circle(0% at 50% 65%)" : type === "droplet" ? "inset(0 0 100% 0)" : undefined, transform: type === "rise" ? "translateY(-6%) scale(1.05)" : undefined, filter: type === "season" ? "saturate(0.35) brightness(0.85)" : type === "nightfall" ? "brightness(0.3)" : undefined };
    if (role === "in") return { ...base, opacity: 1, clipPath: type === "ripple" ? "circle(120% at 50% 65%)" : type === "droplet" ? "inset(0 0 0% 0)" : undefined, transform: "translateY(0) scale(1)", filter: "saturate(1) brightness(1)" };
    return { ...base, opacity: 1, transform: type === "rise" ? "translateY(5%) scale(1.05)" : undefined, filter: type === "nightfall" ? "brightness(0.35)" : undefined };
}

function drawSubtitle(ctx: CanvasRenderingContext2D, text: string, w: number, h: number) {
    const value = text.trim();
    if (!value) return;
    const fontSize = Math.max(20, Math.round(h * 0.032));
    ctx.font = `600 ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    const maxWidth = w * 0.88;
    const lines: string[] = [];
    let line = "";
    for (const char of value) {
        if (line && ctx.measureText(line + char).width > maxWidth) { lines.push(line); line = char; }
        else line += char;
    }
    if (line) lines.push(line);
    const lineHeight = fontSize * 1.35;
    lines.forEach((item, index) => {
        const y = h - h * 0.055 - (lines.length - 1 - index) * lineHeight;
        ctx.lineWidth = Math.max(3, fontSize / 7);
        ctx.strokeStyle = "rgba(0,0,0,0.75)";
        ctx.strokeText(item, w / 2, y);
        ctx.fillStyle = "#fff";
        ctx.fillText(item, w / 2, y);
    });
}

export function TimelineContent({ ctx }: CanvasNodeContentProps) {
    const { node, theme } = ctx;
    const [, setRevision] = useState(0);
    useEffect(() => ctx.subscribe(() => setRevision((value) => value + 1)), [ctx]);

    const clips = useMemo<Clip[]>(() => {
        const upstream = ctx.getUpstream().filter((item) => item.type === CanvasNodeType.Video || item.type === CanvasNodeType.Image);
        const byId = new Map<string, Clip>();
        for (const item of upstream) {
            const resource = readNodeResource(item, "render", ctx.scope);
            if (!resource || (resource.kind !== "video" && resource.kind !== "image") || !(resource.storageKey || resource.url)) continue;
            byId.set(item.id, {
                id: item.id, title: item.title, kind: resource.kind,
                key: `${item.id}|${resource.storageKey || ""}|${resource.url || ""}`,
                storageKey: resource.storageKey, url: resource.url,
            });
        }
        const order = node.metadata?.timelineOrder || [];
        const ordered = order.filter((id) => byId.has(id)).map((id) => byId.get(id)!);
        for (const clip of byId.values()) if (!order.includes(clip.id)) ordered.push(clip);
        return ordered;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ctx, node.metadata?.timelineOrder, ctx.getConnections().length, ctx.getUpstream().map((item) => `${item.id}:${item.metadata?.storageKey || item.metadata?.content || ""}`).join(",")]);

    const music = useMemo(() => {
        const item = ctx.getUpstream().find((entry) => entry.type === CanvasNodeType.Audio);
        if (!item) return null;
        const resource = readNodeResource(item, "render", ctx.scope);
        if (!resource || resource.kind !== "audio" || !(resource.storageKey || resource.url)) return null;
        return { id: item.id, title: item.title, key: `${item.id}|${resource.storageKey || ""}|${resource.url || ""}`, storageKey: resource.storageKey, url: resource.url };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ctx, ctx.getConnections().length, ctx.getUpstream().map((item) => `${item.id}:${item.metadata?.storageKey || item.metadata?.content || ""}`).join(",")]);
    const [musicSrc, setMusicSrc] = useState("");
    useEffect(() => {
        if (!music) { setMusicSrc(""); return; }
        let cancelled = false;
        const controller = new AbortController();
        void ctx.media.read(music.storageKey, music.url, controller.signal)
            .then((blob) => { if (!cancelled) setMusicSrc(URL.createObjectURL(blob)); })
            .catch((error) => { if (!cancelled && !controller.signal.aborted) console.error("[timeline] load music", error); });
        return () => { cancelled = true; controller.abort(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [music?.key]);

    const savedSubtitles = node.metadata?.timelineSubtitles || {};
    const [draftSubtitles, setDraftSubtitles] = useState<Record<string, string>>({});
    const subtitles = { ...savedSubtitles, ...draftSubtitles };
    const [editing, setEditing] = useState(0);
    const transitionOf = (clipId: string): TransitionId => {
        const value = node.metadata?.timelineTransitions?.[clipId];
        return TRANSITIONS.some((item) => item.id === value) ? value as TransitionId : "dissolve";
    };
    const saveTransition = (clipId: string, type: TransitionId) => {
        const next = { ...(node.metadata?.timelineTransitions || {}), [clipId]: type };
        void ctx.commands.execute(canvasApply, { ops: [{ type: "update_node", id: node.id, metadata: { timelineTransitions: next } }] }, { scope: ctx.scope })
            .catch((error) => { if (!ctx.scope.signal.aborted) toast.error(getPluginErrorMessage(error), workbenchMessageOptions.error); });
    };
    const saveSubtitle = (clipId: string, text: string) => {
        const next = { ...savedSubtitles, [clipId]: text };
        if (!text.trim()) delete next[clipId];
        void ctx.commands.execute(canvasApply, { ops: [{ type: "update_node", id: node.id, metadata: { timelineSubtitles: next } }] }, { scope: ctx.scope })
            .catch((error) => { if (!ctx.scope.signal.aborted) toast.error(getPluginErrorMessage(error), workbenchMessageOptions.error); });
    };

    const [loaded, setLoaded] = useState<Record<string, LoadedClip>>({});
    const loadedRef = useRef<Record<string, LoadedClip>>({});
    useEffect(() => {
        let cancelled = false;
        const controller = new AbortController();
        for (const clip of clips) {
            if (loadedRef.current[clip.key]) continue;
            void (async () => {
                try {
                    const blob = clip.kind === "video"
                        ? await ctx.media.read(clip.storageKey, clip.url, controller.signal)
                        : await ctx.images.read(clip.storageKey, clip.url, controller.signal);
                    const src = URL.createObjectURL(blob);
                    const meta = clip.kind === "video" ? await probeVideo(src) : await probeImage(src);
                    if (cancelled) { URL.revokeObjectURL(src); return; }
                    const entry: LoadedClip = { ...clip, src, ...meta };
                    loadedRef.current = { ...loadedRef.current, [clip.key]: entry };
                    setLoaded(loadedRef.current);
                } catch (error) {
                    if (!cancelled && !controller.signal.aborted) console.error("[timeline] load clip", clip.title, error);
                }
            })();
        }
        return () => { cancelled = true; controller.abort(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [clips.map((clip) => clip.key).join(",")]);

    const ready = clips.map((clip) => loaded[clip.key]).filter(Boolean) as LoadedClip[];
    const allReady = clips.length > 0 && ready.length === clips.length;
    const total = ready.reduce((sum, clip) => sum + clip.duration, 0) - Math.max(0, ready.length - 1) * TRANSITION;

    // ---- 预览连播 + 叠化 ----
    const mediaRefs = useRef(new Map<string, HTMLVideoElement>());
    const musicRef = useRef<HTMLAudioElement | null>(null);
    const timers = useRef<number[]>([]);
    const [playing, setPlaying] = useState(false);
    const [active, setActive] = useState(0);
    const [fading, setFading] = useState<number | null>(null);
    const stateRef = useRef({ playing, active, fading });
    stateRef.current = { playing, active, fading };

    const clearTimers = () => { timers.current.forEach((timer) => window.clearTimeout(timer)); timers.current = []; };
    const later = (fn: () => void, ms: number) => { timers.current.push(window.setTimeout(fn, ms)); };
    useEffect(() => () => clearTimers(), []);

    const playClip = (index: number) => {
        const clip = ready[index];
        if (!clip) return;
        if (clip.kind === "video") {
            const element = mediaRefs.current.get(clip.id);
            if (element) { element.currentTime = 0; void element.play().catch(() => undefined); }
        } else if (index < ready.length - 1) {
            later(() => beginTransition(index + 1), Math.max(0, (clip.duration - TRANSITION) * 1000));
        } else {
            later(() => stopPlayback(), clip.duration * 1000);
        }
    };
    const beginTransition = (next: number) => {
        if (!stateRef.current.playing || stateRef.current.fading !== null || next >= ready.length) return;
        setFading(next);
        playClip(next);
        later(() => {
            const previous = ready[stateRef.current.active];
            if (previous?.kind === "video") mediaRefs.current.get(previous.id)?.pause();
            setActive(next);
            setFading(null);
        }, TRANSITION * 1000);
    };
    const stopPlayback = () => {
        clearTimers();
        setPlaying(false);
        setFading(null);
        mediaRefs.current.forEach((element) => element.pause());
        musicRef.current?.pause();
    };
    const startPlayback = (from = 0) => {
        if (!allReady) return;
        clearTimers();
        mediaRefs.current.forEach((element) => { element.pause(); element.currentTime = 0; });
        setActive(from);
        setFading(null);
        setPlaying(true);
        if (musicRef.current) {
            const offset = ready.slice(0, from).reduce((sum, clip) => sum + clip.duration - TRANSITION, 0);
            musicRef.current.currentTime = Math.max(0, offset);
            void musicRef.current.play().catch(() => undefined);
        }
        stateRef.current = { playing: true, active: from, fading: null };
        playClip(from);
    };
    const togglePlayback = () => {
        if (playing) { stopPlayback(); return; }
        startPlayback(active >= ready.length ? 0 : active);
    };

    const move = (index: number, direction: -1 | 1) => {
        const target = index + direction;
        if (target < 0 || target >= clips.length) return;
        const order = clips.map((clip) => clip.id);
        [order[index], order[target]] = [order[target], order[index]];
        void ctx.commands.execute(canvasApply, { ops: [{ type: "update_node", id: node.id, metadata: { timelineOrder: order } }] }, { scope: ctx.scope })
            .catch((error) => { if (!ctx.scope.signal.aborted) toast.error(getPluginErrorMessage(error), workbenchMessageOptions.error); });
    };

    // ---- 浏览器内导出（实时录制，叠化转场）----
    const [exporting, setExporting] = useState<number | null>(null);
    const exportCancel = useRef(false);
    const exportVideo = async () => {
        if (!allReady || exporting !== null) return;
        stopPlayback();
        exportCancel.current = false;
        const first = ready[0];
        const scale = Math.min(1, 1080 / first.width, 1920 / first.height);
        const width = Math.max(2, Math.round(first.width * scale / 2) * 2);
        const height = Math.max(2, Math.round(first.height * scale / 2) * 2);
        const canvas = document.createElement("canvas");
        canvas.width = width; canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) return;
        const mime = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"]
            .find((candidate) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(candidate));
        if (!mime) { toast.error("当前浏览器不支持视频录制导出", workbenchMessageOptions.error); return; }
        const stream = canvas.captureStream(30);
        const elements = ready.map((clip) => {
            if (clip.kind === "image") { const image = new Image(); image.src = clip.src; return image; }
            const video = document.createElement("video");
            video.src = clip.src; video.playsInline = true; video.preload = "auto";
            return video;
        });
        let audioContext: AudioContext | null = null;
        let musicElement: HTMLAudioElement | null = null;
        let musicGain: GainNode | null = null;
        try {
            audioContext = new AudioContext();
            const destination = audioContext.createMediaStreamDestination();
            let hasAudio = false;
            if (musicSrc) {
                musicElement = new Audio(musicSrc);
                musicElement.loop = true;
                musicGain = audioContext.createGain();
                audioContext.createMediaElementSource(musicElement).connect(musicGain).connect(destination);
                hasAudio = true;
            }
            for (const element of elements) {
                if (element instanceof HTMLVideoElement) {
                    try { audioContext.createMediaElementSource(element).connect(destination); hasAudio = true; } catch { /* 无音轨 */ }
                }
            }
            if (hasAudio) destination.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
        } catch { audioContext = null; }
        const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
        const chunks: Blob[] = [];
        recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
        const offsets: number[] = [];
        ready.reduce((sum, clip, index) => { offsets[index] = sum - index * TRANSITION; return sum + clip.duration; }, 0);
        const started = new Set<number>();
        setExporting(0);
        recorder.start(250);
        if (musicElement) { musicElement.currentTime = 0; void musicElement.play().catch(() => undefined); }
        const startAt = performance.now();
        await new Promise<void>((resolve) => {
            const frame = () => {
                const t = (performance.now() - startAt) / 1000;
                if (exportCancel.current || t >= total) { resolve(); return; }
                setExporting(Math.min(99, Math.round(t / total * 100)));
                if (musicGain && audioContext) musicGain.gain.value = Math.min(1, Math.max(0, total - t));
                context.fillStyle = "#000";
                context.fillRect(0, 0, width, height);
                ready.forEach((clip, index) => {
                    const local = t - offsets[index];
                    if (local < 0 || local > clip.duration) return;
                    const element = elements[index];
                    if (element instanceof HTMLVideoElement && !started.has(index)) {
                        started.add(index);
                        element.currentTime = 0;
                        void element.play().catch(() => undefined);
                    }
                    const zoom = clip.kind === "image" ? 1 + 0.05 * (local / clip.duration) : 1;
                    if (index > 0 && local < TRANSITION) {
                        drawTransition(context, transitionOf(clip.id), local / TRANSITION,
                            (extraZoom, dx, dy) => drawCover(context, element, clip.width, clip.height, width, height, zoom * extraZoom, dx, dy), width, height);
                    } else {
                        try { drawCover(context, element, clip.width, clip.height, width, height, zoom); } catch { /* 帧未就绪 */ }
                    }
                });
                const current = ready.reduce((found, clip, index) => {
                    const local = t - offsets[index];
                    return local >= 0 && local <= clip.duration ? index : found;
                }, -1);
                if (current >= 0) drawSubtitle(context, subtitles[ready[current].id] || "", width, height);
                requestAnimationFrame(frame);
            };
            requestAnimationFrame(frame);
        });
        elements.forEach((element) => { if (element instanceof HTMLVideoElement) element.pause(); });
        musicElement?.pause();
        await new Promise<void>((resolve) => { recorder.onstop = () => resolve(); recorder.stop(); });
        await audioContext?.close().catch(() => undefined);
        setExporting(null);
        if (exportCancel.current) { toast.info("已取消导出", workbenchMessageOptions.info); return; }
        const blob = new Blob(chunks, { type: mime.split(";")[0] });
        const extension = mime.includes("mp4") ? "mp4" : "webm";
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = `${node.title || "时间线"}.${extension}`;
        link.click();
        later(() => URL.revokeObjectURL(link.href), 5000);
        toast.success(extension === "mp4" ? "MP4 已导出" : "浏览器不支持 MP4，已导出 WebM", workbenchMessageOptions.success);
    };

    const stop = {
        onMouseDown: (event: React.MouseEvent) => event.stopPropagation(),
        onPointerDown: (event: React.PointerEvent) => event.stopPropagation(),
        onWheel: (event: React.WheelEvent) => event.stopPropagation(),
    };
    const buttonClass = "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition hover:opacity-80 disabled:opacity-40";

    return (
        <div className="flex h-full w-full flex-col overflow-hidden rounded-2xl" style={{ background: theme.node.fill, color: theme.node.text }}>
            <div className="relative min-h-0 flex-1 bg-black" style={{ containerType: "inline-size" }}>
                {ready.length === 0 ? (
                    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center" style={{ color: theme.node.placeholder }}>
                        <Clapperboard className="size-8 opacity-40" />
                        <span className="text-sm">把视频节点连到时间线</span>
                        <span className="text-xs opacity-70">连入的片段按顺序连播，段间 0.5 秒叠化转场，可导出 MP4；音频节点连入作配乐，每段可加字幕</span>
                    </div>
                ) : ready.map((clip, index) => {
                    const role = index === fading ? "in" : index === active ? (fading !== null ? "out" : "in") : "idle";
                    const style: React.CSSProperties = {
                        ...previewStyle(transitionOf(clip.id), role),
                        zIndex: index === fading ? 2 : 1,
                        pointerEvents: "none",
                    };
                    return clip.kind === "video" ? (
                        <video key={clip.key} ref={(element) => { if (element) mediaRefs.current.set(clip.id, element); else mediaRefs.current.delete(clip.id); }}
                            src={clip.src} playsInline preload="auto" className="absolute inset-0 h-full w-full object-contain" style={style}
                            onTimeUpdate={(event) => {
                                if (!stateRef.current.playing || index !== stateRef.current.active) return;
                                const element = event.currentTarget;
                                if (element.duration - element.currentTime <= TRANSITION && index < ready.length - 1) beginTransition(index + 1);
                            }}
                            onEnded={() => {
                                if (!stateRef.current.playing) return;
                                if (index === ready.length - 1 && stateRef.current.fading === null) stopPlayback();
                                else if (index === stateRef.current.active && stateRef.current.fading === null) beginTransition(index + 1);
                            }} />
                    ) : (
                        <img key={clip.key} src={clip.src} alt={clip.title} draggable={false}
                            className="absolute inset-0 h-full w-full object-contain" style={style} />
                    );
                })}
                {musicSrc ? <audio ref={musicRef} src={musicSrc} loop preload="auto" /> : null}
                {(() => {
                    const shown = ready[fading ?? active];
                    const text = shown ? (subtitles[shown.id] || "").trim() : "";
                    return text ? (
                        <div className="pointer-events-none absolute inset-x-0 bottom-[5.5%] z-10 px-[6%] text-center font-semibold text-white"
                            style={{ fontSize: "clamp(13px, 2.2cqw, 28px)", lineHeight: 1.35, textShadow: "0 1px 3px rgba(0,0,0,0.9), 0 0 8px rgba(0,0,0,0.7)" }}>{text}</div>
                    ) : null;
                })()}
                {exporting !== null ? (
                    <div className="absolute inset-x-0 bottom-0 z-10 bg-black/70 px-4 py-2 text-xs text-white">
                        导出中 {exporting}%（实时录制，请勿切走页面）
                        <div className="mt-1 h-1 overflow-hidden rounded bg-white/20"><div className="h-full bg-white transition-all" style={{ width: `${exporting}%` }} /></div>
                    </div>
                ) : null}
            </div>
            <div className="thin-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto px-3 pt-2" {...stop}>
                {clips.length === 0 ? <span className="text-xs opacity-50">暂无片段</span> : clips.map((clip, index) => (
                    <span key={clip.id} className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-full py-0.5 pl-2 pr-0.5 text-[11px]"
                        style={{ background: index === active && playing ? theme.node.activeStroke : "rgba(127,127,127,0.18)", color: index === active && playing ? "#fff" : undefined, outline: index === editing ? `1px solid ${theme.node.activeStroke}` : undefined }}
                        onClick={() => { setEditing(index); setActive(index); }}>
                        {index + 1}. {clip.title}{loaded[clip.key] ? ` ${loaded[clip.key].duration.toFixed(1)}s` : " …"}{subtitles[clip.id]?.trim() ? " ·字幕" : ""}
                        <button type="button" aria-label="前移" className="rounded-full p-0.5 hover:opacity-70 disabled:opacity-30" disabled={index === 0} onClick={() => move(index, -1)}><ChevronLeft className="size-3.5" /></button>
                        <button type="button" aria-label="后移" className="rounded-full p-0.5 hover:opacity-70 disabled:opacity-30" disabled={index === clips.length - 1} onClick={() => move(index, 1)}><ChevronRight className="size-3.5" /></button>
                    </span>
                ))}
            </div>
            <div className="flex shrink-0 items-center gap-2 px-3 pt-1.5" {...stop}>
                <span className="inline-flex shrink-0 items-center gap-1 text-[11px] opacity-60"><Music className="size-3.5" />{music ? `配乐：${music.title}` : "连音频节点作配乐"}</span>
                {clips[editing] && editing > 0 ? (
                    <select value={transitionOf(clips[editing].id)} aria-label="转入转场"
                        className="h-7 shrink-0 rounded-full bg-transparent px-2 text-xs outline-none"
                        style={{ border: `1px solid ${theme.toolbar.border}`, color: theme.node.text }}
                        onChange={(event) => saveTransition(clips[editing].id, event.target.value as TransitionId)}>
                        {TRANSITIONS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                    </select>
                ) : null}
                {clips[editing] ? (
                    <input value={subtitles[clips[editing].id] || ""} placeholder={`第 ${editing + 1} 段字幕（点上方片段切换）`}
                        className="h-7 min-w-0 flex-1 rounded-full bg-transparent px-3 text-xs outline-none"
                        style={{ border: `1px solid ${theme.toolbar.border}`, color: theme.node.text }}
                        onChange={(event) => setDraftSubtitles((draft) => ({ ...draft, [clips[editing].id]: event.target.value }))}
                        onBlur={(event) => saveSubtitle(clips[editing].id, event.target.value)}
                        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />
                ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-2 px-3 py-2.5" {...stop}>
                <button type="button" className={buttonClass} style={{ background: theme.toolbar.panel, border: `1px solid ${theme.toolbar.border}` }}
                    disabled={!allReady || exporting !== null} onClick={togglePlayback}>
                    {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}{playing ? "暂停" : "连播预览"}
                </button>
                <button type="button" className={buttonClass} style={{ background: theme.toolbar.panel, border: `1px solid ${theme.toolbar.border}` }}
                    disabled={!allReady || exporting !== null} onClick={() => startPlayback(0)}>
                    <RotateCcw className="size-3.5" />重播
                </button>
                <span className="text-xs opacity-60">{clips.length} 段 · 共 {total.toFixed(1)}s · 转场 0.5s</span>
                <span className="flex-1" />
                {exporting !== null ? (
                    <button type="button" className={buttonClass} style={{ background: "#dc2626", color: "#fff" }} onClick={() => { exportCancel.current = true; }}>取消导出</button>
                ) : (
                    <button type="button" className={buttonClass} style={{ background: theme.node.activeStroke, color: "#fff" }}
                        disabled={!allReady} onClick={() => void exportVideo()}>
                        <Download className="size-3.5" />导出 MP4
                    </button>
                )}
            </div>
        </div>
    );
}
