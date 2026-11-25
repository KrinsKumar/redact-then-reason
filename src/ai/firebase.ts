import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAI, getGenerativeModel, GoogleAIBackend, InferenceMode, type GenerativeModel,
} from 'firebase/ai';
import { initializeAppCheck, CustomProvider, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import type { AiBackend, Sourced } from './backend';
import { now } from './backend';
import { ENTITY_SCHEMA, REASON_SYSTEM, chunk, detectPrompt, localPrompt, reasonPrompt } from './prompts';
import { ENTITY_TYPES, type Entity, type EntityType, type InferenceSourceLabel } from '../pipeline/types';
import { env } from '../config';

declare global {
  // eslint-disable-next-line no-var
  var FIREBASE_APPCHECK_DEBUG_TOKEN: string | boolean | undefined;
}

/**
 * App Check. MV3 extensions cannot load reCAPTCHA's remote script, so:
 *  - dev:   debug provider with a token registered in the Firebase console
 *  - prod:  CustomProvider that gets a token from our mintAppCheckToken Cloud Function
 *  - web:   reCAPTCHA Enterprise (hosted version only)
 */
function setupAppCheck(app: FirebaseApp) {
  if (env.appCheckDebugToken) {
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = env.appCheckDebugToken;
  }
  if (env.appCheckMode === 'recaptcha' && env.recaptchaSiteKey) {
    return initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(env.recaptchaSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  }
  return initializeAppCheck(app, {
    provider: new CustomProvider({
      getToken: async () => {
        if (!env.appCheckMintUrl) throw new Error('No App Check mint URL configured');
        const res = await fetch(env.appCheckMintUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ extensionId: typeof chrome !== 'undefined' ? chrome.runtime?.id : 'web' }),
        });
        if (!res.ok) throw new Error(`App Check mint failed: ${res.status}`);
        const { token, expireTimeMillis } = await res.json();
        return { token, expireTimeMillis };
      },
    }),
    isTokenAutoRefreshEnabled: true,
  });
}

const label = (s: string | undefined, fallback: InferenceSourceLabel): InferenceSourceLabel =>
  s === 'on_device' ? 'on_device' : s === 'in_cloud' ? 'in_cloud' : fallback;

/** One Firebase app per side panel, with App Check on before any AI Logic call. */
export function initFirebase(): FirebaseApp {
  const app = initializeApp(env.firebase);
  setupAppCheck(app);
  return app;
}

export function createFirebaseBackend(app: FirebaseApp, cloudModel = env.cloudModel): AiBackend {
  const ai = getAI(app, { backend: new GoogleAIBackend() });

  const onDevice = {
    createOptions: {
      expectedInputs: [{ type: 'text' as const, languages: ['en'] }],
      expectedOutputs: [{ type: 'text' as const, languages: ['en'] }],
    },
  };

  // Step 1: on-device only, JSON-constrained. Throws rather than ever falling back to cloud.
  const detectModel: GenerativeModel = getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams: { ...onDevice, promptOptions: { responseConstraint: ENTITY_SCHEMA } },
  });
  // Step 3: cloud only. It only ever receives redacted text.
  const reasonModel: GenerativeModel = getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_IN_CLOUD,
    inCloudParams: { model: cloudModel, systemInstruction: REASON_SYSTEM },
  });
  // Offline mode: real text, so on-device only.
  const localModel: GenerativeModel = getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams: onDevice,
  });

  return {
    async prepare(onProgress) {
      await detectModel.initializeDeviceModel(onProgress);
    },

    async detect(text): Promise<Sourced<Entity[]>> {
      const t0 = now();
      const found: Entity[] = [];
      let source: InferenceSourceLabel = 'on_device';
      for (const part of chunk(text)) {
        const res = await detectModel.generateContent(detectPrompt(part));
        source = label(res.response.inferenceSource, 'on_device');
        found.push(...parseEntities(res.response.text()));
      }
      return { value: found, source, ms: now() - t0 };
    },

    async reason(task, redacted) {
      const t0 = now();
      const res = await reasonModel.generateContent(reasonPrompt(task, redacted));
      return { value: res.response.text(), source: label(res.response.inferenceSource, 'in_cloud'), ms: now() - t0 };
    },

    async local(task, text) {
      const t0 = now();
      const res = await localModel.generateContent(localPrompt(task, text));
      return { value: res.response.text(), source: label(res.response.inferenceSource, 'on_device'), ms: now() - t0 };
    },
  };
}

/** Tolerant parser: the schema should guarantee shape, but never trust a model's JSON blindly. */
export function parseEntities(raw: string): Entity[] {
  let data: unknown;
  try {
    data = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch {
    return [];
  }
  const list = (data as { entities?: unknown })?.entities;
  if (!Array.isArray(list)) return [];
  return list.flatMap((e): Entity[] => {
    const type = String((e as { type?: unknown })?.type ?? '').toUpperCase() as EntityType;
    const text = String((e as { text?: unknown })?.text ?? '').trim();
    if (!text || !ENTITY_TYPES.includes(type)) return [];
    return [{ type, text, source: 'nano', enabled: true }];
  });
}
