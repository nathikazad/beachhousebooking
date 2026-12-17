export const sides = ["front", "back"] as const;
export type Side = (typeof sides)[number];
export const maxPhotoBytes = 4 * 1024 * 1024;
export const maxPhotoPixels = 50_000_000;
export const imageTypes = ["image/jpeg", "image/png", "image/webp"];
export type PhotoSelection = { draft_id: string; front?: number; back?: number };
export type SavedForm = { draft_id: string; sides: Side[] };
