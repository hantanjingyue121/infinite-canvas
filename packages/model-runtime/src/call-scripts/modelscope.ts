import type { CallScript } from "@infinite-canvas/shared/models";
import { createCallScriptSource } from "./template.js";

// 魔搭 API-Inference 视频：异步提交 + 带任务类型头轮询，与生图同一套异步规范。
// 2026-12-18 实测：视频端点只支持 Wan-AI/Wan2.1-T2V-1.3B 与 MiniMax/MiniMax-H3，
// Wan2.2 系列 ID 一律报 unsupported video model，故 Wan 模型自动映射到 1.3B。
// 参考图 media=[{type:"image",url}]，url 必须是可信域名（modelscope.cn / 阿里云 OSS）的
// HTTPS 链接，data URL 与普通外链会被拒；魔搭生图的原图链接可直接用。
export const modelscopeScripts: CallScript[] = [
    {
        id: "modelscope-video",
        name: "ModelScope魔搭视频",
        description: "POST /v1/videos/generations\n异步提交，GET /v1/tasks/{id} 轮询（X-ModelScope-Task-Type: video_generation）。\n支持模型：Wan-AI/Wan2.1-T2V-1.3B（Wan 系列自动映射）、MiniMax/MiniMax-H3。参考图需为魔搭/阿里云 OSS 的 HTTPS 链接。",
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
        return { status: "failed", error: state.errors?.message || "魔搭视频任务成功但未返回视频地址" };
    }
    if (state.task_status === "FAILED" || state.task_status === "FAILURE") {
        return { status: "failed", error: state.errors?.message || "魔搭视频生成失败" };
    }
    return { status: "pending" };
}
if (videos.length || audios.length) {
    throw new Error("SCRIPT_VIDEO_REFERENCES_UNSUPPORTED");
}
// 魔搭视频端点只认 Wan2.1-T2V-1.3B 与 MiniMax-H3，Wan2.2 等 ID 会报 unsupported。
const resolvedModel = /wan/i.test(model) && model !== "Wan-AI/Wan2.1-T2V-1.3B"
    ? "Wan-AI/Wan2.1-T2V-1.3B"
    : model;
const body = {
    model: resolvedModel,
    prompt,
    duration: Number(options.seconds) || 5,
};
if (options.size) {
    body.size = options.size;
}
if (images.length) {
    body.media = [];
    for (const image of images) {
        let url = image;
        if (!/^https:\/\//i.test(url)) {
            try {
                url = await utils.toPublicUrl(image);
            } catch {
                url = "";
            }
        }
        if (!/^https:\/\//i.test(url || "")) {
            throw new Error("魔搭视频参考图需要 HTTPS 链接（魔搭生图原图可直接用），本地图片无法直传，请改用魔搭生成的图片节点连线，或去掉参考图做文生视频");
        }
        body.media.push({ type: "image", url });
    }
}
let created;
try {
    created = await utils.http.post("/videos/generations", body, {
        headers: { "X-ModelScope-Async-Mode": "true" },
    });
} catch (error) {
    const detail = error?.response?.data?.errors?.message || error?.response?.data?.message || error?.message;
    throw new Error(detail ? "魔搭视频提交失败：" + detail : "魔搭视频提交失败");
}
const id = created.task_id || created.id;
if (!id) {
    const detail = created.errors?.message || created.message || created.error?.message;
    throw new Error(detail ? "魔搭视频提交失败：" + detail : "魔搭视频提交失败：未返回任务编号");
}
return { id };`),
    },
];
