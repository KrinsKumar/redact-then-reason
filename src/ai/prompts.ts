import { ENTITY_TYPES } from '../pipeline/types';

/** JSON schema the on-device model must follow (Prompt API responseConstraint). */
export const ENTITY_SCHEMA = {
  type: 'object',
  properties: {
    entities: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['PERSON', 'ORG', 'ADDRESS', 'DOB', 'ID'] },
          text: { type: 'string' },
        },
        required: ['type', 'text'],
      },
    },
  },
  required: ['entities'],
} as const;

export const detectPrompt = (text: string) => `You find personal information so it can be hidden before text is shared.
List every:
- PERSON: a person's name (full name, first name alone, or last name alone)
- ORG: a clinic, company, school or employer name that could identify someone
- ADDRESS: a street address, unit or city+street
- DOB: a date of birth
- ID: any account, file, chart, policy or member number
Copy each item exactly as it appears in the text, character for character. Do not list placeholders like [PERSON_1].
If there are none, return an empty list.

TEXT:
"""
${text}
"""`;

export const REASON_SYSTEM = `You help write and analyse text in which personal details have been replaced by placeholders such as [PERSON_1], [PERSON_1_FIRST], [ADDRESS_1] or [HEALTH_CARD_1].
Rules:
- Keep every placeholder exactly as written, including the square brackets and the number. Never rename, merge, translate or invent placeholders.
- Never guess or invent the real value behind a placeholder, and never add new names, phone numbers, emails or addresses.
- Use a placeholder wherever you would use that detail, for example "Dear [PERSON_1_FIRST],".
- Return only the requested text, with no preamble.
Allowed placeholder types: ${ENTITY_TYPES.join(', ')}.`;

export const reasonPrompt = (task: string, redacted: string) => `${task}

TEXT:
"""
${redacted}
"""`;

/** Offline mode: the real text never leaves the laptop, so Nano may see it. */
export const localPrompt = (task: string, text: string) => `${task}
Keep it short.

TEXT:
"""
${text}
"""`;

/** Split long text on paragraph boundaries to stay well inside the on-device context window. */
export function chunk(text: string, max = 3000): string[] {
  const paras = text.split(/\n{2,}/);
  const out: string[] = [];
  let cur = '';
  for (const p of paras) {
    if (cur && (cur.length + p.length + 2) > max) { out.push(cur); cur = ''; }
    if (p.length > max) {
      for (let i = 0; i < p.length; i += max) out.push(p.slice(i, i + max));
      continue;
    }
    cur = cur ? `${cur}\n\n${p}` : p;
  }
  if (cur) out.push(cur);
  return out;
}
