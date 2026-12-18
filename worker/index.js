// 饭与日子画布同源代理：浏览器直连部分模型接口会被跨域拦（如魔搭异步头），
// 前端把请求改走 /api-proxy/<完整目标URL>，由 Worker 转发。
// 只转发 https 公网地址，禁内网/本机/元数据地址防 SSRF；
// Authorization 与 X-ModelScope-* 等业务头原样透传，Key 只经手不落盘。
const SKIP_REQUEST_HEADERS = new Set([
    "host", "connection", "content-length", "accept-encoding", "origin", "referer",
    "cookie", "cookie2", "proxy-authorization",
    "sec-fetch-dest", "sec-fetch-mode", "sec-fetch-site",
]);
const SKIP_RESPONSE_HEADERS = new Set([
    "content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive", "set-cookie", "set-cookie2",
]);

function isPrivateHost(hostname) {
    const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || host === "metadata.google.internal") return true;
    if (host.includes(":")) return true; // IPv6 字面量一律拒绝，模型接口都是域名
    const parts = host.split(".");
    if (parts.length === 4 && parts.every((p) => /^\d+$/.test(p))) {
        const [a, b] = parts.map(Number);
        if (a === 10 || a === 127 || a === 0) return true;
        if (a === 172 && b >= 16 && b <= 31) return true;
        if (a === 192 && b === 168) return true;
        if (a === 169 && b === 254) return true;
        if (a === 100 && b >= 64 && b <= 127) return true;
    }
    return false;
}

function readTarget(pathname, search) {
    let raw = pathname.slice("/api-proxy/".length);
    if (raw.startsWith("_sync/")) {
        try { raw = decodeURIComponent(raw.slice("_sync/".length)); } catch { return null; }
    } else {
        try { raw = decodeURI(raw); } catch { /* 保留原样 */ }
        raw = raw.replace(/^(https?:)\/*/i, "$1//");
    }
    let target;
    try { target = new URL(raw + search); } catch { return null; }
    if (target.protocol !== "https:") return null;
    if (isPrivateHost(target.hostname)) return null;
    if (target.username || target.password) return null;
    return target;
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (!url.pathname.startsWith("/api-proxy/")) {
            return env.ASSETS.fetch(request);
        }
        const target = readTarget(url.pathname, url.search);
        if (!target) {
            return Response.json({ error: "代理目标无效：只允许 https 公网接口地址。" }, { status: 400 });
        }
        const headers = new Headers();
        for (const [key, value] of request.headers) {
            if (SKIP_REQUEST_HEADERS.has(key) || key.startsWith("cf-") || key.startsWith("x-forwarded-")) continue;
            headers.set(key, value);
        }
        const init = { method: request.method, headers, redirect: "follow" };
        if (request.method !== "GET" && request.method !== "HEAD") {
            init.body = request.body;
            init.duplex = "half";
        }
        let upstream;
        try {
            upstream = await fetch(target, init);
        } catch (error) {
            return Response.json({ error: `代理转发失败：${error instanceof Error ? error.message : String(error)}` }, { status: 502 });
        }
        const responseHeaders = new Headers();
        for (const [key, value] of upstream.headers) {
            if (SKIP_RESPONSE_HEADERS.has(key) || key.startsWith("access-control-")) continue;
            responseHeaders.set(key, value);
        }
        return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
    },
};
