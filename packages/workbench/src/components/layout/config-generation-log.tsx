import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import type { ModelCallFinished } from "@infinite-canvas/shared/model-calls";
import { useGenerationLogStore } from "@workbench/stores/use-generation-log-store";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";

const kindLabels: Record<ModelCallFinished["kind"], string> = {
    image: "生图", video: "视频提交", "video-query": "视频轮询", audio: "音频", text: "文本", chat: "聊天", summary: "摘要",
};
const statusLabels: Record<ModelCallFinished["status"], string> = { success: "成功", failed: "失败", cancelled: "已取消" };

function entrySummary(entry: ModelCallFinished) {
    const time = new Date(entry.startedAt).toLocaleString("zh-CN", { hour12: false });
    const taskId = entry.response?.video?.taskId || entry.request?.taskId;
    const parts = [
        time,
        kindLabels[entry.kind],
        entry.channelName || "未知渠道",
        entry.model,
        statusLabels[entry.status],
        `${(entry.durationMs / 1000).toFixed(1)}s`,
    ];
    if (taskId) parts.push(`任务 ${taskId}`);
    if (entry.response?.taskStatus) parts.push(`轮询 ${entry.response.taskStatus}`);
    return parts.join(" · ");
}

export function ConfigGenerationLog() {
    const entries = useGenerationLogStore((state) => state.entries);
    const clear = useGenerationLogStore((state) => state.clear);
    const [copied, setCopied] = useState(false);
    const copyAll = async () => {
        try {
            await navigator.clipboard.writeText(JSON.stringify(entries, null, 2));
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            toast.error("复制失败，请手动展开条目查看", workbenchMessageOptions.error);
        }
    };
    return (
        <section>
            <div className="mb-4 flex items-center justify-between gap-3">
                <p className="text-sm leading-[22px] text-(--channel-tertiary)">
                    每次提交与轮询一条，含渠道、模型、请求摘要、响应状态与报错原文；密钥已打码，图片只记类型与大小。最多保留 200 条，存在本机浏览器。
                </p>
                <div className="flex shrink-0 gap-2">
                    <Button variant="outline" size="sm" onClick={copyAll} disabled={!entries.length}>{copied ? "已复制" : "复制全部"}</Button>
                    <Button variant="outline" size="sm" onClick={clear} disabled={!entries.length}>清空</Button>
                </div>
            </div>
            {!entries.length && <p className="text-sm text-(--channel-tertiary)">暂无记录，生成一次后这里会出现。</p>}
            <div className="flex flex-col gap-2">
                {entries.map((entry) => (
                    <details key={entry.id} className="rounded-lg border px-3 py-2">
                        <summary className="cursor-pointer text-sm leading-[22px]">
                            {entrySummary(entry)}
                            {entry.errorMessage && <span className="block text-red-500">{entry.errorMessage}</span>}
                        </summary>
                        <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-all text-xs leading-5">{JSON.stringify(entry, null, 2)}</pre>
                    </details>
                ))}
            </div>
        </section>
    );
}
