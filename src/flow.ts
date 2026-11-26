import type { AiBackend } from './ai/backend';
import {
  detectRegex, mergeEntities, redact, restore, verify, now,
  type Entity, type RedactionResult, type RegexRule, type StepRecord, type VerifyReport,
} from './pipeline/flow-deps';

export interface FlowResult {
  sent: string;
  cloudOut: string;
  restored: string;
  report: VerifyReport;
  steps: StepRecord[];
}

/**
 * The 5-step Redact-then-Reason flow. The UI drives it step by step so the user can review
 * entities between Detect and Reason; `runAll` is the same flow without the pause (tests, menu).
 */
export class RedactFlow {
  steps: StepRecord[] = [];
  entities: Entity[] = [];
  nanoError?: string;

  constructor(private ai: AiBackend, private rules?: RegexRule[], private disabledTypes: string[] = []) {}

  configure(rules: RegexRule[], disabledTypes: string[]) {
    this.rules = rules;
    this.disabledTypes = disabledTypes;
  }

  /** Step 1 — Detect (regex + on-device Nano). If Nano is unavailable, regex still runs and we say so. */
  async detect(text: string): Promise<Entity[]> {
    this.steps = [];
    this.nanoError = undefined;
    const t0 = now();
    const fromRegex = detectRegex(text, this.rules);
    let fromNano: Entity[] = [];
    let source: StepRecord['source'] = 'on_device';
    let note: string | undefined;
    try {
      const r = await this.ai.detect(text);
      fromNano = r.value;
      source = r.source;
    } catch (err) {
      this.nanoError = String((err as Error)?.message ?? err);
      source = 'local_code';
      note = `Gemini Nano unavailable, fixed-format rules only: ${this.nanoError}`;
    }
    this.entities = mergeEntities(text, fromRegex, fromNano).filter(e => !this.disabledTypes.includes(e.type));
    this.steps.push({ step: 'detect', source, ms: now() - t0, note });
    return this.entities;
  }

  /** Step 2 — Review. Pure local: what exactly would be sent. */
  preview(text: string, entities = this.entities): RedactionResult {
    return redact(text, entities);
  }

  addEntity(text: string, entity: Entity) {
    this.entities = mergeEntities(text, this.entities, [entity]);
  }

  /** Steps 3–5 — Reason (cloud), Restore (local), Verify (local). */
  async reasonRestoreVerify(text: string, task: string): Promise<FlowResult> {
    const t0 = now();
    const red = redact(text, this.entities);
    this.steps.push({ step: 'review', source: 'local_code', ms: now() - t0, note: `${red.replacements} replacements` });

    // Belt and braces: refuse to send if anything enabled is still in the payload.
    const pre = verify({ sent: red.redacted, cloudOut: '', map: red.map, entities: this.entities, unknownPlaceholders: [], rules: this.rules });
    if (pre.level === 'block') {
      throw new Error(`Blocked before sending: ${pre.issues.map(i => i.message).join(' ')}`);
    }

    const r = await this.ai.reason(task, red.redacted);
    this.steps.push({ step: 'reason', source: r.source, ms: r.ms });

    const t1 = now();
    const back = restore(r.value, red.map);
    this.steps.push({ step: 'restore', source: 'local_code', ms: now() - t1, note: `${back.restored} restored` });

    const t2 = now();
    const report = verify({
      sent: red.redacted, cloudOut: r.value, map: red.map, entities: this.entities,
      unknownPlaceholders: back.unknown, rules: this.rules,
    });
    this.steps.push({ step: 'verify', source: 'local_code', ms: now() - t2, note: report.level });

    return { sent: red.redacted, cloudOut: r.value, restored: back.text, report, steps: [...this.steps] };
  }

  async runAll(text: string, task: string): Promise<FlowResult> {
    await this.detect(text);
    return this.reasonRestoreVerify(text, task);
  }

  /** Offline mode: nothing leaves the laptop, so Nano answers on the real text. */
  async offline(text: string, task: string) {
    const r = await this.ai.local(task, text);
    return { text: r.value, step: { step: 'reason', source: r.source, ms: r.ms } as StepRecord };
  }
}
