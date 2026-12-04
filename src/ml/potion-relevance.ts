import type { CustomInterest, UserPreferences } from '../types/domain';
import { cosineSimilarity, normalizeTextForSemantics } from './local-encoder';

export const POTION_MODEL = 'potion-base-8m-v1';
export const POTION_DIM = 256;

export function potionEnabled(prefs: UserPreferences): boolean {
  return prefs.engine.performanceMode !== 'lightweight' && prefs.engine.modelChoice === POTION_MODEL;
}

export function potionInterests(prefs: UserPreferences): CustomInterest[] {
  return prefs.customInterests
    .filter((interest) => interest.preference > 50 && !interest.strictExclude &&
      !prefs.strictExcludedTopics.includes(interest.id))
    .sort((a, b) => b.preference - a.preference)
    .slice(0, 12);
}

export function potionDefinition(interest: CustomInterest): string {
  return [interest.name, interest.description].join(' ').trim().slice(0, 3500);
}

export function scorePotionInterest(text: string, definition: string, post: number[], anchor: number[]): number {
  const similarity = cosineSimilarity(post, anchor);
  const words = new Set(normalizeTextForSemantics(text).expandedTokens);
  const overlap = normalizeTextForSemantics(definition).expandedTokens.some((word) => words.has(word));
  const minimum = overlap ? 0.45 : 0.65;
  return similarity >= minimum ? Math.min(1, (similarity - minimum) / (1 - minimum)) : 0;
}
