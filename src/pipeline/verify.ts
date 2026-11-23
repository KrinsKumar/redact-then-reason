import { detectRegex, type RegexRule } from './regex';
import { findPlaceholders } from './restore';
import type { Entity } from './types';

export type VerifyLevel = 'ok' | 'warn' | 'block';
export interface VerifyIssue { level: Exclude<VerifyLevel, 'ok'>; message: string }
export interface VerifyReport { level: VerifyLevel; issues: VerifyIssue[]; notes: string[]; keptLocal: number }

/**
 * Runs after Restore. Blocks copy if any personal detail could have leaked, warns on oddities.
 * @param sent      exactly what was sent to the cloud
 * @param cloudOut  the cloud's raw reply, before restore
 */
export function verify(args: {
  sent: string;
  cloudOut: string;
  map: Record<string, string>;
  entities: Entity[];
  unknownPlaceholders: string[];
  rules?: RegexRule[];
}): VerifyReport {
  const { sent, cloudOut, map, entities, unknownPlaceholders, rules } = args;
  const issues: VerifyIssue[] = [];

  // 1. Nothing enabled may appear verbatim in what left the laptop.
  for (const e of entities.filter(x => x.enabled)) {
    if (sent.includes(e.text)) issues.push({ level: 'block', message: `"${e.type}" value was found in the cloud payload.` });
  }
  // 2. The regex pass must find nothing in the payload.
  for (const e of detectRegex(sent, rules)) {
    issues.push({ level: 'block', message: `Unredacted ${e.type} found in the cloud payload.` });
  }
  // 3. Placeholders the cloud invented cannot be restored.
  for (const p of new Set(unknownPlaceholders)) {
    issues.push({ level: 'block', message: `The reply used ${p}, which was never sent.` });
  }
  // 4. Placeholders the cloud didn't use. Normal for a reply or summary, so a note, not a warning.
  const notes: string[] = [];
  const returned = new Set(findPlaceholders(cloudOut));
  const dropped = [...new Set(findPlaceholders(sent).filter(p => p in map && !returned.has(p)))];
  if (dropped.length) notes.push(`${dropped.length} hidden details were not needed in the reply.`);
  // 5. The cloud added its own personal-looking details (a phone number, an email...).
  for (const e of detectRegex(cloudOut, rules)) {
    issues.push({ level: 'warn', message: `The reply added a ${e.type} that you did not write: check it.` });
  }

  const level: VerifyLevel = issues.some(i => i.level === 'block') ? 'block' : issues.length ? 'warn' : 'ok';
  return { level, issues, notes, keptLocal: Object.keys(map).length };
}
