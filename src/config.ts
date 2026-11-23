/** Build-time config from .env.local (see .env.example). Firebase web config is public by design. */
const e = import.meta.env;

export const env = {
  firebase: {
    apiKey: e.VITE_FIREBASE_API_KEY ?? '',
    authDomain: e.VITE_FIREBASE_AUTH_DOMAIN ?? '',
    projectId: e.VITE_FIREBASE_PROJECT_ID ?? '',
    storageBucket: e.VITE_FIREBASE_STORAGE_BUCKET ?? '',
    messagingSenderId: e.VITE_FIREBASE_MESSAGING_SENDER_ID ?? '',
    appId: e.VITE_FIREBASE_APP_ID ?? '',
  },
  cloudModel: e.VITE_CLOUD_MODEL || 'gemini-3.5-flash',
  /** 'custom' (extension, via Cloud Function) or 'recaptcha' (hosted web build). */
  appCheckMode: (e.VITE_APPCHECK_MODE || 'custom') as 'custom' | 'recaptcha',
  appCheckMintUrl: e.VITE_APPCHECK_MINT_URL ?? '',
  recaptchaSiteKey: e.VITE_RECAPTCHA_SITE_KEY ?? '',
  /** Dev only. Never commit a real value. */
  appCheckDebugToken: e.VITE_APPCHECK_DEBUG_TOKEN ?? '',
  useMock: e.VITE_USE_MOCK === 'true' || !e.VITE_FIREBASE_API_KEY,
};
