import type { FirebaseApp } from 'firebase/app';
import { fetchAndActivate, getRemoteConfig, getValue } from 'firebase/remote-config';
import { collection, getDocs, getFirestore, orderBy, query } from 'firebase/firestore';
import { DEFAULT_RULES, type RegexRule } from './pipeline/regex';
import { ENTITY_TYPES, type EntityType } from './pipeline/types';
import { DEFAULT_TEMPLATES, type Template } from './templates';

export interface RemoteSettings {
  rules: RegexRule[];
  /** Entity types an admin has switched off (e.g. DOB for a team that needs dates). */
  disabledTypes: EntityType[];
  cloudModel?: string;
  templates: Template[];
  source: 'remote' | 'defaults';
}

export const DEFAULT_SETTINGS: RemoteSettings = {
  rules: DEFAULT_RULES, disabledTypes: [], templates: DEFAULT_TEMPLATES, source: 'defaults',
};

/** Validate rules from Remote Config. A bad rule is dropped, never allowed to break redaction. */
export function parseRules(json: string): RegexRule[] | null {
  try {
    const list = JSON.parse(json);
    if (!Array.isArray(list)) return null;
    const ok = list.filter((r): r is RegexRule =>
      r && ENTITY_TYPES.includes(r.type) && typeof r.pattern === 'string' && (() => {
        try { new RegExp(r.pattern, r.flags ?? ''); return true; } catch { return false; }
      })());
    return ok.length ? ok : null;
  } catch { return null; }
}

export function parseTypes(json: string): EntityType[] {
  try {
    const list = JSON.parse(json);
    return Array.isArray(list) ? list.filter((t): t is EntityType => ENTITY_TYPES.includes(t)) : [];
  } catch { return []; }
}

const withTimeout = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

/**
 * Remote Config: redaction_rules (JSON), disabled_types (JSON), cloud_model (string).
 * Firestore: templates/{id} {label, task, order}. Read-only; user text is never written anywhere.
 * Everything falls back to built-in defaults so the extension works offline.
 */
export async function loadRemoteSettings(app: FirebaseApp): Promise<RemoteSettings> {
  const out: RemoteSettings = { ...DEFAULT_SETTINGS };
  try {
    const rc = getRemoteConfig(app);
    rc.settings.minimumFetchIntervalMillis = 60 * 60 * 1000;
    rc.defaultConfig = { redaction_rules: JSON.stringify(DEFAULT_RULES), disabled_types: '[]', cloud_model: '' };
    await withTimeout(fetchAndActivate(rc), 4000);
    out.rules = parseRules(getValue(rc, 'redaction_rules').asString()) ?? DEFAULT_RULES;
    out.disabledTypes = parseTypes(getValue(rc, 'disabled_types').asString());
    out.cloudModel = getValue(rc, 'cloud_model').asString() || undefined;
    out.source = 'remote';
  } catch { /* offline or not configured: defaults */ }
  try {
    const snap = await withTimeout(getDocs(query(collection(getFirestore(app), 'templates'), orderBy('order'))), 4000);
    const remote = snap.docs.map(d => ({ id: d.id, label: String(d.get('label') ?? d.id), task: String(d.get('task') ?? '') }))
      .filter(t => t.task);
    if (remote.length) out.templates = [...remote, DEFAULT_TEMPLATES.find(t => t.id === 'custom')!];
  } catch { /* keep defaults */ }
  return out;
}
