export type ChannelSponsor = {
    id: string;
    name: string;
    description: string;
    baseUrl: string;
    website: string;
    logo: string;
};

// 饭与日子画布：不带赞助商广告，只保留通用渠道模板（访客自填 API Key）。
export const channelSponsors: ChannelSponsor[] = [
    { id: "openai-compatible", name: "OpenAI 兼容接口", description: "填入自己的 API Key 后拉取模型", baseUrl: "https://api.openai.com/v1", website: "", logo: "" },
    { id: "custom-relay", name: "自定义中转站", description: "手动填写服务地址与 API Key", baseUrl: "", website: "", logo: "" },
];
