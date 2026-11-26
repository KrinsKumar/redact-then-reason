import { createFirebaseBackend, initFirebase } from './ai/firebase';
import { DEFAULT_SETTINGS, loadRemoteSettings } from './remote';
import { createMockBackend } from './ai/mock';
import { env } from './config';
import { RedactFlow } from './flow';
import { ENTITY_TYPES, PLACEHOLDER_RE, type Entity, type EntityType, type StepRecord } from './pipeline';
import type { AiBackend } from './ai/backend';
import type { Template } from './templates';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const show = (id: string, on = true) => $(id).classList.toggle('hidden', !on);

// Mock backend until Firebase is configured; the real one is swapped in once Remote Config has loaded.
const app = env.useMock ? null : initFirebase();
let ai: AiBackend = createMockBackend();
let flow = new RedactFlow(ai);
let templates: Template[] = DEFAULT_SETTINGS.templates;
let ready: Promise<void> = Promise.resolve();
const init = async () => {
  const settings = app ? await loadRemoteSettings(app) : DEFAULT_SETTINGS;
  if (app) ai = createFirebaseBackend(app, settings.cloudModel ?? env.cloudModel);
  flow = new RedactFlow(ai, settings.rules, settings.disabledTypes);
  templates = settings.templates;
  renderTasks();
  $('rules').textContent = settings.source === 'remote' ? 'rules: Remote Config' : 'rules: built-in';
};
let text = '';
let prepared = false;
let lastOutput = '';

// ---------- tasks ----------
const taskSel = $<HTMLSelectElement>('task');
function renderTasks() {
  const keep = taskSel.value;
  taskSel.innerHTML = templates.map(t => `<option value="${t.id}">${esc(t.label)}</option>`).join('');
  if (templates.some(t => t.id === keep)) taskSel.value = keep;
}
renderTasks();
taskSel.onchange = () => show('customTask', taskSel.value === 'custom');
const currentTask = () =>
  taskSel.value === 'custom' ? $<HTMLTextAreaElement>('customTask').value.trim() || 'Improve this text.'
    : (templates.find(t => t.id === taskSel.value) ?? templates[0]).task;

// ---------- online / offline ----------
function renderNet() {
  const on = navigator.onLine;
  $('net').textContent = on ? 'online' : 'offline: on-device only';
  $('net').className = `pill ${on ? '' : 'warn'}`;
  $('btnSend').textContent = on ? 'Send redacted text to Gemini' : 'Answer on this laptop (offline)';
}
addEventListener('online', renderNet);
addEventListener('offline', renderNet);
renderNet();
if (env.useMock) $('net').insertAdjacentHTML('afterend', '<div class="pill warn">mock models</div>');

// ---------- selection from the right-click menu ----------
async function pullPending() {
  if (typeof chrome === 'undefined' || !chrome.storage?.session) return;
  const { pendingText } = await chrome.storage.session.get('pendingText');
  if (pendingText) {
    $<HTMLTextAreaElement>('input').value = String(pendingText);
    await chrome.storage.session.remove('pendingText');
    reset(false);
  }
}
if (typeof chrome !== 'undefined' && chrome.storage?.session) {
  chrome.storage.session.onChanged.addListener(c => { if (c.pendingText?.newValue) pullPending(); });
  pullPending();
}

// ---------- step 1: detect ----------
$('btnDetect').onclick = async () => {
  text = $<HTMLTextAreaElement>('input').value;
  if (!text.trim()) return;
  await ready;
  const btn = $<HTMLButtonElement>('btnDetect');
  btn.disabled = true;
  btn.textContent = 'Looking for personal details…';
  try {
    if (!prepared) {
      // initializeDeviceModel must run inside a user gesture: this click.
      await ai.prepare(p => { show('dl', p < 1); $('dl').textContent = `Downloading Gemini Nano… ${Math.round(p * 100)}%`; })
        .catch(() => {});
      prepared = true;
      show('dl', false);
    }
    await flow.detect(text);
    const s = flow.steps[0];
    $('detectNote').textContent = s.note
      ?? `Found ${flow.entities.length} details in ${Math.round(s.ms)} ms. Nothing has left this laptop yet.`;
    renderReview();
    show('step-review');
    show('step-result', false);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Find personal details on this laptop';
  }
};

// ---------- step 2: review ----------
function renderReview() {
  $('entities').innerHTML = flow.entities.map((e, i) => `
    <li class="${e.enabled ? '' : 'off'}">
      <label><input type="checkbox" data-i="${i}" ${e.enabled ? 'checked' : ''}/>
      <span class="type t-${e.type}">${e.type.replace('_', ' ')}</span>
      <span class="val">${esc(e.text)}</span>
      <span class="src">${e.source === 'nano' ? 'Nano' : e.source === 'regex' ? 'rule' : 'you'}</span></label>
    </li>`).join('') || '<li class="muted">No personal details found. Add any you see below.</li>';
  $('entities').querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach(cb => {
    cb.onchange = () => { flow.entities[Number(cb.dataset.i)].enabled = cb.checked; renderReview(); };
  });
  const { redacted } = flow.preview(text);
  $('preview').innerHTML = esc(redacted).replace(PLACEHOLDER_RE, m => `<mark>${m}</mark>`);
}

$('addForm').onsubmit = ev => {
  ev.preventDefault();
  const v = $<HTMLInputElement>('addText').value.trim();
  if (!v) return;
  if (!text.includes(v)) { $<HTMLInputElement>('addText').setCustomValidity('Not found in the text'); $<HTMLInputElement>('addText').reportValidity(); return; }
  const picked = $<HTMLSelectElement>('addType').value as EntityType;
  const guess: EntityType = picked || (/\d/.test(v) ? 'ID' : 'PERSON');
  flow.addEntity(text, { type: guess, text: v, source: 'user', enabled: true });
  $<HTMLInputElement>('addText').value = '';
  renderReview();
};
$<HTMLInputElement>('addText').oninput = () => $<HTMLInputElement>('addText').setCustomValidity('');

// ---------- steps 3-5: reason, restore, verify ----------
$('btnSend').onclick = async () => {
  const btn = $<HTMLButtonElement>('btnSend');
  btn.disabled = true;
  btn.textContent = navigator.onLine ? 'Gemini is writing…' : 'Gemini Nano is writing…';
  try {
    if (!navigator.onLine) {
      const r = await flow.offline(text, currentTask());
      lastOutput = r.text;
      $('output').textContent = r.text;
      $('verify').className = 'verify ok';
      $('verify').textContent = 'Offline: answered by Gemini Nano. Nothing left this laptop.';
      renderSteps([...flow.steps, r.step]);
      $('sent').textContent = '(nothing sent)';
      $('raw').textContent = '';
    } else {
      const res = await flow.reasonRestoreVerify(text, currentTask());
      lastOutput = res.restored;
      $('output').textContent = res.restored;
      $('verify').className = `verify ${res.report.level}`;
      $('verify').innerHTML = res.report.level === 'ok'
        ? `${flow.nanoError ? 'Verified: no detected detail was sent, and every one was restored locally. Gemini Nano was unavailable, so names and other free-text details were not checked.' : 'Verified: nothing personal was sent, and every detail in the reply was restored locally.'}${res.report.notes.map(n => `<div class="muted">${esc(n)}</div>`).join('')}`
        : res.report.issues.map(i => `<div>${i.level === 'block' ? '⛔' : '⚠️'} ${esc(i.message)}</div>`).join('');
      $<HTMLButtonElement>('btnCopy').disabled = res.report.level === 'block';
      renderSteps(res.steps);
      $('sent').textContent = res.sent;
      $('raw').textContent = res.cloudOut;
      await bumpCounter(res.report.keptLocal);
    }
    show('step-result');
    $('step-result').scrollIntoView({ behavior: 'smooth' });
  } catch (err) {
    $('verify').className = 'verify block';
    $('verify').textContent = String((err as Error).message ?? err);
    show('step-result');
  } finally {
    btn.disabled = false;
    renderNet();
  }
};

const LABEL: Record<StepRecord['source'], string> = { on_device: 'On-device', in_cloud: 'Cloud', local_code: 'Local code' };
const NAME: Record<StepRecord['step'], string> = { detect: 'Detect', review: 'Redact', reason: 'Reason', restore: 'Restore', verify: 'Verify' };
function renderSteps(steps: StepRecord[]) {
  $('steps').innerHTML = steps.map(s => `
    <li><b>${NAME[s.step]}</b>
      <span class="badge ${s.source === 'in_cloud' ? 'cloud' : 'device'}">${LABEL[s.source]}</span>
      <span class="muted">${Math.round(s.ms)} ms${s.note ? ` · ${esc(s.note)}` : ''}</span></li>`).join('');
}

async function bumpCounter(n: number) {
  let total = n;
  try {
    const { keptTotal } = await chrome.storage.local.get('keptTotal');
    total = Number(keptTotal ?? 0) + n;
    await chrome.storage.local.set({ keptTotal: total });
  } catch { /* not running as an extension */ }
  $('counter').innerHTML = `<b>${n}</b> personal details kept on this laptop this time · <b>${total}</b> in total`;
}

$('btnCopy').onclick = () => navigator.clipboard.writeText(lastOutput);
$('btnReset').onclick = () => reset(true);
function reset(clear: boolean) {
  if (clear) $<HTMLTextAreaElement>('input').value = '';
  show('step-review', false);
  show('step-result', false);
}

$<HTMLSelectElement>('addType').innerHTML = '<option value="">Type: auto</option>' +
  ENTITY_TYPES.map(t => `<option value="${t}">${t.replace('_', ' ')}</option>`).join('');
export type { Entity };

// Start loading settings only after every DOM handle and helper above exists.
ready = init().catch(err => console.error('settings', err));
