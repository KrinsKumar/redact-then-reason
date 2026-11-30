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
const setStep = (n: 1 | 2 | 3) => { document.body.dataset.step = String(n); };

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
  $('net').textContent = on ? 'Online' : 'Offline · on-device only';
  $('net').className = `pill ${on ? '' : 'warn'}`;
  $('btnSend').textContent = on ? 'Send redacted text to Gemini' : 'Answer on this laptop (offline)';
}
addEventListener('online', renderNet);
addEventListener('offline', renderNet);
renderNet();
if (env.useMock) $('net').insertAdjacentHTML('afterend', '<div class="pill warn">Mock models</div>');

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
  const label = btn.querySelector('.label') ?? btn;
  btn.disabled = true;
  label.textContent = 'Looking for personal details…';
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
    setStep(2);
    $('step-review').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } finally {
    btn.disabled = false;
    label.textContent = 'Find personal details on this laptop';
  }
};

// ---------- step 2: review ----------
function renderReview() {
  $('entities').innerHTML = flow.entities.map((e, i) => `
    <li class="${e.enabled ? '' : 'off'}">
      <label><input type="checkbox" data-i="${i}" ${e.enabled ? 'checked' : ''}/>
      <span class="type t-${e.type}">${e.type.replace('_', ' ')}</span>
      <span class="val">${esc(e.text)}</span>
      <span class="src">${e.source === 'nano' ? 'Gemini Nano' : e.source === 'regex' ? 'Rule' : 'Added by you'}</span></label>
    </li>`).join('') || '<li class="empty">No personal details found. Add any you see below.</li>';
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
    setStep(3);
    $('step-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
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
const KIND: Record<StepRecord['source'], string> = { on_device: 'device', in_cloud: 'cloud', local_code: 'local' };
const NAME: Record<StepRecord['step'], string> = { detect: 'Detect', review: 'Redact', reason: 'Reason', restore: 'Restore', verify: 'Verify' };
function renderSteps(steps: StepRecord[]) {
  $('steps').innerHTML = steps.map(s => `
    <li><div><b>${NAME[s.step]}</b>
      <span class="meta">${Math.round(s.ms)} ms${s.note ? ` · ${esc(s.note)}` : ''}</span></div>
      <span class="badge ${KIND[s.source]}">${LABEL[s.source]}</span></li>`).join('');
}

async function bumpCounter(n: number) {
  let total = n;
  try {
    const { keptTotal } = await chrome.storage.local.get('keptTotal');
    total = Number(keptTotal ?? 0) + n;
    await chrome.storage.local.set({ keptTotal: total });
  } catch { /* not running as an extension */ }
  $('counter').innerHTML = `<span class="big">${n}</span><span>personal details never left this laptop</span><span class="total">${total} in total</span>`;
}

$('btnCopy').onclick = () => navigator.clipboard.writeText(lastOutput);
$('btnReset').onclick = () => reset(true);
function reset(clear: boolean) {
  if (clear) $<HTMLTextAreaElement>('input').value = '';
  show('step-review', false);
  show('step-result', false);
  setStep(1);
  scrollTo({ top: 0, behavior: 'smooth' });
}

// Made-up sample so judges can try the flow without real data.
const SAMPLE = `Hi Dr. Okafor,

Following up on Maria Delgado (DOB 1984-03-12, health card 4532-281-907-AB). She called from 416-555-0192 and asked that results go to maria.delgado@example.com. She lives at 22 Birchmount Rd, Toronto M1N 2K4.

Can we book her MRI at Lakeshore Imaging next week?

Thanks,
Priya Nair, RN`;
$('btnSample').onclick = () => { $<HTMLTextAreaElement>('input').value = SAMPLE; reset(false); };

$<HTMLSelectElement>('addType').innerHTML = '<option value="">Type: auto</option>' +
  ENTITY_TYPES.map(t => `<option value="${t}">${t.replace('_', ' ')}</option>`).join('');
export type { Entity };

// Start loading settings only after every DOM handle and helper above exists.
ready = init().catch(err => console.error('settings', err));
