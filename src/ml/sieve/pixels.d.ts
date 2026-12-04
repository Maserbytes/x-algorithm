export interface Pixels { width: number; height: number; data: Uint8ClampedArray }
export interface ModelMeta {
  input_size: number; resize_shorter_side: number; norm_mean: number[]; norm_std: number[];
  calibration: { bias: number; temperature: number };
}
export function selftestInput(size: number): Float32Array<ArrayBuffer>;
export function preprocess(image: Pixels, meta: ModelMeta): Float32Array<ArrayBuffer>;
export const preprocessFit: typeof preprocess;
export const preprocessNative: typeof preprocess;
export function calibrate(logit: number, meta: ModelMeta): number;
export function degradationStats(image: Pixels): { block: number; d12: number };
export function degenerateReason(image: Pixels): string | null;
