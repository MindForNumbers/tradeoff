# TradeOff

**TradeOff shows you what a purchase really costs before you buy it.** It doesn't block, shame or click anything for you. At checkout, a Chrome extension pauses the "Place order" button and shows the price in your own terms: "This $249.99 delays your Lisbon trip goal by 16 days and uses 14% of what you still need." The numbers are always worked out in code. An AI only writes the sentence: Gemini Nano on your device first, and Gemini in the cloud only as a fallback, through Firebase AI Logic Server Prompt Templates. Then you choose: **Wait 24 hours** or **Buy anyway**. A dashboard shows what you held back, spots your patterns, and lets you ask questions about your own spending. The iPhone app brings the same check to the phone, with Apple Intelligence on the device.

| | |
| --- | --- |
| **Dashboard** | https://opportunity-cost-fe9d6.web.app/ |
| **Demo store: sponsored post (start here)** | https://opportunity-cost-fe9d6.web.app/demo-store/sponsored.html |
| **Demo store: checkout ($249.99)** | https://opportunity-cost-fe9d6.web.app/demo-store/checkout.html |
| **Chrome extension (judge build)** | [Release v1.0.2: `tradeoff-extension-v1.0.2.zip`](https://github.com/MindForNumbers/tradeoff/releases/tag/v1.0.2) |
| **How it works, in the app** | https://opportunity-cost-fe9d6.web.app/how-it-works |

![The dashboard: goal runway, money held back, recent decisions and Ask TradeOff](docs/screenshots/dashboard.png)

| The overlay at a demo checkout | iPhone: Home | iPhone: the check | iPhone: always on |
| --- | --- | --- | --- |
| ![Before you buy overlay over the demo checkout](docs/screenshots/overlay.png) | ![iPhone Home](docs/screenshots/iphone-home.png) | ![iPhone reality check](docs/screenshots/iphone-check.png) | ![The always-on card over another app](docs/screenshots/iphone-always-on.png) |

The screenshots use made-up sample data. The demo store is fictional, and nothing on it is for sale.

## Try it in 5 minutes

You need desktop Chrome and a Google account.

1. **Get the extension.**
   - Download `tradeoff-extension-v1.0.2.zip` from [release v1.0.2](https://github.com/MindForNumbers/tradeoff/releases/tag/v1.0.2) and unzip it.
   - Open `chrome://extensions`, turn on **Developer mode** and click **Load unpacked**. Choose the unzipped `tradeoff-extension` folder.
   - TradeOff's welcome page opens.
2. **Sign in on the dashboard.**
   - On the welcome page (or at the [dashboard](https://opportunity-cost-fe9d6.web.app/)), sign in with Google.
   - Then click the TradeOff icon in Chrome's toolbar and choose **Sign in with Google** with the same account. The welcome page shows when the extension is signed in.
3. **Add one goal.** The first sign-in offers a 3-step setup: a goal (for example "Lisbon trip", $3,000), your monthly savings and a tone. Finish it.
   - The overlay compares purchases with your real goals.
   - Sample data is kept apart from your real data, so the overlay needs this one real goal.
4. **Explore with sample data.**
   - In the account menu (your initials, top right), choose **Explore with sample data**.
   - You get 6 weeks of made-up checkouts, goals and rules, all labelled Sample.
   - Look around Home, Activity, Wrapped and Coach.
5. **Open the [sponsored demo page](https://opportunity-cost-fe9d6.web.app/demo-store/sponsored.html).**
   - Click **Shop now**: it opens the product page with the tags a paid social ad adds.
   - Within a minute, click **Add to cart**, then check out.
6. **At checkout, the overlay opens.** It shows:
   - The price, and the facts worked out in code: days your goal is delayed, the share of what's left.
   - One sentence from the AI, with its route badge (**On-device · Gemini Nano** or **Cloud · Server Prompt Template**), **Facts verified** and **Show**, which lists exactly what was sent.
   - Your impulse score. It's high, because you arrived from an ad and moved fast. So **Buy anyway** unlocks after a short countdown, while **Wait 24 hours** works at once.
   - Choose either. Nothing is paid; the store is fictional.
7. **Ask TradeOff.**
   - Back on the dashboard, choose **Back to my data** in the account menu, and your checkout is there.
   - Use the **Ask TradeOff** panel on the right, for example: "Where did my money go this month?" (in the Sample view), or "Help me reach my goal sooner."
   - Answers look things up in your data, every number is checked, and nothing changes until you press **Apply** on a card.

**About Gemini Nano:** if your Chrome has Gemini Nano (built in on supported desktops), the overlay's sentence is written on your computer. If it doesn't, you'll see the **Cloud** badge: the same checks apply, and only 6 values are sent.

**About the judge build:** the zip contains a Firebase App Check debug token, so the extension can call Firebase without reCAPTCHA, which can't run in an extension. The hackathon allows this. **The token will be revoked after judging.** After that, the zip's sign-in and cloud features stop working; build your own (below) with your own token.

## How the hybrid works

At every checkout, the same four steps run:

1. **Facts in code.** `computeFacts` (`src/lib/opportunityMath.js`) works out the days of delay and the share of what's left from the cart total, your goal and your monthly savings. No AI is involved.
2. **On the device first.**
   - **In Chrome:** Gemini Nano, through Firebase AI Logic's hybrid inference (`InferenceMode.ONLY_ON_DEVICE`), in the extension's offscreen document.
   - **On iPhone:** Apple Intelligence (Foundation Models).
   - The on-device prompt gets the full context: the facts plus your impulse signals (how you arrived, the time, how fast you moved). That context never leaves the device.
3. **The sentence is checked.** It must contain the exact amount, the days of delay and the goal's name. If it doesn't, a sentence built only from the facts is shown instead.
4. **The cloud only as a fallback.** Without an on-device model, a Firebase AI Logic **Server Prompt Template** writes the sentence.
   - The prompt lives on the server, versioned (`tradeoff-reality-check-v1-1-0`).
   - The device sends only **6 values**: cart total, goal name, amount still needed, days delayed, percent of what's left, and tone.
   - The answer goes through the same check.

Every overlay and answer shows its route, how long it took, whether the facts were verified, and what left the device.

| What | Stays on the device | Saved to your account | Sent to the cloud (fallback only) |
| --- | --- | --- | --- |
| Impulse score and its signals (ad arrival, tab switches, timing) | ✅ | Only the level: low, medium or high | Never |
| The decision (Wait 24 hours / Buy anyway) | | Item, store, amount, goal | Never |
| Reality check | Full context, on-device | | The 6 values above |
| Wrapped, Coach, Ask TradeOff | Item names, dates | | Totals, counts and labels (store names only if you allow it) |

The same rules run in Ask TradeOff, Wrapped and the Coach.
- **Code writes the fact sentences.** The model only picks facts and phrases advice.
- **Every number is checked.** Each number in an answer must come from a tool result or from the stats.
- **Cloud requests carry no personal detail.** The cloud agent (Gemini with function calling) gets each tool result reduced to totals, counts and labels.

## Firebase products, and what each one visibly does

| Product | What you see |
| --- | --- |
| **AI Logic: hybrid on-device inference** | The **On-device · Gemini Nano** badge in the overlay, the daily briefing and Ask TradeOff. |
| **AI Logic: Server Prompt Templates** | The **Cloud · Server Prompt Template** badge. Three templates: the reality check, the Wrapped summary and the Coach's reason. |
| **AI Logic: function calling** | Ask TradeOff's cloud answers: "Looked up: get_stats, list_decisions". |
| **Authentication** | Google sign-in on the dashboard, in the extension (via the hosted sign-in page) and on iPhone. |
| **Cloud Firestore** | Goals, decisions, rules and settings, live across the dashboard, the extension and iPhone. Security rules check every write's shape. Aggregation queries (`sum`, `count`) give all-time totals. |
| **Remote Config** | Which template version runs, the default tone, the on-device switch, the pause timings, and iPhone's reminder delay. Shown in the Engine Lab on How it works. |
| **App Check** | reCAPTCHA Enterprise on the hosted dashboard. The debug provider in the extension and in debug iPhone builds. Enforced on AI Logic. |
| **Hosting** | The dashboard, the demo store and the extension's sign-in page. |

## The iPhone app

A SwiftUI app (iOS 26+) in [`ios/`](ios/). It's on the same Firebase project, so the same account and data. It's shown in the demo video.

- **Check a purchase:**
  - Share a product link to TradeOff, or paste it. The page is read on the iPhone (structured data first, then Apple's on-device model) and is never sent to the cloud.
  - Then the same facts, check and **Wait 24 hours / Buy anyway** as the extension.
- **Hybrid:** Apple Intelligence on the device first, then the same Server Prompt Template with the same 6 values.
- **Ask TradeOff and Wrapped:** the dashboard's agent and weekly summary, ported to Swift with the same checks.
- **Always on:**
  - A Shortcuts automation ("When Amazon is opened → TradeOff Check") shows your goal runway over the shopping app, with **Check a purchase** and **Just browsing**.
  - After **Wait 24 hours**, a local "Still want it?" reminder.
- **It works with a free Apple ID:** no paid developer account needed.

**Build it in the Simulator with your own Firebase project:**

1. In the Firebase console, add an iOS app with bundle ID `com.mindfornumbers.tradeoff`, and turn on Google sign-in in Authentication.
2. Download its `GoogleService-Info.plist` to `ios/TradeOff/Resources/` (it's gitignored; `GoogleService-Info.example.plist` shows the shape).
   - In `ios/TradeOff/Resources/Info.plist`, set the URL scheme to your plist's `REVERSED_CLIENT_ID`.
3. Open `ios/TradeOff.xcodeproj` in Xcode 26 or later. Choose an iPhone Simulator and press Run.
   - To look around without signing in, add the launch argument `-TradeOffDemo` (Product → Scheme → Edit Scheme → Arguments). It uses made-up data and saves nothing.
4. **Optional, for the cloud route:** debug builds use App Check's debug provider. Register the token the Xcode console prints, and create the templates (below) in your project.

More detail is in [ios/README.md](ios/README.md).

## Templates and Remote Config

The cloud prompts are Server Prompt Templates in the Firebase console. A word-for-word copy of each is in `docs/`.

| Template | Used for | Remote Config parameter |
| --- | --- | --- |
| `tradeoff-reality-check-v1-1-0` | The overlay's and iPhone's reality check | `engine_template_id` |
| `tradeoff-wrapped-v1-1-0` | The Wrapped summary | `wrapped_template_id` |
| `tradeoff-coach-v1-0-0` | The Coach's reason sentence | `coach_template_id` |

Other Remote Config parameters, with their defaults:
- `engine_tone` (`direct`) and `engine_on_device_enabled` (`true`).
- `agent_cloud_model` (`gemini-3.5-flash-lite`).
- The pause timings: `boss_medium_threshold` (40), `boss_high_threshold` (70), `boss_medium_cooldown_seconds` (10), `boss_high_cooldown_seconds` (30) and `boss_max_cooldown_seconds` (60).
- `ios_revisit_minutes` (1440).

Until a parameter is published, the code default applies (`src/lib/remoteConfig.js`). Switching `engine_template_id` to `tradeoff-reality-check-v1-0-0` rolls back without a release.

## Privacy

- **It never acts for you.** TradeOff never clicks, submits or buys anything. It never reads payment forms. **Wait 24 hours** is always available at once. **Buy anyway** waits at most 60 seconds by default; Remote Config can raise the cap to 5 minutes.
- **Signals stay on the device.** The impulse score and the signals behind it never leave it; only the level (low, medium or high) is saved with your decision.
- **The cloud is a fallback, and it shows its inputs.** It gets only the values listed above. Each overlay and answer has a **Show** or **What left this device** section that lists them.
- **Your data is yours.** Firestore's rules let only you read and write it, and they check each write's fields. Sample data lives in separate collections and is never mixed into your real totals.
- **No tracking.** No analytics and no ads. The only third-party script is Google's reCAPTCHA Enterprise on the hosted dashboard, for App Check.

## Tests

```sh
npm test            # 507 tests: dashboard, extension, agent and engine logic (node --test)
npm run test:rules  # 111 Firestore rules cases, run on Google's Rules API (needs `npx firebase-tools login`)
npm run lint
```

The iPhone app has 108 unit tests and 4 UI tests: open `ios/TradeOff.xcodeproj` and press ⌘U, or run `xcodebuild test -scheme TradeOff -destination 'platform=iOS Simulator,name=iPhone 17'` in `ios/`. Many of the cases are the web app's own, so the iPhone and the dashboard compute the same things.

## Build it yourself

```sh
npm install
npm run dev               # the dashboard and demo store at http://localhost:5173
npm run build:extension   # the extension into extension-dist/ (Load unpacked)
npm run deploy:hosting    # build and deploy the dashboard, demo store and sign-in page
```

Put your Firebase web config in `.env.local` (gitignored):
- `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID` and `VITE_FIREBASE_APP_ID`.
- `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` (the dashboard).
- `VITE_APPCHECK_DEBUG_TOKEN` (the extension and `npm run dev`).
- Optionally `VITE_DASHBOARD_URL`.

The build checks every output file: the debug token can never reach the hosted site, and the reCAPTCHA key never reaches the extension.

The full technical notes are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): the dashboard, the extension's checkout detection and safety rules, Boss Mechanics, the Coach, Ask TradeOff, Wrapped, the demo store and deployment.

## Repository

| Path | What |
| --- | --- |
| `src/` | The dashboard (React, Vite, Tailwind) and the shared logic: facts, engine, agent, Wrapped, rules |
| `extension/` | The Chrome extension (MV3): content script, background, offscreen engine, overlay, popup |
| `public/demo-store/` | The fictional Northwind Supply store and its sponsored post |
| `hosting/` | The extension's sign-in page |
| `ios/` | The iPhone app (SwiftUI) |
| `firestore.rules`, `scripts/test-rules.mjs` | Security rules and their tests |
| `docs/` | Template texts, screenshots and the architecture notes |
