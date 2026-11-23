import type { Entity, InferenceSourceLabel } from '../pipeline/types';

export interface Sourced<T> { value: T; source: InferenceSourceLabel; ms: number }

/** Everything the pipeline needs from a model. Firebase in the extension, a mock in tests. */
export interface AiBackend {
  /** Called from a user gesture: downloads Gemini Nano if needed. */
  prepare(onProgress?: (p: number) => void): Promise<void>;
  /** Step 1: on-device entity detection. Must never use the cloud. */
  detect(text: string): Promise<Sourced<Entity[]>>;
  /** Step 3: cloud reasoning on redacted text only. */
  reason(task: string, redacted: string): Promise<Sourced<string>>;
  /** Offline mode: on-device answer on the real text. */
  local(task: string, text: string): Promise<Sourced<string>>;
}

export const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
