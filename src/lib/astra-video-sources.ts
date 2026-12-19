// Private library labels. Neither a profile name nor an on-screen watermark proves a SKU.
export const tiktokSources = ["TikTok · Super Importaciones", "TikTok · Mercado Tecnológico"] as const;
export const visualSources = ["Foto propia", ...tiktokSources, "Facebook", "TikTok", "Instagram"] as const;
export const captureTypes = ["none", "video", ...tiktokSources] as const;
