export const ENTITY_TYPES = [
  'PERSON', 'ORG', 'ADDRESS', 'EMAIL', 'PHONE', 'SIN', 'HEALTH_CARD',
  'POSTAL_CODE', 'CARD', 'DOB', 'ID',
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

export type EntitySource = 'regex' | 'nano' | 'user';

/** A piece of personal data found in the user's text. */
export interface Entity {
  type: EntityType;
  text: string;
  source: EntitySource;
  /** Unticked in the Review step = not redacted. */
  enabled: boolean;
}

export interface RedactionResult {
  /** The only text that is ever sent to the cloud. */
  redacted: string;
  /** placeholder -> real value. Lives only in memory / chrome.storage.session. */
  map: Record<string, string>;
  /** How many spans of the original text were replaced. */
  replacements: number;
}

export type InferenceSourceLabel = 'on_device' | 'in_cloud' | 'local_code';

export interface StepRecord {
  step: 'detect' | 'review' | 'reason' | 'restore' | 'verify';
  source: InferenceSourceLabel;
  ms: number;
  note?: string;
}
