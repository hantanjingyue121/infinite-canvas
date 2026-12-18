import type { CallScript } from "@infinite-canvas/shared/models";
import { createCallScriptSource } from "./template.js";

// 智谱开放平台视频：POST /videos/generations 异步提交，GET /async-result/{id} 轮询。
// 渠道 Base URL 填 https://open.bigmodel.cn/api/paas/v4，Key 由用户自己填。
// cogvideox-flash 为免费模型，默认输出 5 秒 720p，不接受 size/duration/fps 自定义参数
// （传了会报 400），故只传 model/prompt/image_url 最小参数集。
// image_url 接受公网 URL 与 base64 data URL，本地参考图直接转 data URL 传入，无需换链。
export const zhipuScripts: CallScript[] = [
    {
        id: "zhipu-video",
        name: "智谱CogVideoX视频",
        description: "POST /videos/generations\n异步提交，GET /async-result/{id} 轮询。\n渠道地址填 https://open.bigmodel.cn/api/paas/v4，模型 cogvideox-flash（免费，默认 5 秒）。参考图以 image_url 传入，本地图自动转 data URL。",
        capability: "video",
        source: createCallScriptSource("video", String.raw`const { model, prompt, images, videos, audios, taskId, utils } = params;
// taskId 为空时提交异步任务；有值时查询一次，应用负责持续轮询与恢复。
if (taskId) {
    const state = await utils.http.get("/async-result/" + encodeURIComponent(taskId));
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
        return { status: "failed", error: state.error?.message || "智谱视频生成失败" };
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
    body.image_url = /^https?:\/\//.test(image) ? image : await utils.toDataUrl(image);
}
let created;
try {
    created = await utils.http.post("/videos/generations", body);
} catch (error) {
    const detail = error?.response?.data?.error?.message || error?.response?.data?.message || error?.message;
    throw new Error(detail ? "智谱视频提交失败：" + detail : "智谱视频提交失败");
}
const id = created.id;
if (!id) {
    const detail = created.error?.message || created.message;
    throw new Error(detail ? "智谱视频提交失败：" + detail : "智谱视频提交失败：未返回任务编号");
}
return { id };`),
    },
];
