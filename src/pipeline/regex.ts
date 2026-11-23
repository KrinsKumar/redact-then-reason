import type { Entity, EntityType } from './types';

export interface RegexRule {
  type: EntityType;
  pattern: string;
  flags?: string;
  /** Optional extra validation, by name, so rules can come from Remote Config as JSON. */
  check?: 'luhn';
}

/** Default rules. Remote Config can replace these at runtime (key: redaction_rules). */
export const DEFAULT_RULES: RegexRule[] = [
  { type: 'EMAIL', pattern: String.raw`[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}` },
  // Ontario health card: 4-3-3 digits, optional 2-letter version code.
  { type: 'HEALTH_CARD', pattern: String.raw`\b\d{4}[ -]\d{3}[ -]\d{3}(?:[ -]?[A-Z]{2})?\b|\b\d{10}[A-Z]{2}\b` },
  { type: 'SIN', pattern: String.raw`\b\d{3}[ -]\d{3}[ -]\d{3}\b`, check: 'luhn' },
  { type: 'CARD', pattern: String.raw`\b(?:\d[ -]?){12,18}\d\b`, check: 'luhn' },
  { type: 'PHONE', pattern: String.raw`(?:\+?1[ .-]?)?(?:\(\d{3}\)|\b\d{3})[ .-]?\d{3}[ .-]?\d{4}\b` },
  { type: 'POSTAL_CODE', pattern: String.raw`\b[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ -]?\d[ABCEGHJ-NPRSTV-Z]\d\b`, flags: 'i' },
  { type: 'DOB', pattern: String.raw`\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{2,4})\b` },
];

export function luhn(digits: string): boolean {
  const d = digits.replace(/\D/g, '');
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return d.length > 0 && sum % 10 === 0;
}

interface Span { start: number; end: number; type: EntityType; text: string; priority: number }

/** Deterministic pass for fixed formats. Earlier rules win overlaps of equal length. */
export function detectRegex(text: string, rules: RegexRule[] = DEFAULT_RULES): Entity[] {
  const spans: Span[] = [];
  rules.forEach((rule, priority) => {
    const flags = 'g' + (rule.flags ?? '').replace('g', '');
    const re = new RegExp(rule.pattern, flags);
    for (const m of text.matchAll(re)) {
      const value = m[0].trim();
      if (!value) continue;
      if (rule.check === 'luhn' && !luhn(value)) continue;
      const start = m.index! + m[0].indexOf(value);
      spans.push({ start, end: start + value.length, type: rule.type, text: value, priority });
    }
  });
  // Longest span first, then rule priority; drop anything overlapping a kept span.
  spans.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.priority - b.priority);
  const kept: Span[] = [];
  for (const s of spans) {
    if (kept.some(k => s.start < k.end && k.start < s.end)) continue;
    kept.push(s);
  }
  const seen = new Set<string>();
  const out: Entity[] = [];
  for (const s of kept.sort((a, b) => a.start - b.start)) {
    const key = `${s.type}|${s.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ type: s.type, text: s.text, source: 'regex', enabled: true });
  }
  return out;
}
