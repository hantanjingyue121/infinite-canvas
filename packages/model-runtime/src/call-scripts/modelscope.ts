import type { CallScript } from "@infinite-canvas/shared/models";
import { createCallScriptSource } from "./template.js";

// 魔搭 API-Inference 视频：异步提交 + 带任务类型头轮询，与生图同一套异步规范。
// 2026-12-18 实测：视频端点只支持 Wan-AI/Wan2.1-T2V-1.3B 与 MiniMax/MiniMax-H3，
// Wan2.2 系列 ID 一律报 unsupported video model，故 Wan 模型自动映射到 1.3B。
// 参考图 media=[{type:"image",url}]，url 必须是可信域名（modelscope.cn / 阿里云 OSS）的
// HTTPS 链接，data URL 与普通外链会被拒。节点里的图多为本地 data，故非可信链接先经
// 魔搭图生图（Qwen-Image-Edit 接受 data URL，约 2 魔粒）换成 OSS 原图链接再提交视频；
// 2026-12-18 实测换链成功，输出 modelscope-studios OSS 链接。
export const modelscopeScripts: CallScript[] = [
    {
        id: "modelscope-image",
        name: "ModelScope魔搭生图",
        description: "POST /v1/images/generations\n异步提交，GET /v1/tasks/{id} 轮询（X-ModelScope-Task-Type: image_generation），最长等待 15 分钟。\n参考图以 image_url 传入。",
        capability: "image",
        source: createCallScriptSource("image", String.raw`const { model, prompt, images, options, utils } = params;
const body = { model, prompt };
if (options.size) {
    body.size = options.size;
}
if (images.length) {
    body.image_url = [];
    for (const image of images) {
        body.image_url.push(await utils.toDataUrl(image));
    }
}
let created;
try {
    created = await utils.http.post("/images/generations", body, {
        headers: { "X-ModelScope-Async-Mode": "true" },
    });
} catch (error) {
    const detail = error?.response?.data?.errors?.message || error?.response?.data?.message || error?.message;
    throw new Error(detail ? "魔搭生图提交失败：" + detail : "魔搭生图提交失败");
}
const taskId = created.task_id || created.id;
if (!taskId) {
    const detail = created.errors?.message || created.message || created.error?.message;
    throw new Error(detail ? "魔搭生图提交失败：" + detail : "魔搭生图提交失败：未返回任务编号");
}
return utils.poll(async () => {
    const state = await utils.http.get("/tasks/" + encodeURIComponent(taskId), {
        headers: { "X-ModelScope-Task-Type": "image_generation" },
    });
    if (state.task_status === "SUCCEED" || state.task_status === "SUCCESS") {
        if (state.output_images?.length) {
            return state.output_images;
        }
        throw new Error(state.errors?.message || "魔搭生图成功但未返回图片地址");
    }
    if (state.task_status === "FAILED" || state.task_status === "FAILURE") {
        throw new Error(state.errors?.message || "魔搭生图失败");
    }
    return null;
}, (urls) => urls, { intervalMs: 5000, timeoutMs: 900000 });`),
    },
    {
        id: "modelscope-video",
        name: "ModelScope魔搭视频",
        description: "POST /v1/videos/generations\n异步提交，GET /v1/tasks/{id} 轮询（X-ModelScope-Task-Type: video_generation）。\n支持模型：Wan-AI/Wan2.1-T2V-1.3B（Wan 系列自动映射）、MiniMax/MiniMax-H3。本地参考图自动经魔搭图生图换成 OSS 链接（约 2 魔粒/张）再提交。",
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
const isTrustedUrl = (value) => {
    try {
        const parsed = new URL(value);
        return parsed.protocol === "https:" &&
            (parsed.hostname.endsWith("modelscope.cn") || parsed.hostname.endsWith("aliyuncs.com"));
    } catch {
        return false;
    }
};
// 非可信链接（本地 data、普通外链）先经魔搭图生图换成 OSS 原图链接。
const toTrustedUrl = async (image) => {
    if (isTrustedUrl(image)) {
        return image;
    }
    const dataUrl = await utils.toDataUrl(image);
    let created;
    try {
        created = await utils.http.post("/images/generations", {
            model: "Qwen/Qwen-Image-Edit-2511",
            prompt: "保持原样输出，不要改变画面内容和构图",
            image_url: [dataUrl],
        }, {
            headers: { "X-ModelScope-Async-Mode": "true" },
        });
    } catch (error) {
        const detail = error?.response?.data?.errors?.message || error?.response?.data?.message || error?.message;
        throw new Error(detail ? "魔搭参考图换链失败：" + detail : "魔搭参考图换链失败");
    }
    const editTaskId = created.task_id || created.id;
    if (!editTaskId) {
        const detail = created.errors?.message || created.message || created.error?.message;
        throw new Error(detail ? "魔搭参考图换链失败：" + detail : "魔搭参考图换链失败：未返回任务编号");
    }
    return utils.poll(async () => {
        const state = await utils.http.get("/tasks/" + encodeURIComponent(editTaskId), {
            headers: { "X-ModelScope-Task-Type": "image_generation" },
        });
        if (state.task_status === "SUCCEED" || state.task_status === "SUCCESS") {
            const url = state.output_images?.[0];
            if (url) {
                return url;
            }
            throw new Error(state.errors?.message || "魔搭参考图换链成功但未返回图片地址");
        }
        if (state.task_status === "FAILED" || state.task_status === "FAILURE") {
            throw new Error(state.errors?.message || "魔搭参考图换链失败");
        }
        return null;
    }, (url) => url, { intervalMs: 5000, timeoutMs: 900000 });
};
if (images.length) {
    body.media = [];
    for (const image of images) {
        body.media.push({ type: "image", url: await toTrustedUrl(image) });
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
