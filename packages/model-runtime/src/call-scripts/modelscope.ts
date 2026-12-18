import type { CallScript } from "@infinite-canvas/shared/models";
import { createCallScriptSource } from "./template.js";

// 魔搭 API-Inference 视频：异步提交 + 带任务类型头轮询，与生图同一套异步规范。
export const modelscopeScripts: CallScript[] = [
    {
        id: "modelscope-video",
        name: "ModelScope魔搭视频",
        description: "POST /v1/videos/generations\n异步提交，GET /v1/tasks/{id} 轮询（X-ModelScope-Task-Type: video_generation）。",
        capability: "video",
        source: createCallScriptSource("video", String.raw`const { model, prompt, images, videos, audios, taskId, options, utils } = params;
// taskId 为空时提交异步任务；有值时查询一次，应用负责持续轮询与恢复。
if (taskId) {
    const state = await utils.http.get("/tasks/" + encodeURIComponent(taskId), {
        headers: { "X-ModelScope-Task-Type": "video_generation" },
    });
    if (state.task_status === "SUCCEED" || state.task_status === "SUCCESS") {
        const url =
            state.outputs?.url ||
            state.output?.video_url ||
            state.video_url ||
            state.output_videos?.[0];
        if (url) {
            return {
                status: "completed",
                result: { url },
            };
        }
        return { status: "failed" };
    }
    if (state.task_status === "FAILED" || state.task_status === "FAILURE") {
        return { status: "failed" };
    }
    return { status: "pending" };
}
if (videos.length || audios.length) {
    throw new Error("SCRIPT_VIDEO_REFERENCES_UNSUPPORTED");
}
const body = {
    model,
    prompt,
    duration: Number(options.seconds) || 5,
};
if (options.size) {
    body.size = options.size;
}
if (images.length) {
    body.media = [];
    for (const image of images) {
        body.media.push({
            type: "image",
            url: /^https?:\/\//i.test(image) ? image : await utils.toDataUrl(image),
        });
    }
}
const created = await utils.http.post("/videos/generations", body, {
    headers: { "X-ModelScope-Async-Mode": "true" },
});
const id = created.task_id || created.id;
if (!id) {
    const detail = created.errors || created.message || created.error?.message;
    throw new Error(detail ? "video request failed: " + detail : "video request failed");
}
return { id };`),
    },
];
