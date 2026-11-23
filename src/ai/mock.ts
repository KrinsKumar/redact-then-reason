import type { AiBackend } from './backend';
import { now } from './backend';
import type { Entity } from '../pipeline/types';

/**
 * Stand-in for machines without Gemini Nano (CI, this repo's tests, UI work).
 * Detects capitalised name pairs and returns a canned reply that keeps placeholders.
 */
export function createMockBackend(): AiBackend {
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
  return {
    async prepare(onProgress) { onProgress?.(1); },
    async detect(text) {
      const t0 = now();
      await wait(150);
      const names = [...text.matchAll(/\b([A-Z][a-z]+ [A-Z][a-z]+)\b/g)].map(m => m[1]);
      const value: Entity[] = [...new Set(names)]
        .filter(n => !/^(Dear|Hi|Hello|Best|Kind|Thank) /.test(n))
        .map(text => ({ type: 'PERSON', text, source: 'nano', enabled: true }));
      return { value, source: 'on_device', ms: now() - t0 };
    },
    async reason(_task, redacted) {
      const t0 = now();
      await wait(400);
      const people = [...new Set(redacted.match(/\[PERSON_\d+\]/g) ?? [])];
      const who = people[0] ?? 'there';
      return {
        value: `Dear ${who},\n\nThank you for your message. We have received your request and will follow up within two business days.\n\nKind regards,\nThe clinic team`,
        source: 'in_cloud',
        ms: now() - t0,
      };
    },
    async local(_task, text) {
      return { value: `(offline summary) ${text.slice(0, 120)}…`, source: 'on_device', ms: 5 };
    },
  };
}
