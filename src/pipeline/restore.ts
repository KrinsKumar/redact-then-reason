import { ENTITY_TYPES } from './types';

/** Matches [PERSON_1], [PERSON_1_FIRST], and the sloppy forms models sometimes emit: [person_1], PERSON_1. */
export const PLACEHOLDER_RE = new RegExp(
  String.raw`\[?\b(${ENTITY_TYPES.join('|')})_(\d+)(_FIRST|_LAST)?\b\]?`,
  'gi',
);

export const canonical = (type: string, n: string, suffix?: string) =>
  `[${type.toUpperCase()}_${n}${(suffix ?? '').toUpperCase()}]`;

export function findPlaceholders(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER_RE)].map(m => canonical(m[1], m[2], m[3]));
}

export interface RestoreResult {
  text: string;
  restored: number;
  unknown: string[];
}

/** Local, deterministic swap of placeholders back to real values. No model involved. */
export function restore(text: string, map: Record<string, string>): RestoreResult {
  let restored = 0;
  const unknown: string[] = [];
  const out = text.replace(PLACEHOLDER_RE, (whole, type, n, suffix) => {
    const key = canonical(type, n, suffix);
    if (key in map) { restored++; return map[key]; }
    unknown.push(key);
    return whole;
  });
  return { text: out, restored, unknown };
}
