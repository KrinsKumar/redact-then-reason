import type { Entity, RedactionResult } from './types';

const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}_]/u.test(c);

/** Merge entity lists, dropping duplicates and entities not actually present in the text. */
export function mergeEntities(text: string, ...lists: Entity[][]): Entity[] {
  const out: Entity[] = [];
  const seen = new Set<string>();
  for (const e of lists.flat()) {
    const t = e.text.trim();
    if (t.length < 2 || !text.includes(t)) continue; // Nano can hallucinate; keep only real spans.
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...e, text: t });
  }
  return out;
}

/**
 * Replace every enabled entity with a stable placeholder like [PERSON_1].
 * Multi-word names also register their first and last word ([PERSON_1_FIRST], [PERSON_1_LAST])
 * so "Hi Sarah" is caught after "Sarah Chen" was detected.
 */
export function redact(text: string, entities: Entity[]): RedactionResult {
  const counters: Record<string, number> = {};
  const map: Record<string, string> = {};
  const pairs: { surface: string; placeholder: string }[] = [];

  for (const e of entities.filter(x => x.enabled)) {
    counters[e.type] = (counters[e.type] ?? 0) + 1;
    const base = `${e.type}_${counters[e.type]}`;
    pairs.push({ surface: e.text, placeholder: `[${base}]` });
    map[`[${base}]`] = e.text;
    if (e.type === 'PERSON') {
      const words = e.text.split(/\s+/).filter(w => w.length >= 3);
      if (words.length >= 2) {
        const [first, last] = [words[0], words[words.length - 1]];
        pairs.push({ surface: first, placeholder: `[${base}_FIRST]` });
        pairs.push({ surface: last, placeholder: `[${base}_LAST]` });
        map[`[${base}_FIRST]`] = first;
        map[`[${base}_LAST]`] = last;
      }
    }
  }

  // Longest surface first so "Sarah Chen" wins over "Sarah".
  pairs.sort((a, b) => b.surface.length - a.surface.length);
  const covered: { start: number; end: number; placeholder: string }[] = [];
  for (const { surface, placeholder } of pairs) {
    let from = 0;
    for (;;) {
      const i = text.indexOf(surface, from);
      if (i < 0) break;
      from = i + 1;
      const end = i + surface.length;
      const boundaryOk = !(isWordChar(surface[0]) && isWordChar(text[i - 1]))
        && !(isWordChar(surface[surface.length - 1]) && isWordChar(text[end]));
      if (!boundaryOk) continue;
      if (covered.some(c => i < c.end && c.start < end)) continue;
      covered.push({ start: i, end, placeholder });
    }
  }
  covered.sort((a, b) => a.start - b.start);
  let out = '';
  let pos = 0;
  for (const c of covered) {
    out += text.slice(pos, c.start) + c.placeholder;
    pos = c.end;
  }
  out += text.slice(pos);

  // Drop map entries that never matched (e.g. an alias that only appears inside the full name).
  const used = new Set(covered.map(c => c.placeholder));
  for (const k of Object.keys(map)) if (!used.has(k)) delete map[k];
  return { redacted: out, map, replacements: covered.length };
}
