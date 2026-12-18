import { normalizeLocalProxyUrl, useConfigStore } from "@workbench/stores/use-config-store";
import type { NetworkAdapter } from "./runtime";

export function createBrowserNetwork(): NetworkAdapter {
    return {
        kind: "browser",
        url(url, mode) {
            const { proxyEnabled, proxyUrl } = useConfigStore.getState().config;
            if (!/^https?:\/\//i.test(url)) return url;
            // 线上部署默认走同源 /api-proxy 转发（魔搭等接口浏览器直连会被跨域拦），
            // 用户显式开启本地代理时以本地代理为准；本地开发不走同源代理。
            const { protocol, hostname, origin } = window.location;
            const base = proxyEnabled
                ? normalizeLocalProxyUrl(proxyUrl)
                : protocol === "https:" && hostname !== "localhost" && hostname !== "127.0.0.1"
                  ? `${origin}/api-proxy`
                  : "";
            if (!base || url.startsWith(`${base}/`)) return url;
            return mode === "sync" ? `${base}/_sync/${encodeURIComponent(url)}` : `${base}/${url}`;
        },
    };
}
