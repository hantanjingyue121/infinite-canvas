import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Upload } from "lucide-react";
import { prepareImage } from "@workbench/lib/canvas/canvas-session-media";
import { imageMetadata } from "@workbench/lib/canvas/canvas-node-factory";
import { loadImagePreview, previewUrlFor, subscribeImagePreviews, getImagePreviewRevision } from "@workbench/services/image-storage";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import type { CanvasNodeContentProps } from "@infinite-canvas/plugin-sdk";
import { canvasApply } from "@infinite-canvas/plugin-sdk/builtin";
import { getPluginErrorMessage } from "@infinite-canvas/shared/plugins";

// 饭与日子画布新增节点：便签（对齐即梦黄色便签）与主体（轻量角色一致性：主图 + 描述，连到生成节点作参考）。

function useNodeMetadataPatch(ctx: CanvasNodeContentProps["ctx"]) {
    return (metadata: Record<string, unknown>) => {
        void ctx.commands.execute(canvasApply, { ops: [{ type: "update_node", id: ctx.node.id, metadata }] }, { scope: ctx.scope })
            .catch((error) => { if (!ctx.scope.signal.aborted) toast.error(getPluginErrorMessage(error), workbenchMessageOptions.error); });
    };
}

function useEditing() {
    const [editing, setEditing] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!editing) return;
        const outside = (event: PointerEvent) => { if (event.target instanceof Node && !root.current?.contains(event.target)) setEditing(false); };
        window.addEventListener("pointerdown", outside, true);
        return () => window.removeEventListener("pointerdown", outside, true);
    }, [editing]);
    return { editing, setEditing, root };
}

export function NoteContent({ ctx }: CanvasNodeContentProps) {
    const { node } = ctx;
    const patch = useNodeMetadataPatch(ctx);
    const { editing, setEditing, root } = useEditing();
    const content = node.metadata?.content || "";
    return (
        <div ref={root} className="h-full w-full overflow-hidden rounded-2xl" style={{ background: "#fde68a", color: "#451a03" }}
            onDoubleClick={(event) => { event.stopPropagation(); setEditing(true); }}>
            {editing ? (
                <textarea autoFocus className="thin-scrollbar h-full w-full resize-none bg-transparent p-4 text-sm leading-6 outline-none select-text"
                    value={content} placeholder="写点什么…" aria-label="便签内容"
                    onChange={(event) => patch({ content: event.target.value })}
                    onBlur={() => setEditing(false)}
                    onKeyDown={(event) => { if (event.key === "Escape") setEditing(false); }}
                    onMouseDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()} onWheel={(event) => event.stopPropagation()} />
            ) : (
                <div className="thin-scrollbar h-full w-full overflow-y-auto whitespace-pre-wrap break-words p-4 text-sm leading-6" onWheel={(event) => event.stopPropagation()}>
                    {content || <span className="opacity-50">双击编辑便签</span>}
                </div>
            )}
        </div>
    );
}

export function SubjectContent({ ctx }: CanvasNodeContentProps) {
    const { node, theme } = ctx;
    const patch = useNodeMetadataPatch(ctx);
    const { editing, setEditing, root } = useEditing();
    const imageUrl = node.metadata?.content || "";
    const storageKey = node.metadata?.storageKey;
    useSyncExternalStore(subscribeImagePreviews, getImagePreviewRevision);
    useEffect(() => { if (storageKey) void loadImagePreview(storageKey); }, [storageKey]);
    const preview = previewUrlFor(storageKey) || imageUrl;
    const fileRef = useRef<HTMLInputElement>(null);
    const upload = async (file: File) => {
        try {
            const image = await prepareImage(file, ctx.scope.signal);
            patch({ ...imageMetadata(image), content: image.url ?? "" });
        } catch (error) {
            if (!ctx.scope.signal.aborted) toast.error(getPluginErrorMessage(error), workbenchMessageOptions.error);
        }
    };
    const description = (node.metadata as { subjectDescription?: string } | undefined)?.subjectDescription || "";
    const stop = { onMouseDown: (event: React.MouseEvent) => event.stopPropagation(), onPointerDown: (event: React.PointerEvent) => event.stopPropagation(), onWheel: (event: React.WheelEvent) => event.stopPropagation() };
    return (
        <div ref={root} className="flex h-full w-full flex-col overflow-hidden rounded-2xl" style={{ background: theme.node.fill, color: theme.node.text }}
            onDoubleClick={(event) => { event.stopPropagation(); setEditing(true); }}>
            <div className="relative min-h-0 flex-1">
                {preview ? <img src={preview} alt={node.title} className="absolute inset-0 h-full w-full object-cover" draggable={false} />
                    : <div className="flex h-full items-center justify-center px-4 text-center text-xs opacity-60">主体主图未设置<br />双击上传主图或填写地址与描述</div>}
                <span className="absolute left-2 top-2 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white">@{node.title}</span>
            </div>
            {editing ? (
                <div className="flex shrink-0 flex-col gap-1.5 p-2" {...stop}>
                    <div className="flex gap-1.5">
                        <input className="min-w-0 flex-1 rounded-lg bg-black/10 px-2 py-1.5 text-xs outline-none select-text dark:bg-white/10" value={imageUrl}
                            placeholder="主图地址（图片 URL）" aria-label="主体主图地址"
                            onChange={(event) => patch({ content: event.target.value, storageKey: "" })} />
                        <button type="button" className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-black/10 px-2 py-1.5 text-xs hover:opacity-80 dark:bg-white/10"
                            onClick={() => fileRef.current?.click()}><Upload className="size-3.5" />上传主图</button>
                        <input ref={fileRef} type="file" accept="image/*" className="hidden" aria-label="上传主体主图"
                            onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void upload(file); }} />
                    </div>
                    <textarea className="thin-scrollbar h-16 w-full resize-none rounded-lg bg-black/10 px-2 py-1.5 text-xs leading-5 outline-none select-text dark:bg-white/10" value={description}
                        placeholder="主体描述：外貌、发型、服装、风格，生成时保持一致" aria-label="主体描述"
                        onChange={(event) => patch({ subjectDescription: event.target.value })}
                        onKeyDown={(event) => { if (event.key === "Escape") setEditing(false); }} />
                </div>
            ) : (
                <div className="thin-scrollbar max-h-20 shrink-0 overflow-y-auto whitespace-pre-wrap break-words px-3 py-2 text-xs leading-5" onWheel={(event) => event.stopPropagation()}>
                    {description || <span className="opacity-50">连到图片/视频节点，生成时以主图为参考保持角色一致</span>}
                </div>
            )}
        </div>
    );
}
