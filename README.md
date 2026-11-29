# Redact-then-Reason

**Use cloud AI on sensitive text without the sensitive parts ever leaving your laptop.**

A Chrome extension for people who can't paste patient, client or employee details into a chatbot.
Gemini Nano finds the personal details **on your laptop** and swaps them for placeholders.
Gemini in the cloud does the heavy writing on the clean text. The real details are put back **locally**.

Built for #BuildHybridAI with the **Firebase AI Logic hybrid inference SDK**.

## How it works

| Step | Where | What | Code |
| --- | --- | --- | --- |
| 1. Detect | On-device (`InferenceMode.ONLY_ON_DEVICE`) + local rules | Regex for fixed formats (email, phone, SIN, health card, postal code, card), Gemini Nano with a JSON `responseConstraint` for names, orgs, addresses, IDs | `src/pipeline/regex.ts`, `src/ai/firebase.ts` |
| 2. Review | Local | You see every detail and **exactly** what will be sent, and can untick or add | `src/sidepanel.ts`, `src/pipeline/redact.ts` |
| 3. Reason | Cloud (`InferenceMode.ONLY_IN_CLOUD`) | Gemini gets only `[PERSON_1]`-style text and the task | `src/ai/firebase.ts`, `src/ai/prompts.ts` |
| 4. Restore | Local code | Placeholders swapped back from a map held only in memory | `src/pipeline/restore.ts` |
| 5. Verify | Local code | Blocks copy if anything personal was in the payload or the reply invents placeholders; warns if the cloud added contact details | `src/pipeline/verify.ts` |

**Offline:** with no network, the task runs on Gemini Nano on the real text, which is safe because nothing leaves the machine.

Every step shows an **On-device / Cloud / Local code** badge from the SDK's `response.inferenceSource`.

## Run it

Requirements: desktop Chrome 139+ with built-in AI on: open `chrome://flags`, search **"Gemma 4 for Built-in AI"** (the hackathon FAQ's name for the on-device model flag) and enable it, plus `#prompt-api-for-gemini-nano-multimodal-input` if your Chrome version shows it. Restart Chrome.

```bash
npm install
cp .env.example .env.local   # fill in your Firebase web config (or leave empty for mock models)
npm run build                # -> dist/
npm test
```

Then `chrome://extensions` → Developer mode → **Load unpacked** → `dist/`. Click the toolbar icon or right-click selected text → *Redact-then-Reason this selection*.

### Hosted web version (for judges without the extension)
The same panel runs as a normal web page in desktop Chrome with built-in AI enabled. It uses reCAPTCHA Enterprise for App Check:
set `VITE_RECAPTCHA_SITE_KEY` in `.env.local`, then `npm run deploy:web` (Firebase Hosting).

### Firebase setup
1. Create a Firebase project, enable **AI Logic** with the Gemini Developer API.
2. Add a Web app and copy its config into `.env.local`.
3. **App Check** (required): for development, register a debug token and put it in `VITE_APPCHECK_DEBUG_TOKEN`.
   For the packaged extension, deploy `functions/` (`mintAppCheckToken`) and set `VITE_APPCHECK_MINT_URL`.
   MV3 extensions can't load reCAPTCHA's remote script, so the extension uses an App Check `CustomProvider`.

## Disclosure
Written with an AI coding assistant (Claude Code). The logo was drawn as SVG with OpenAI Codex CLI. No other pre-existing code is included. All sample text in the tests is fictional.
All AI inference goes through Firebase AI Logic; the mock backend in `src/ai/mock.ts` is only used when no Firebase config is set, and the panel shows a "mock models" label when it is.

## License
Apache-2.0
