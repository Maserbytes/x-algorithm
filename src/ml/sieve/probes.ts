import { selftestInput } from './pixels.js';

const size = 384;

// Deterministic probes exercise different channel and spatial distributions.
export function sieveGpuProbes(): Float32Array<ArrayBuffer>[] {
  const noise = selftestInput(size);
  const landscape = new Float32Array(noise.length);
  const texture = new Float32Array(noise.length);
  for (let i = 0; i < noise.length; i++) {
    const x = i % size;
    const y = Math.floor(i / size) % size;
    const c = Math.floor(i / (size * size));
    landscape[i] = (y < 175 ? 0.6 + c * 0.25 : -0.7 + c * 0.15) +
      Math.sin((x + y * 0.6) / 25) * 0.45 + noise[i]! * 0.06;
    texture[i] = Math.sin(x / (4 + c) + Math.cos(y / 13)) *
      Math.cos(y / (7 + c)) + noise[i]! * 0.32;
  }
  return [noise, landscape, texture];
}

export function gpuLogitMatches(value: number, reference: number): boolean {
  if (!Number.isFinite(value) || Math.abs(value - reference) > 0.5) return false;
  // Calibration applies sigmoid(logit + 0.20), then gates TTA and hiding.
  return [0.25, 0.85, 0.95].every((threshold) => {
    const boundary = Math.log(threshold / (1 - threshold)) - 0.20;
    return (value >= boundary) === (reference >= boundary);
  });
}
