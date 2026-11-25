import { describe, expect, it } from 'vitest';
import { detectRegex, luhn, mergeEntities, redact, restore, verify, findPlaceholders } from '../src/pipeline';
import { parseEntities } from '../src/ai/firebase';
import { chunk } from '../src/ai/prompts';
import { RedactFlow } from '../src/flow';
import type { AiBackend } from '../src/ai/backend';
import type { Entity } from '../src/pipeline';

const EMAIL = `Hi, this is Sarah Chen. My health card is 1234-567-890-AB and I live at 42 Maple Ave, Toronto M4C 1B5.
Please call me at (416) 555-0198 or email sarah.chen@example.com. Dr. Patel said my referral to Sunnybrook was sent.
Thanks, Sarah`;

const person = (text: string): Entity => ({ type: 'PERSON', text, source: 'nano', enabled: true });

describe('regex detection', () => {
  it('finds fixed formats', () => {
    const types = detectRegex(EMAIL).map(e => `${e.type}:${e.text}`);
    expect(types).toContain('HEALTH_CARD:1234-567-890-AB');
    expect(types).toContain('POSTAL_CODE:M4C 1B5');
    expect(types).toContain('PHONE:(416) 555-0198');
    expect(types).toContain('EMAIL:sarah.chen@example.com');
  });
  it('validates SIN and card numbers with Luhn', () => {
    expect(luhn('046 454 286')).toBe(true);
    expect(detectRegex('SIN 046 454 286').map(e => e.type)).toEqual(['SIN']);
    expect(detectRegex('ref 123 456 789').map(e => e.type)).not.toContain('SIN');
    expect(detectRegex('card 4111 1111 1111 1111').map(e => e.type)).toEqual(['CARD']);
  });
});

describe('redact and restore', () => {
  const entities = mergeEntities(EMAIL, detectRegex(EMAIL), [person('Sarah Chen'), person('Patel'), { type: 'ADDRESS', text: '42 Maple Ave', source: 'nano', enabled: true }]);

  it('replaces full names and their first-name aliases, with nothing left behind', () => {
    const r = redact(EMAIL, entities);
    expect(r.redacted).toContain('this is [PERSON_1]');
    expect(r.redacted).toContain('Thanks, [PERSON_1_FIRST]');
    expect(r.redacted).toContain('Dr. [PERSON_2]');
    expect(r.redacted).not.toMatch(/Sarah|Chen|Patel|555-0198|1234-567|M4C|Maple/);
    for (const e of entities) expect(r.redacted).not.toContain(e.text);
  });

  it('round-trips through restore, tolerating sloppy placeholder casing', () => {
    const r = redact(EMAIL, entities);
    const back = restore('Dear [person_1_first], we called PERSON_1 at [PHONE_1].', r.map);
    expect(back.text).toBe('Dear Sarah, we called Sarah Chen at (416) 555-0198.');
    expect(back.unknown).toEqual([]);
  });

  it('does not redact inside other words', () => {
    const r = redact('Ann met Annabelle', [person('Ann')]);
    expect(r.redacted).toBe('[PERSON_1] met Annabelle');
  });

  it('respects unticked entities', () => {
    const r = redact('Call Sarah Chen', [{ ...person('Sarah Chen'), enabled: false }]);
    expect(r.redacted).toBe('Call Sarah Chen');
  });

  it('drops hallucinated entities that are not in the text', () => {
    expect(mergeEntities('Hello Bob', [person('Alice Smith'), person('Bob')]).map(e => e.text)).toEqual(['Bob']);
  });
});

describe('verify', () => {
  it('blocks invented placeholders and warns on added phone numbers', () => {
    const r = redact('Call Sarah Chen', [person('Sarah Chen')]);
    const cloudOut = 'Dear [PERSON_1], ask [PERSON_7] or call 416-555-0100.';
    const back = restore(cloudOut, r.map);
    const rep = verify({ sent: r.redacted, cloudOut, map: r.map, entities: [person('Sarah Chen')], unknownPlaceholders: back.unknown });
    expect(rep.level).toBe('block');
    expect(rep.issues.map(i => i.message).join(' ')).toMatch(/PERSON_7.*never sent[\s\S]*PHONE/);
  });
  it('is ok on a clean round trip', () => {
    const r = redact('Call Sarah Chen', [person('Sarah Chen')]);
    const rep = verify({ sent: r.redacted, cloudOut: 'Hi [PERSON_1]', map: r.map, entities: [person('Sarah Chen')], unknownPlaceholders: [] });
    expect(rep).toMatchObject({ level: 'ok', keptLocal: 1 });
    const dropped = verify({ sent: r.redacted, cloudOut: 'Hello', map: r.map, entities: [person('Sarah Chen')], unknownPlaceholders: [] });
    expect(dropped.level).toBe('ok');
    expect(dropped.notes.length).toBe(1);
  });
});

describe('model output parsing', () => {
  it('parses fenced JSON and drops bad items', () => {
    const e = parseEntities('```json\n{"entities":[{"type":"person","text":"Sarah"},{"type":"PET","text":"Rex"},{"type":"ORG","text":""}]}\n```');
    expect(e).toEqual([person('Sarah')]);
  });
  it('returns [] on garbage', () => expect(parseEntities('sorry')).toEqual([]));
  it('chunks long text on paragraphs', () => {
    const parts = chunk(['a'.repeat(2000), 'b'.repeat(2000), 'c'.repeat(500)].join('\n\n'), 3000);
    expect(parts.length).toBe(2);
  });
  it('finds placeholders', () => expect(findPlaceholders('[PERSON_1] and [ADDRESS_2]')).toEqual(['[PERSON_1]', '[ADDRESS_2]']));
});

describe('RedactFlow end to end with a fake model', () => {
  const sentToCloud: string[] = [];
  const fake: AiBackend = {
    prepare: async () => {},
    detect: async () => ({ value: [person('Sarah Chen'), person('Patel')], source: 'on_device', ms: 1 }),
    reason: async (_t, redacted) => {
      sentToCloud.push(redacted);
      return { value: 'Dear [PERSON_1_FIRST],\nWe will send the referral form to [ADDRESS_1]... actually to your email [EMAIL_1].', source: 'in_cloud', ms: 1 };
    },
    local: async () => ({ value: '', source: 'on_device', ms: 1 }),
  };

  it('never sends personal data and restores it locally', async () => {
    const flow = new RedactFlow(fake);
    const res = await flow.runAll(EMAIL, 'Draft a reply');
    expect(sentToCloud[0]).not.toMatch(/Sarah|Chen|Patel|example\.com|555/);
    expect(res.restored).toContain('Dear Sarah,');
    expect(res.restored).toContain('sarah.chen@example.com');
    expect(res.steps.map(s => `${s.step}:${s.source}`)).toEqual([
      'detect:on_device', 'review:local_code', 'reason:in_cloud', 'restore:local_code', 'verify:local_code',
    ]);
  });

  it('falls back to regex-only detection when Nano is unavailable', async () => {
    const flow = new RedactFlow({ ...fake, detect: async () => { throw new Error('LanguageModel not available'); } });
    const ents = await flow.detect(EMAIL);
    expect(ents.every(e => e.source === 'regex')).toBe(true);
    expect(flow.steps[0]).toMatchObject({ step: 'detect', source: 'local_code' });
  });
});

import { parseRules, parseTypes } from '../src/remote';
describe('Remote Config parsing', () => {
  it('drops invalid rules and keeps valid ones', () => {
    const r = parseRules(JSON.stringify([{ type: 'EMAIL', pattern: '\\S+@\\S+' }, { type: 'NOPE', pattern: 'x' }, { type: 'PHONE', pattern: '(' }]));
    expect(r?.map(x => x.type)).toEqual(['EMAIL']);
    expect(parseRules('not json')).toBeNull();
  });
  it('parses disabled types', () => expect(parseTypes('["DOB","FOO"]')).toEqual(['DOB']));
  it('disabled types are not redacted', async () => {
    const flow = new RedactFlow({ prepare: async () => {}, detect: async () => ({ value: [], source: 'on_device', ms: 0 }), reason: async () => ({ value: '', source: 'in_cloud', ms: 0 }), local: async () => ({ value: '', source: 'on_device', ms: 0 }) }, undefined, ['DOB']);
    const ents = await flow.detect('born 1990-01-02, email a@b.co');
    expect(ents.map(e => e.type)).toEqual(['EMAIL']);
  });
});
