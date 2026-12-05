import { AI_MODELS_META } from './ai-content';
import {
  MODERN_TEXT, MODERN_TEXT_TOKENIZER, MODERN_TEXT_TOKENIZER_CONFIG, SIEVE_FP16, SIEVE_Q8,
  type ModelAsset,
} from './model-store';

export type ModelFile = ModelAsset & { path: string; url?: string; legacyCache?: true; optionalForUpgrade?: true };
export type InstallableModel = { label: string; files: readonly ModelFile[]; unavailable?: string };
const asset = (name: string, size: number, sha: string): ModelAsset => ({ name, size, sha });
const hf = (model: { id: string; revision: string }, path: string, file: ModelAsset, legacyCache?: true): ModelFile =>
  ({ ...file, path, url: `https://huggingface.co/${model.id}/resolve/${model.revision}/${path}`, legacyCache });
const tmr = (path: string, bytes: number, sha: string) => hf(AI_MODELS_META.text, path, asset(path, bytes, sha), true);
const tamarillo = (path: string, bytes: number, sha: string) => hf(AI_MODELS_META.image, path, asset(path, bytes, sha), true);
const modern = (path: string, file: ModelAsset) =>
  hf({ id: 'Tamarillo/ai-text-forensics-guard-tiny-en', revision: '8d8113c4f95f37bc90dbfffab564bba2fc1ed5d4' }, path, file);
export const MODEL_CATALOG = {
  tmr: { label: 'TMR Q8', files: [
    tmr('config.json', 866, 'd9d45b537b9cf386a0ce958f8b2f840b0529ed846e45c4e26bc53a62dcb06f1f'),
    tmr('tokenizer_config.json', 1354, '288b4077af1ffb3beead6d96fccfc93beb2df9b689cbb038c4eb329165efc43a'),
    tmr('tokenizer.json', 3558741, '1f33749d010b4d63908e5c174c341622cb45039dd73a139dcd95bd74cc7e304b'),
    tmr('onnx/model_quantized.onnx', 125855418, 'a1ff8a917090467375ceaf47667459e431217d5691df463c57b7194624f3ff79'),
  ] },
  modernbert: { label: 'ModernBERT Q8', files: [
    // The legacy loader only needs the original three manually installed assets.
    { ...modern('onnx/config.json', asset('ModernBERT config.json', 1401, '982aee22a7bd7bef34a49dc10d13a786d76303b6ffb1bd14fb2b925ac818dd98')), optionalForUpgrade: true },
    modern('onnx/tokenizer_config.json', MODERN_TEXT_TOKENIZER_CONFIG),
    modern('onnx/tokenizer.json', MODERN_TEXT_TOKENIZER),
    modern('onnx/model_quantized.onnx', MODERN_TEXT),
  ] },
  tamarillo: { label: 'Tamarillo Image Tiny', files: [
    tamarillo('config.json', 1083, '74f864d8267e4d715f9a16513ab14fbcbe34ba15a837926e52acb85cff47e3f6'),
    tamarillo('preprocessor_config.json', 436, '14e780d86fa1861f8751f868d7f45425b5feb55c38ca26f152ca5097ab30f828'),
    tamarillo('onnx/model.onnx', 88527361, '6e2d9fb000bcbd1552c7cdb719d8e5fdf378a589c7f56ad391808537c6aac832'),
  ] },
  sieve: { label: 'Sieve QUInt8', files: [{ ...SIEVE_Q8, path: 'sieve_w5810_uint8_dyn.onnx' }],
    unavailable: 'This exact weight is not offered for public download. An existing copy or an Advanced import still works.' },
  'sieve-fp16': { label: 'Sieve Auto upgrade (FP16)', files: [{ ...SIEVE_FP16, path: 'w5810_best_fp16.onnx' }],
    unavailable: 'Use Advanced to import the pinned upstream FP16 file. Sieve Auto also requires QUInt8.' },
} satisfies Record<string, InstallableModel>;
export type ModelId = keyof typeof MODEL_CATALOG;
export function isModelId(id: unknown): id is ModelId {
  return typeof id === 'string' && Object.hasOwn(MODEL_CATALOG, id);
}
