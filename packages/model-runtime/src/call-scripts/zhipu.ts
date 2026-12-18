import type { CallScript } from "@infinite-canvas/shared/models";
import { createCallScriptSource } from "./template.js";

// 智谱开放平台视频：POST /videos/generations 异步提交，GET /async-result/{id} 轮询。
// 渠道 Base URL 填 https://open.bigmodel.cn/api/paas/v4，Key 由用户自己填。
// cogvideox-flash 为免费模型，默认输出 5 秒 720p，不接受 size/duration/fps 自定义参数
// （传了会报 400），故只传 model/prompt/image_url 最小参数集。
// image_url 接受公网 URL 与纯 base64（不带 data: 前缀，官方 SDK 示例即纯 base64），
// 本地参考图转 data URL 后剥掉前缀传入，无需换链。图片限 png/jpeg/jpg、5M 以内（官方文档）。
export const zhipuScripts: CallScript[] = [
    {
        id: "zhipu-video",
        name: "智谱CogVideoX视频",
        description: "POST /videos/generations\n异步提交，GET /async-result/{id} 轮询。\n渠道地址填 https://open.bigmodel.cn/api/paas/v4，模型 cogvideox-flash（免费，默认 5 秒）。参考图以 image_url 传入，本地图自动转 base64。",
        capability: "video",
        source: createCallScriptSource("video", String.raw`const { model, prompt, images, videos, audios, taskId, utils } = params;
// 智谱报错形如 { error: { code: "1210", message: "API 调用参数有误" } }，原文连同错误码一起透传。
const describeError = (data, fallback) => {
    const detail = data?.error?.message || data?.message;
    const code = data?.error?.code;
    if (!detail) return fallback;
    return code ? detail + "（错误码 " + code + "）" : detail;
};
// taskId 为空时提交异步任务；有值时查询一次，应用负责持续轮询与恢复。
if (taskId) {
    let state;
    try {
        state = await utils.http.get("/async-result/" + encodeURIComponent(taskId));
    } catch (error) {
        const detail = describeError(error?.response?.data, error?.message);
        throw new Error(detail ? "智谱视频查询失败：" + detail : "智谱视频查询失败");
    }
    if (state.task_status === "SUCCESS") {
        const url = state.video_result?.[0]?.url;
        if (url) {
            return {
                status: "completed",
                result: { url },
            };
        }
        return { status: "failed", error: "智谱视频任务成功但未返回视频地址" };
    }
    if (state.task_status === "FAIL") {
        return { status: "failed", error: describeError(state, "智谱视频生成失败") };
    }
    return { status: "pending" };
}
if (videos.length || audios.length) {
    throw new Error("SCRIPT_VIDEO_REFERENCES_UNSUPPORTED");
}
const body = {
    model,
    prompt,
};
if (images.length) {
    const image = images[0];
    if (/^https?:\/\//.test(image)) {
        body.image_url = image;
    } else {
        // 智谱只认纯 base64，data URL 的 data:image/...;base64, 前缀要剥掉。
        const dataUrl = await utils.toDataUrl(image);
        body.image_url = dataUrl.replace(/^data:[^;,]+;base64,/, "");
    }
}
let created;
try {
    created = await utils.http.post("/videos/generations", body);
} catch (error) {
    const detail = describeError(error?.response?.data, error?.message);
    throw new Error(detail ? "智谱视频提交失败：" + detail : "智谱视频提交失败");
}
const id = created.id;
if (!id) {
    throw new Error("智谱视频提交失败：" + describeError(created, "未返回任务编号"));
}
return { id };`),
    },
];
