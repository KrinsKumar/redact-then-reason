/**
 * mintAppCheckToken — App Check for the Chrome extension.
 *
 * MV3 extensions can't load reCAPTCHA's remote script, so the extension uses a CustomProvider
 * that calls this function. It only mints tokens for our published extension ID(s) and is
 * rate-limited per IP. Needs the Blaze plan to deploy.
 *
 * Deploy:  cd functions && npm i && npx firebase deploy --only functions
 * Config:  ALLOWED_EXTENSION_IDS (comma-separated), FIREBASE_WEB_APP_ID
 */
import { onRequest } from 'firebase-functions/v2/https';
import { initializeApp } from 'firebase-admin/app';
import { getAppCheck } from 'firebase-admin/app-check';

initializeApp();
const hits = new Map<string, { n: number; t: number }>();

export const mintAppCheckToken = onRequest({ cors: true, maxInstances: 2 }, async (req, res) => {
  if (req.method !== 'POST') { res.status(405).end(); return; }
  const allowed = (process.env.ALLOWED_EXTENSION_IDS ?? '').split(',').map(s => s.trim()).filter(Boolean);
  const origin = req.get('origin') ?? '';
  const id = origin.startsWith('chrome-extension://') ? origin.slice('chrome-extension://'.length) : '';
  if (!allowed.includes(id)) { res.status(403).json({ error: 'unknown extension' }); return; }

  const ip = req.ip ?? 'unknown';
  const now = Date.now();
  const h = hits.get(ip);
  if (h && now - h.t < 60_000 && h.n >= 20) { res.status(429).end(); return; }
  hits.set(ip, h && now - h.t < 60_000 ? { n: h.n + 1, t: h.t } : { n: 1, t: now });

  const { token, ttlMillis } = await getAppCheck().createToken(process.env.FIREBASE_WEB_APP_ID!, { ttlMillis: 30 * 60_000 });
  res.json({ token, expireTimeMillis: now + ttlMillis });
});
