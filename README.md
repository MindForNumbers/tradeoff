# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.

## Live

Hosted on Firebase Hosting:

| What | URL |
| --- | --- |
| Dashboard | https://opportunity-cost-fe9d6.web.app/ |
| Demo store: sponsored post (start here) | https://opportunity-cost-fe9d6.web.app/demo-store/sponsored.html |
| Demo store: product page | https://opportunity-cost-fe9d6.web.app/demo-store/product.html |
| Demo store: checkout ($249.99) | https://opportunity-cost-fe9d6.web.app/demo-store/checkout.html |
| Extension sign-in page | https://opportunity-cost-fe9d6.web.app/extension-sign-in.html |

The demo store needs the Chrome extension (below) to show the overlay.

**App Check**
- **Hosted dashboard and sign-in page:** reCAPTCHA Enterprise. The key `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` allows only `opportunity-cost-fe9d6.web.app` and `opportunity-cost-fe9d6.firebaseapp.com`, and is registered in Firebase App Check. This project uses the free tier without billing: up to 10,000 assessments a month, after which App Check tokens stop being issued until the next month.
- **Chrome extension:** the App Check debug token (`VITE_APPCHECK_DEBUG_TOKEN`). reCAPTCHA can't run in an extension.
- **`npm run dev` (localhost):** the same debug token.
- **Enforcement:** AI Logic enforces App Check. Firestore and Auth don't yet; turn that on just before submission, after checking the extension.
- **Build checks:** the extension build fails if the reCAPTCHA key gets into it. Hosted builds fail if the debug token gets in, or if the dashboard lacks the reCAPTCHA key.
- **Without a key:** if the key isn't set, the hosted Engine Lab shows a note and skips the cloud route instead of erroring.

## The dashboard

The hosted dashboard (React, client-side routes; Firebase Hosting sends every path to `index.html`).

- **Top nav:** Home, Activity, Goals, Coach and How it works, with the calm-streak chip and an account menu (sample data, extension setup, sign out). On phones the nav is a scrollable row under the logo.
- **Home:** a greeting with a goal-runway line worked out in code (`src/lib/runway.js`: the unfinished goal closest to done at your monthly savings, "Lisbon trip is about 12 weeks away at $600 a month."), four shortcuts (Try a checkout → the demo store, Your Wrapped, Your goals, Your rules with their count), four tiles (Money held back, Changed your mind, Calm streak, Goal progress) and the 5 most recent decisions with **View all**. The cards and tiles open their detail pages.
- **Detail pages:**
  - **Activity:** all decisions, filtered by outcome (Waiting, Went ahead, Bought, Changed your mind), store, tag and period (`src/lib/activityFilters.js`).
  - **Goals:** goals and monthly savings.
  - **Coach:** your rules and the Coach's suggestions.
  - **Wrapped:** weekly or monthly.
  - **How it works:** the hybrid AI explained, what never leaves the device, what's saved to your account and what the cloud gets, the Firebase products, and the Engine Lab (with its Remote Config row).
- **Ask TradeOff, the right rail:** always visible on desktop and laptop widths. Today's briefing (the daily check-in, kept for the day) on top, suggested questions, the Coach's suggestions as insight cards with Apply / Not now, the conversation, and the input at the bottom. Below 1024 px it becomes a floating **Ask TradeOff** button that opens a full-screen panel (Escape or Close shuts it).
- **All-time totals:** Money held back, Changed your mind, went ahead and bought come from Firestore aggregation queries (`sum` and `count`, `loadAllTimeTotals` in `src/lib/intercepts.js`), so they count every decision, not just the newest 500. The queries with a filter need the composite indexes in `firestore.indexes.json`, and a query with `sum('amount')` needs `amount` in its index too (without it Firestore answers "The query requires an index"). While the indexes build, the totals fall back to the newest 500, the tile says so, and in dev the console logs why.
- **Checked at:** 1440×900, 1280×800, a 13" laptop (1470×830), 125% zoom (1176×664), a tablet (820×1180) and a phone (390×844): no sideways scrolling on any page, the rail on desktop and laptop widths, the floating button on tablet and phone.

**Onboarding**

- **First sign-in:** a 3-step setup (a goal, monthly savings, a tone), skippable at any point, or "Explore with sample data" instead. It's saved as `users/{uid}.setupDone`; accounts that already have goals skip it.
- **Extension detection:** the hosted dashboard (and `npm run dev` on port 5173) is in the extension's `externally_connectable` list, so it sends the extension one message, `tradeoff:ping` with no fields (`src/lib/extensionLink.js`). The background answers only `{ installed, version, signedIn }`, and only to those pages in a tab. It answers "installed" at once: on a cold start (the offscreen document and Firebase still starting) the sign-in state comes back as `null`, the page shows "Installed. Checking sign-in…" and asks again every second for up to 10 s (`watchExtension`). Measured live on a cold start: "installed, checking sign-in" after about 0.5 s, the sign-in state after about 4 s. Without the extension, the page shows the install steps.
- **Welcome page:** the extension opens `/welcome` once, right after it's installed (not on updates). It shows whether the extension is found and signed in, the install steps, and a sign-in button; it works signed out too.
- **Get started checklist on Home:** add a goal, install and sign in to the extension, try a demo checkout, ask a question. Dismissible (`users/{uid}.checklistDismissed`).

**Sample data**

- **Explore with sample data** (Home, the account menu, or the setup) writes a made-up history: 46 checkouts over 6 weeks at invented `.example` stores, 3 goals, 2 rules and monthly savings (`src/lib/sampleData.js`, seeded so it's always the same).
- **Kept apart:** it lives in `users/{uid}/sampleDecisions`, `sampleGoals` and `sampleSettings/main`, never in your real collections. The extension never reads it, and it's never added to your real totals.
- **The Sample view:** a banner says so on every page, and everything carries a "Sample" label: the greeting, decisions, goals, Wrapped and every Ask TradeOff answer. Apply and the rule switches are off there, and the goal forms are read-only.
- **Remove sample data** (the banner or the account menu) deletes all of it in one batch.
- **Firestore rules:** sample documents are created and deleted, never updated. Their dates must be in the past (up to 400 days), decisions must carry `sample: true`, and goals, rules and monthly savings use the same checks as the real ones.

### Light and dark

- **The setting:** System (the default, which follows the OS and switches live), Light or Dark. It's in the dashboard's account menu and in the extension popup.
- **Where it's kept:** on the device first (`localStorage` on the dashboard's origin, `chrome.storage.local` in the extension), so it applies before sign-in. It's also synced to `users/{uid}.theme`, so the dashboard and the extension share it:
  - The popup saves through the background and the offscreen document.
  - The offscreen document watches `users/{uid}.theme` and hands changes to the background, which stores them on the device.
  - The Firestore rules allow only `system`, `light` or `dark`.
- **One set of tokens:** `src/theme.css` is imported by the dashboard, the overlay, the popup and the hosted sign-in page. In light, `<html data-theme="light">` swaps Tailwind's palette values: a soft off-white page, white cards with subtle borders and shadows, and darker greens and ambers for text and badges. The layout and classes stay the same. The store-page widgets (toast, hover goal bar, urgency pill) use the same idea with CSS variables in their shadow roots (`extension/src/contentTheme.js`).
- **No flash:** the theme is set before first paint.
  - Dashboard and hosted sign-in page: an inline script in the HTML.
  - Popup and overlay: `extension/public/theme-boot.js`, because MV3 doesn't allow inline scripts. The overlay gets the setting as `?theme=` from the content script, so it follows the user's setting, not the store's colours.
- **Contrast:** every page was checked with axe's color-contrast rule in both themes at desktop, 13" at 125% and phone widths, and all pass WCAG AA.

## Chrome extension

The TradeOff Chrome extension lives in `extension/` and is built separately from the dashboard. On checkout pages it reads the cart total and shows a "Before you buy…" overlay that compares the purchase with one of your goals from the dashboard, and it pauses clicks on the place-order button until you choose "Wait 24 hours" or "Buy anyway".

**Build it**

```sh
npm run build:extension   # one-off build into extension-dist/
npm run watch:extension   # rebuild on every change (a dev build: see below)
npm run build:extension:dev   # one-off dev build
```

**Dev builds and logs:** in a dev build (`watch:extension`, `build:extension:dev`, or `TRADEOFF_DEV=1`), the store page's console lines include totals and page addresses. Other builds log the same lines without totals, amounts or URLs.

**Load it in Chrome**

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension-dist/` folder.
3. After a rebuild, click the reload icon on the TradeOff card, then refresh the page you're testing.

**Try it on the demo store**

Use the hosted demo store (see **Live** above), or start the dev server with `npm run dev` and open:

- http://localhost:5173/demo-store/product.html: a product page for a fictional store, Northwind Supply
- http://localhost:5173/demo-store/checkout.html: the checkout page ($249.99)
- http://localhost:5173/demo-store/checkout.html?total=1249.50: the checkout page with a different total
- http://localhost:5173/demo-store/sponsored.html: a made-up sponsored post. **Shop now** opens the product page with `utm_source=instagram&utm_medium=paid`, the tags a paid social ad adds. Click **Add to cart** within a minute and the overlay shows a high impulse score.

The product page has **Add to cart** and **Buy now** buttons, plus made-up urgency messaging, labelled as such on the page: a "Deal ends in" countdown, "Only 3 left in stock", "14 people have this in their cart" and a ticked "Subscribe & save" box. The checkout page has a reservation timer and a ticked box. See **Product pages** below.

On the checkout page, the overlay opens and the page's DevTools console logs `[TradeOff] checkout detected { store, source }` (plus `total` and `url` in a dev build). After "Buy anyway", "Place your order" goes through; until then, clicking it reopens the overlay. The extension also runs on Amazon product pages, carts, checkouts and order confirmations (only those paths: `/dp/`, `/gp/product/`, `/gp/cart/`, `/cart`, `/gp/buy/`, `/checkout/` and the mobile `/gp/aw/` ones); see **Checking Amazon** below.

**Checkout detection**

- **Place order** is caught however it's triggered: a click, Enter or Space on the button, or a form submit (including Enter in a checkout field). A form that also has other buttons, like Amazon's cart with Delete and Save for later, is only caught through its place-order button.
- **Single-page checkouts:** the content script watches URL changes (Navigation API, history, hash) and DOM updates, so a checkout reached without a page load is detected too. It opens one overlay at most, also after the extension updates mid-checkout.
- **Never blocks the page:** if the total can't be read, the click goes through and the console logs `[TradeOff] detection failed: couldn't read the cart total (reason)`. The reasons are: no total element, no dollar amount in it, a non-USD total, or $0.00. If the overlay doesn't load within 8 seconds, it's removed and checkout continues.
- **After you reload or update the extension**, store tabs that were already open keep the old copy of the content script, which can no longer reach the extension. It stops cleanly (no "Extension context invalidated" errors) and closes its overlay. The first time you press Place order there, it shows "TradeOff was updated. Refresh this page." with a Refresh button; press Place order again to continue without TradeOff.

**Toolbar popup**

Click the TradeOff icon in Chrome's toolbar:
- **Account:** sign in or out, the money held back today and in total.
- **Engine:** Gemini Nano is ready, warming up or unavailable (with what to do), and whether the cloud fallback is available.
- **Tone:** Gentle, Direct or Tough. Your choice is saved to `users/{uid}.tone` and overrides the Remote Config `engine_tone` default in both the on-device and cloud prompts.
- **Enable TradeOff on this site:** on any https store that isn't built in. Chrome asks for that one site. **Sites you enabled** lists them, with Remove (see **Testing on real stores**).
- **Pause TradeOff on this site:** turns TradeOff off for the current store until you turn it back on. Kept on this device (`chrome.storage.local`); it takes effect at once, without a reload.
- **Fewer reads:** the account part (money held back, streak, goals count, tone) is kept for 5 minutes in `chrome.storage.session`, so opening the popup again only asks for the engine state. A sign-in or sign-out, a tone change, a new decision or an order confirmation clears it.
- **Open dashboard:** opens `VITE_DASHBOARD_URL` (set it in `.env.local`), or the hosted dashboard, https://opportunity-cost-fe9d6.web.app/, if that isn't set. Set it to http://localhost:5173/ to open your dev server instead.

The popup reads the current tab's address through the `activeTab` permission, which Chrome grants only when you click the icon.

**Icons:** `npm run icons` redraws the extension icons (`extension/public/icons/`, 16 to 128 px) and the dashboard favicon from the logo. No image tools are needed.

**Server Prompt Templates (the cloud route)**

The cloud route uses Firebase AI Logic Server Prompt Templates. The Firebase console holds the live copies; `docs/` keeps a record of each.

| Template | Used for | Status | Text |
| --- | --- | --- | --- |
| `tradeoff-reality-check-v1-1-0` | the overlay's reality check (and the Engine Lab) | current default (`engine_template_id`) | `docs/prompt-template-v1-1-0.md` |
| `tradeoff-reality-check-v1-0-0` | the same | previous version | same file (v1-1-0 is v1-0-0 plus three rules) |
| `tradeoff-wrapped-v1-1-0` | the dashboard's Wrapped summary | current default (`wrapped_template_id`, also published in Remote Config) | `docs/prompt-template-wrapped-v1-1-0.md` |
| `tradeoff-wrapped-v1-0-0` | the same | previous version (before the glossary) | `docs/prompt-template-wrapped-v1-0-0.md` |
| `tradeoff-coach-v1-0-0` | the Coach's reason sentence | current default (`coach_template_id`) | `docs/prompt-template-coach-v1-0-0.md` |

Until a parameter is published in Remote Config, its code default in `src/lib/remoteConfig.js` applies. The Engine Lab's **Remote Config** row lists every parameter with its value and its source ("Remote Config" or "default"). Set `engine_template_id` to `tradeoff-reality-check-v1-0-0` to roll back without a release.

**Where the engine runs, and its logs**

The Opportunity Cost Engine (Gemini Nano and the Firebase calls) runs in a hidden offscreen document that stays open for the whole browser session, so Nano stays loaded across pages. The extension asks it to warm Nano up on supported product, cart and checkout pages, before you reach the overlay.

To see the engine's logs (prefix `[TradeOff engine]`: Nano status at warm-up, which route answered, timings):

1. Open `chrome://extensions`.
2. On the TradeOff card, next to **Inspect views**, click **offscreen.html**. (The link appears once a supported page has been opened.)
3. In the DevTools window that opens, check the **Console** tab.

The store page's own console shows the content script (`[TradeOff]`), and the background service worker's logs are under **Inspect views: service worker**.

When the background or the offscreen document rejects a message, it logs which check failed, for example `rejected tradeoff:run (privateContext.itemCategory: expected text of at most 200 characters, got text of 312 characters)` or `(sender: expected the overlay, got a content script)`. It logs field names, types and sizes, never the values. Expected fallbacks, such as Gemini Nano taking longer than 6 seconds, still warming up or busy, are logged with `console.info`, so they don't appear under **Errors** on `chrome://extensions`. Real failures are still warnings.

**Signing in**

The overlay compares a purchase with your own goals, so it needs you signed in with the same Google account as the dashboard. Click **Sign in with Google** in the overlay:

1. A small window opens with TradeOff's sign-in page, `https://opportunity-cost-fe9d6.web.app/extension-sign-in.html`.
2. Click **Continue with Google** and pick your account.
3. The page passes Google's sign-in token to the extension, the window closes, and the overlay loads your goals.

You stay signed in across pages and browser restarts. **Sign out** is at the bottom of the overlay.

Why a hosted page: Firebase's Google popup can't open inside an extension's offscreen document, so the popup runs on a normal web page instead. The page keeps no session of its own; it sends only the Google ID token, and only to this extension's ID. The extension accepts that message only from that page (`externally_connectable` in the manifest, plus sender checks in `background.js`).

The overlay uses your newest unfinished goal, and a dropdown lets you switch; it remembers your choice. It uses your **Monthly savings** from the dashboard, or $500 a month until you set it.

The extension's ID is fixed by the `key` in `extension/manifest.json`: `kcegoipihmgmfdcpflnlbafjcbgbkgnm`. The sign-in page sends the token to that ID, so keep the key.

**What gets saved**

When you're signed in, each choice in the overlay is saved to Firestore as `users/{uid}/intercepts/{id}`:
- **Fields:** decision (`saved` for "Wait 24 hours", `continued` for "Buy anyway"), the amount, the goal, the store and item names, which reality check you had when you chose (`route`), whether its facts were verified, and the days-delayed and percentage figures.
- **Route:**
  - `on-device` or `cloud`: the AI had answered.
  - `pending`: you chose before the AI answered, or there was no goal to compare. The dashboard shows it as **Before AI** in grey.
  - `fallback`: the engine failed, so you saw the sentence built on your device. The dashboard shows it as **Fallback** in amber.
  - Records saved before step 3.7 used `fallback` for both of the last two.
- **"Wait 24 hours"** also records `revisitAfter`, 24 hours later. It doesn't change the goal's saved amount, because no money actually moved.
- **"Buy anyway"** records `continued`: you went on to checkout, which isn't yet a purchase. Records saved before R2 say `bought`; they're shown as they are.
- **Order confirmations:** when an order confirmation page opens, the content script reads only the order total and sends it to the background, which takes the store's name from the page address. Confirmation pages are Shopify's thank-you and order status pages (`/checkouts/…/thank-you`, `/orders/…`), Amazon's "Order placed" page, and the demo store's `confirmation.html`, which its "Place your order" now leads to. The offscreen document then marks the most recent `continued` decision for that store, made within 24 hours with a similar amount (10% below to 30% above, for shipping, tax or a protection add-on), with `confirmed: true` and `confirmedAt`. Without a total on the page (some Amazon pages), only the latest decision for the store from the last 2 hours is marked. The order number, address, email and payment details are never read or stored. Each confirmation page is reported once: a reload, or reopening it from the browser's history, confirms nothing twice. It's remembered for 24 hours as a hash of its address, never the address itself. A second order with the same total at the same store has its own confirmation page, so it's still confirmed. The demo store gives each order its own confirmation page, as real stores do. A decision made moments before the order still counts, while its server timestamp is pending.
- **Firestore rules:** a decision can be updated exactly once, only to add `confirmed` (true or false) and `confirmedAt` (server time) to a `continued` decision, with `confirmed: true` only within a day of the decision. `npm run test:rules` checks the rules with Google's Rules API (needs a signed-in Firebase CLI).
- **Never saved:** impulse or browsing signals.

The buttons never wait for the save. The offscreen document retries once and logs a failure. When you're signed out, nothing is saved.

**Money held back** and the other all-time totals come from Firestore aggregation queries (see **The dashboard** below); the dashboard's one live listener (the newest 500 decisions) feeds Recent decisions, Activity, Wrapped and the agent. Each decision is marked:
- **Waiting**: "Wait 24 hours".
- **Bought**: confirmed by an order confirmation page, or an old `bought` record.
- **Went ahead**: "Buy anyway" (stored as `continued`), waiting up to 24 hours for an order confirmation.
- **Changed your mind**: went ahead, but no order confirmation within 24 hours.

**Glossary** (the same words in the overlay, popup, dashboard, agent, Wrapped and Coach): the buttons are **Wait 24 hours** and **Buy anyway**. Wait 24 hours → **Waiting**, and its money is **money held back** (never "saved"). Buy anyway → **Went ahead** → **Bought** (an order confirmation was seen) or **Changed your mind** (none within 24 hours). The stored values stay `saved` and `continued`.

"Changed your mind" is counted separately (its own tile and a line under the total), never in Money held back.

**Dashboard errors and loading:** each data source (decisions, settings, goals) has its own error line, so one recovering never hides another's. Errors are shown as plain sentences (`src/lib/friendlyErrors.js`); the raw error is logged only with `npm run dev`. Ask TradeOff, the Engine Lab and the AI engine (`firebase/ai`) load on demand, after the first paint.

**Impulse score and Boss Mechanics**

The overlay shows an impulse score from 0 to 100, its level (low, medium or high) and the reasons behind it, such as "Arrived from an ad" or "Reached checkout in 38 s". The score is calculated on this device. It goes into the on-device (Gemini Nano) prompt, but never into the cloud prompt or the saved decision.

- **Signals:** the content script notices how the store visit started (ad or social tags and click IDs, or a social or ad referrer), tab switches during the visit, and when you reach a product page and the checkout. The background keeps them per tab in `chrome.storage.session`, which store pages can't read and which clears when the tab closes or the browser quits. The time of day is read when the score is calculated. "Wait 24 hours" also remembers the checkout on this device (a one-way hash, not the cart's contents), so coming back to it can count.
- **Formula:** `src/lib/impulseScore.js` documents the weights. A calm daytime visit scores 10. An ad or social arrival, late night (11 pm to 4 am), a checkout less than a minute after the product page, and tab switches raise the score. Returning within 24 hours of saving the same checkout raises it, and returning after waiting 24 hours lowers it.
- **Boss Mechanics:** below 40, Buy anyway is available at once. From 40 to 69 it unlocks after 10 seconds; from 70, after 30 seconds, with a countdown ring and "Take a breath." Wait 24 hours is always available at once. The cooldown's end time is stored per tab and checkout, so refreshing or reopening doesn't reset it. The countdown is announced to screen readers every 10 seconds, and the ring doesn't animate when reduced motion is on.
- **Tuning:** Remote Config parameters `boss_medium_threshold` (40), `boss_high_threshold` (70), `boss_medium_cooldown_seconds` (10) and `boss_high_cooldown_seconds` (30). The defaults in brackets apply until you add them in the Firebase console, and invalid values fall back to them. `boss_max_cooldown_seconds` (60) caps the total wait once Coach rules add to it.
- **Signal breakdown (development only):** with the unpacked extension, the store page's console shows a collapsed group, `[TradeOff overlay] impulse score … signal breakdown`, with every line of the formula. The service worker's console logs the same. Store installs don't include it.

**Tests:** `npm test` runs the unit tests (Node's built-in test runner; `.jsx` components are compiled with Vite's transform and rendered in jsdom). They include the toolbar popup rendered against the real background listener (`extension/popup/popup.dom.test.js`: the pause switch, Open dashboard, unsupported pages), the content script's hold-and-release of the checkout click on the real demo checkout page (`extension/src/content.dom.test.js`: held until a choice, released after Buy anyway, held again after Save, ignored when paused or without a total, and no totals or URLs in production logs), and the score formula, the visit signals, arrival detection, decision routes, the popup's messages, engine status copy, total detection, Amazon page types, enabled sites, the Shopify and generic adapters, checkout-button matching on real markup (Allbirds' cart drawer, in `extension/src/fixtures/`, loaded with jsdom), reading a sample Shopify checkout page and the last-chance rules, the check on Gemini Nano's picked total, the safety rules, and the product-page layer (I2): the goal bar's numbers and placement, Add to cart and Buy now detection, product grid cards (an Allbirds-like grid with sale and full prices), Shopify's product JSON, the urgency patterns on the real demo pages, how Gemini Nano's answer is read, and the message checks.

**Checking Amazon**

The Amazon selectors in `extension/src/stores.js` were reviewed against Amazon's known cart and checkout markup but haven't been confirmed on a live cart. Before relying on them, check these on a real Amazon cart (Amazon's markup changes often, and it varies with account, region and A/B tests). Keep the store page's console open for `[TradeOff]` logs.

1. **Cart total:** on https://www.amazon.com/gp/cart/view.html the console logs `[TradeOff] checkout detected` with the right subtotal and `source: '#sc-subtotal-amount-buybox …'` or `'#sc-subtotal-amount-activecart …'`. If it logs `detection failed`, inspect the subtotal and add its selector to `totalSelectors`.
2. **Item name:** the overlay shows the first active item's title, plus "+ N more". Items under "Saved for later" must not count.
3. **Proceed to checkout:** clicking it, and pressing Enter on it, opens the overlay. Delete, quantity changes, "Save for later" and gift checkboxes must not.
4. **"Added to cart" page** (`/cart/smart-wagon`, after Add to Cart): the subtotal is found (`#sw-subtotal`), and its Proceed to checkout button is caught.
5. **Checkout page** (`/checkout/…` or `/gp/buy/…`): the order total matches "Order total" in the summary (`.grand-total-price`), and **Place your order**, at the top or bottom, opens the overlay. Note whether the URL changes between steps (address, payment, review) without a page load; the overlay should still open once per step, never twice.
6. **Buy Now** on a product page opens Amazon's quick-checkout panel in an iframe. TradeOff doesn't run in iframes yet, so expect no overlay there and report what you see.
7. **Non-USD or $0:** a gift-card-covered order ($0.00) or a non-USD total should log `detection failed` with that reason and let you place the order.
8. **Pause:** turn on "Pause TradeOff on this site" in the popup on amazon.com. Proceed to checkout must go straight through.

**Testing on real stores**

> **Warning: never complete a real payment while testing.** Stop at the cart or at Shopify's checkout page. If a test order goes through, cancel it with the store.

Besides the built-in stores (the demo store and Amazon), TradeOff runs on any https store you turn it on for. It never gets access to sites up front: the manifest only has `optional_host_permissions` for `https://*/*`, and Chrome asks you once per site.

1. Build and load the extension (`npm run build:extension`, then reload TradeOff on `chrome://extensions`).
2. Open a store, for example a Shopify store's product page. To test the impulse score, arrive the way a shopper would: from an Instagram, Facebook or TikTok link, or with ad tags (`utm_*`, `fbclid`, `gclid`, `ttclid`) in the address.
3. Click the TradeOff icon, then **Enable TradeOff on this site**. Chrome asks to let TradeOff "read and change your data" on that one site; click **Allow**. TradeOff starts on that tab right away (no reload) and on every later visit.
4. Add something to the cart and open the cart drawer or `/cart`. The console (the store page's DevTools) logs `[TradeOff] Shopify store detected`, then `cart seen; checkout button ready {button}`, or a warning `cart seen, but no checkout button found` with the labels of the cart's buttons (send those if a store's button isn't recognized).
5. Press **Check out**. The overlay opens with the cart total and items, and the console logs `place order (click) intercepted {total, source}`. `source` says where the total came from: `/cart.js`, a page selector, or Gemini Nano.
6. Choose **Wait 24 hours** or **Buy anyway**. After Buy anyway, press Check out again to go on.
7. **Last chance on Shopify's checkout page** (`/checkouts/…`): when that page opens, the overlay appears once per checkout with the total from the order summary, and the console logs `last chance: overlay shown on the checkout page`. This covers Shop Pay, PayPal and other express buttons, and wallet buttons in a cart drawer that skip the Check out button. Nothing on the page is held: the payment buttons work even while the overlay is up. **Wait 24 hours** shows the confirmation and goes back to the cart; **Buy anyway** just closes the overlay. It's skipped (with a console line saying why) if it was already shown for this checkout and amount, or if the overlay appeared at the cart for the same amount (the checkout's total or subtotal) in the last 10 minutes. "Shown" means the overlay page loaded and was on screen: if it never appears (the page removed it, or it didn't load), nothing is recorded, and the next visit asks again.
8. To turn it off: in the popup, pause the site, or under **Sites you enabled** click **Remove**. Remove also gives back Chrome's access to the site.

**How totals are found**
- **Shopify:** the store is recognized from its markup (Shopify's meta tags and scripts). The total and items come from the cart JSON (`GET /cart.js`, read-only), fetched when the page loads, when you point at the checkout button and after cart changes. If the cart just changed and the JSON isn't updated yet, the total shown in the cart page or drawer is used. Only USD totals are read; others log `detection failed` with the reason.
- **Shopify checkout buttons:** `name="checkout"` (Update on the same cart form still works), any submit button of a form posting to `/checkout`, links to `/checkout` or `/checkouts/…` (also with a locale such as `/en-ca`), labels such as "Checkout", "Check out", "Proceed to checkout" or "Secure checkout" (also with a price, as in "Checkout • $98.00"), and an id, class or test id containing "checkout" (Allbirds' `#cart-drawer-checkout-button`). The listeners are on the window, so cart drawers added after the page loaded are covered, and so are buttons inside web components (open shadow roots). Express and wallet buttons ("Checkout with PayPal" too), and buttons labelled like "Close", "Remove", "View cart" or "More information", never match.
- **Package-protection apps** (Redo's Checkout+, Route, Corso, …) often hide the store's checkout button and add their own, such as "Checkout+ | $597.68" and "Checkout without package protection". Labels that start with "Checkout" followed by symbols or a price, and "Checkout with(out) …", match. These buttons may be a div, a paragraph or a link with a click handler (matched when they look clickable), and may live in a closed shadow root (Checkout+ does), which TradeOff opens with `chrome.dom.openOrClosedShadowRoot` to find the button under the pointer. Some act on the press itself rather than the click (Checkout+ navigates on pointerup), so a primary press on a checkout button opens the overlay at `pointerdown`, before the press completes. When the button's label has an amount ("Checkout+ | $597.68": the cart plus the protection add-on), that amount is shown.
- **Shopify's checkout page:** the order summary's "Total" row (and "Subtotal"), read by role and label because the class names are hashed. Only the text of those table cells is read, never anything typed into the checkout form.
- **Other stores:** common total selectors, then labels such as "Order total", "Estimated total" or "Subtotal". Checkout buttons are found the same way as on Shopify ("Check out", "Proceed to checkout", "Place order", "Pay now"). "Buy now" is left out, because it skips the cart.
- **Last resort, on this device only:** TradeOff collects up to 8 short snippets near "Total" or "Subtotal" and asks Gemini Nano in the extension's offscreen document which one is the order total. The snippets never go to the cloud. The answer is used only if that exact amount appears in a snippet and in the page text. Otherwise the console logs `detection failed`, with Gemini Nano's reason, and the click goes through.

**Wrapped, the calm-day streak and the intent tag (I4a)**

- **Intent tag:** in the overlay, signed in, an optional one-tap row asks "What's behind this one?": Planned, Upgrade, Stress, Boredom or FOMO. Tap again to clear it. It is never required and never blocks the buttons. It's saved on the decision as `intent` (that fixed list, or null).
- **Impulse level:** each decision now also stores `impulseLevel`, only the score's label (`low`, `medium` or `high`, worked out on the device). The score, its reasons and the signals behind it are never stored.
- **Rules:** both fields are optional (older extension builds don't send them), may be null, and must come from their fixed lists.
- **Stats:** `src/lib/wrappedStats.js` (pure, unit-tested) works out, for this week (from Monday) or this month:
  - money held back and the number of waits;
  - bought (confirmed), went ahead (waiting for an order) and changed your mind;
  - top stores and intent counts;
  - the riskiest hour band and day of the week, where "Buy anyway" decisions and high impulse levels cluster;
  - the average impulse level;
  - the on-device versus cloud share of reality checks;
  - the calm-day streak.
- **Calm-day streak:** consecutive days, up to today, with no confirmed purchase made at a high impulse level. Calm or medium purchases, waits and changed minds never break it. It shows as a chip in the dashboard header and in the popup, with positive copy only ("5 calm days in a row", "A fresh start today").
- **Wrapped card:** on the dashboard, with a Weekly / Monthly toggle. It shows the stats and a three-sentence summary: what went well, one pattern, one encouraging suggestion.
  - **Written by:** Gemini Nano on this device, from the full stats.
  - **Cloud fallback:** without Nano, the Server Prompt Template `tradeoff-wrapped-v1-1-0` (Remote Config `wrapped_template_id`). It gets only totals, counts and display labels ("FOMO", "late night"): no item or store names, and no time beyond the hour band. The template text is in `docs/prompt-template-wrapped-v1-1-0.md`, copied word for word from the live template through the AI Logic API; the on-device prompt uses the same instructions and stats lines, and a test checks them line by line.
  - **Number check:** any number in the AI's text must be one of the stats' numbers, and shaming wording is rejected. Otherwise the card uses a summary built in code.
  - **What the card shows:** the On-device, Cloud or "Written from your stats" badge, and what left this device.
  - **Caching:** the summary is cached for the browser session, so the cloud isn't asked again on every visit.
  - **Before there's data:** with no decisions in the period the card shows an empty state. With fewer than 3, it shows the stats without a written summary.
  - **History:** the dashboard's one decision listener (the newest 500) feeds Wrapped, the streak, Recent decisions, Activity and the agent. The all-time totals use aggregation queries instead.

**Ask TradeOff: the agent (I5)**

- **The chat:** on the dashboard, "Ask TradeOff" answers questions such as "Where did my money go this month?", "Why do I keep buying at night?" or "Help me reach my Stocks goal sooner." The answers are short, warm and non-judgemental.
- **Tools:** the agent calls tools that our code runs in the browser on your own data, with every argument validated (`src/lib/agentTools.js`).
  - **Read-only:** `get_stats(period)`, `list_decisions(store, intent, decision, hourBand, period, limit)`, `get_goals()`, `get_rules()`.
  - **Actions:** `propose_rule`, `propose_monthly_savings`, `propose_goal`, `propose_checkin`. These are never executed. Each one becomes an action card with Apply / Not now.
  - **Writes:** only Apply writes anything, through the existing validated paths (`src/lib/agentApply.js`), and Firestore's rules check it again.
- **On-device first (Gemini Nano):** Nano runs the agent with the full tool results, store and item names included.
  - Chrome's Prompt API has no stable tool calling yet (it's behind a flag), and Firebase AI Logic's on-device route sends text only (it refuses function-response parts). So the tool loop is ours (`src/lib/agent.js`).
  - Nano answers each step as JSON constrained by a schema (structured output via `responseConstraint`): call one tool, or answer.
  - If Nano isn't available, or twice can't follow the format, the question goes to the cloud.
- **Cloud fallback:** Firebase AI Logic function calling with a Gemini model (Remote Config `agent_cloud_model`, default `gemini-3.5-flash-lite`). The loop is still ours, so each tool result is reduced before it's sent.
  - **What the cloud gets:** totals, counts and labels only. No store names, item names, dates or days.
  - **The one exception:** a clearly labelled switch, "Let the cloud coach see store names" (off by default; `users/{uid}.agentCloudStores`), adds store names. Item names and dates never go.
- **Checked answers:** every number in an answer must come from a tool result the model saw. Otherwise the tool results are shown plainly. Each answer shows its On-device / Cloud badge, the tools it looked up, and what left this device.
- **Clear money words:** the tool results keep four things apart, in total and per store: checkouts paused, money spent (confirmed purchases only), money from checkouts that went ahead without a confirmed order, and money held back (Wait 24 hours). The field names say the same (`moneyHeldBack`, `wentAheadNoOrder`). Money is pre-formatted ("$10,999.56"), and the number check accepts it. The agent says "checkouts" for paused checkouts and calls only confirmed ones "purchases" or "spent".
- **Fact sentences:** like the Coach, the tools return ready-made, correct sentences written in code, and the model may only choose, order and lightly connect them.
  - **Money:** `get_stats` and `list_decisions` give sentences such as "You held back $5,638.68 by waiting on 18 checkouts."
  - **Goals:** `get_goals` gives sentences such as "If this month's $1,499.94 in purchases had gone to Stocks, you'd reach it about 11 weeks sooner."
  - **Refused answers:** an answer is replaced by the sentences if it turns a fact around ("spent … brought you closer"), pairs an amount with the wrong count ("$5,638.71 by pausing 44 checkouts"), or writes a raw field name.
- **Compose mode for common questions:** money ("Where did my money go this month?"), time of day ("Why do I keep buying at night?"), a named goal, and budget questions are answered in code.
  - **What code does:** it looks the facts up and writes them as numbered sentences. Some are always shown: the premise correction, and how much a goal still needs.
  - **What the model does:** Gemini Nano, or the cloud with a JSON response schema, only returns which facts to show (their IDs) and 1 or 2 sentences of advice. Code prints the chosen facts verbatim, in their order, then the advice.
  - **The advice check:** the advice must have no numbers or amounts, no store names, no reason a chosen fact doesn't name, no guessed causes, offers or shaming. Otherwise a code-written encouraging line is used.
  - **Store facts and the cloud:** facts that name a store go to the cloud as "a fact about one of their stores", unless the store-names setting is on.
  - **Open questions:** these still use the tool loop.
- **Budget route:** "How can I budget my spending?", "Help me spend less" or "Set a budget".
  - **The facts:** code works out, over the last 8 weeks, average weekly and monthly confirmed spending, how many "Buy anyway" checkouts didn't end in a confirmed order, and a weekly cap 20% below the average (rounded to $5, or $10 above $100) with its daily amount.
  - **The card:** the answer ends with a daily cap rule at that amount. If you already have a daily cap, it's a monthly savings card instead.
- **Premise check:** for "why do I keep…" questions about a time of day, a store or a tag, code compares the one named with the busiest one in the data. When another has more checkouts, the answer opens with a code-written sentence with both counts:
  - "Most of your checkouts this month happen in the morning (5 am–12 pm); 17 were at night."
  - "3 of your checkouts this month were at Northwind Supply (demo); 1 was at allbirds.com."
  - "You tagged FOMO most often this month (6 times); Boredom 1 time."
- **No guessed causes:** a tag (FOMO, Boredom…) may be mentioned only if a tool returned it for that slice. Hedged causes ("possibly driven by…") are refused everywhere.
- **Period wording:** "this month", "monthly", "last 30 days" and similar mean the month; "this week", "weekly", "last 7 days" the week; no period means the month. After one refused call the model is told the exact allowed values. The same refusal a second time runs the tool with its defaults and asks for the answer, so it never loops.
- **Goal maths:**
  - Time is in weeks under 3 months, and to one decimal month above that.
  - An extra monthly amount is only suggested when it reaches the goal at least 2 weeks sooner: the smallest one from $25 up, at most doubling the savings and never more than $500. A $100 that saves less is left out.
  - A goal answer ends with one card whenever it would help: that monthly amount, or else the Coach's top rule.
- **Goal questions:** Read-only tools never ask permission; an answer that offers to "look into it" is replaced by the facts. With several goals and none named, TradeOff asks which one and offers them as choices, before any model runs. Each answer has at most one action card.
- **On-device reliability:**
  - **One Nano queue** (`src/lib/nanoQueue.js`): one on-device prompt at a time, in this order: your question, then the daily check-in, then the Wrapped summary, then the Coach reasons. A running prompt is never cut off, but whatever waits with a higher priority goes next. Your question waits up to 25 s; Wrapped and the Coach wait up to 60 s, then use the cloud. Gemini Nano warms up when Ask TradeOff comes into view.
  - **The daily check-in starts last:** only after the Wrapped summary and the Coach reasons have settled, and not at all if you've already asked something.
  - **More time for the first step:** it reads the whole prompt, maybe on a cold model, so it gets 40 s.
  - **No repeated calls:** the same tool with the same arguments twice reuses the result and asks for the answer.
  - **A flat step format:** the tool's arguments are plain fields; there's no JSON inside a string.
  - **The prompt:** few-shot examples, including a good goal answer, and shorter tool results.
  - **Retries:** each step gets two tries and then a simpler prompt.
  - **The reason is shown:** when the cloud answers instead, the reason appears under the answer ("Gemini Nano couldn't finish this one, so the cloud answered.").
- **Step log:** `[agent] step 1 …` shows the tool called, the route and why it fell back. It's on with `npm run dev`; on the hosted dashboard, run `localStorage.setItem('tradeoff:agent-log', '1')` in the console and reload.
- **Daily check-in:** opening the dashboard posts one short note, once a day, when there's enough history: a win, a pattern, and one suggested action card. If the agent proposes nothing, the Coach's top suggestion is used.
- **Weekly reminder:** `propose_checkin` (applied from its card) saves `users/{uid}.checkin`.
  - **The notification:** the extension sets a weekly `chrome.alarms` alarm for it, and a Chrome notification opens the dashboard's agent (`#ask`).
  - **Off unless applied:** it can be switched off or removed in Your rules.
  - **Scheduling:** a one-shot alarm, worked out again in local time each time it fires, so a daylight saving change never moves it. The extension asks for the setting again at browser start and after an install or update, because alarms may not survive either.
- **Suggested actions:** while the chat is empty, the Coach's suggestion cards appear as the agent's "Suggested actions".
- **Your rules:** now its own section on the dashboard. It includes the weekly check-in.
- **Firestore rules:** `users/{uid}` accepts only the fields the code writes (`tone`, `rules`, `monthlySavings`, `agentCloudStores`, `checkin`, and `updatedAt` as the write's server time), and checks `monthlySavings` (a number above 0), `agentCloudStores` (true or false) and `checkin` (`{ day, time, enabled }`). A goal's `createdAt` and `updatedAt` must be server timestamps: both the write's time when it's created; on an update, `createdAt` stays the same.

**TradeOff Coach, your rules and the devil's advocate line (I4b)**

- **Coach suggestions:** on the dashboard below Wrapped, up to 3 rule suggestions picked in code (`src/lib/coach.js`) from your last 30 days (at least 5 decisions). Each comes with a one-line reason drawn from the numbers, such as "You went ahead in 3 of your 4 late-night checkouts."
  - **Who writes the reason:** code writes the fact sentence. Gemini Nano on this device keeps that fact and adds how the rule could help. Without Nano, the Server Prompt Template `tradeoff-coach-v1-0-0` (Remote Config `coach_template_id`) does the same. It gets the fact sentence, the rule's name and what the rule does, with "a single store" instead of a store's name.
  - **The check:** the sentence must contain every number from the fact, use no other numbers, and say more than the fact alone. On the device, a store pause must name the store exactly. Otherwise the fact sentence is shown.
  - **Template text:** `docs/prompt-template-coach-v1-0-0.md`.
- **The rule types** (a fixed list, `src/lib/coachRules.js`; each adds 10 to 60 seconds):
  - **Late-night pause:** extra seconds between chosen hours (23 to 4 by default).
  - **Ad and social pause:** extra seconds when you arrived from an ad or social media.
  - **Store pause:** extra seconds on one of your top stores, optionally on weekdays only.
  - **Daily cap:** a gentle extra pause once today's confirmed purchases pass an amount.
- **Why the ad pause is suggested from high-pull checkouts:** decisions don't store where a visit came from, so it's suggested when high-pull checkouts (impulse level "high") often ended in Buy anyway, and its reason says so.
- **Apply or Not now:**
  - **Apply** saves the rule in `users/{uid}.rules`. The Firestore rules accept only these types, fields and bounds, at most 5 rules.
  - **Your rules** lists them with an on/off switch and Remove.
  - **Not now** hides a suggestion on this device for 14 days.
- **Enforced at checkout** by the extension's Boss Mechanics:
  - **Where rules come from:** the offscreen document keeps your rules current with a watcher on `users/{uid}`, so a checkout never waits for them. Today's confirmed total is read only when a daily cap is on.
  - **Rules only add friction, at every impulse level:** each matching rule's seconds go on top of the score's cooldown (Low 0 + 20 = 20 s, Medium 10 + 20 = 30 s, High 30 + 20 = 50 s). The total is capped at 60 s (Remote Config `boss_max_cooldown_seconds`; invalid values fall back to 60), but the cap never cuts the score's own cooldown.
  - **The countdown ring and "This unlocks in Xs"** show whenever Buy anyway is waiting, whatever the level. The end time is kept across refreshes. Reopening a checkout whose wait already ran out shows the rule as "20 s waited".
  - **The 4-second unlock is for the score only:** if the score answers late, Buy anyway unlocks, but rules in that late answer still apply their seconds.
  - **Wait 24 hours is never locked.** If the score doesn't arrive within 4 seconds, Buy anyway still unlocks.
  - **The overlay names the rule:** "Your late-night pause: +30 s".
  - **Rules are re-checked on every checkout request.** A stored cooldown (kept so that a refresh doesn't reset it) is reused only while the same rules match. When a rule was applied, switched or started to match since then, the checkout is scored again.
- **The overlay's order:** the price and goal choice, then the goal facts (goal delayed, share of what's left, still needed), then the reality check, then the impulse score, urgency messaging and the devil's advocate line. At 125% zoom on a 13" laptop, the price, the goal facts and the reality check's route badge are on screen without scrolling.
- **The overlay's footer:** Wait 24 hours, Buy anyway, the countdown and the rule line sit in a footer that never scrolls away; the rest of the overlay scrolls inside it when the window is short or zoomed in. The impulse score's reasons ("Why: 4 signals") and the reality check's details (time taken, why the cloud answered) are folded by default. Measured signed in at its tallest (a high score with 4 signals, a rule, a cloud reality check, the devil's advocate line and 3 urgency notes): the buttons stay on screen on a 13" MacBook Air (1470×956) and a 13" MacBook (1440×900), at 100% and at 125% zoom.
- **Devil's advocate line:** signed in, the overlay shows a highlighted callout above the buttons, "From your recent checkouts". Its space is reserved from the start, so nothing moves when the line arrives; with no pattern it says so. The line is built in code from your recent decisions: "You tagged your last 2 purchases as FOMO" or "This is your 3rd checkout at allbirds.com this week".
  - **Rephrasing:** Gemini Nano may rephrase it on this device. The rephrasing is used only if it keeps every number, name and tag. There is no cloud route for this line.
  - **Store name:** it comes from the tab, never from the overlay.
- **Wrapped fixes:**
  - Old `bought` records (before R2) count as Bought, but only `confirmed: true` decisions count as "order confirmed". The cloud template's `boughtCount` is confirmed orders only.
  - The Wrapped and Coach prompts add: "Don't describe a count of 1 or 2 as frequent or often."

**Product pages (I2): the goal-damage bar and urgency messaging**

Everything here is computed on this device. Nothing is written to Firestore, and nothing about the page or its price is sent to the cloud.

- **Goal-damage bar:** hovering or focusing **Add to cart** or **Buy now** on a product page (or the checkout button on a cart page) shows a small bar beside the button. It shows your selected goal's progress, the slice this price would take, and a label such as `Stocks · −16% · +7 days`.
  - **Numbers:** the same `computeFacts` as the overlay; no AI.
  - **Goal:** the one you picked in the overlay, else your newest. The content script asks for it with a message that has no fields, so the price never leaves the page.
  - **Firestore reads:** the offscreen document reuses goals it loaded in the last 5 minutes, so hovering doesn't read Firestore again and again.
  - **Product grids:** on collection, search and recommendation grids (any page), a card's **Quick add**, **Add**, **Add+** or size button ("Add size 9 to cart") shows the bar too, with that card's price only.
    - It uses the current (sale) price, never the struck-through original ("$52.50 $75" with $75 crossed out → $52.50), and skips amounts such as "Save $22.50".
    - With no readable price on the card, Shopify stores use the product JSON from the card's product link (same store only, cached per product).
    - Nothing is held at add to cart; TradeOff only steps in at checkout.
  - **Signed out:** a demo goal (Emergency fund, $1,200 of $3,000), with "Demo goal · sign in to see yours".
  - **Behaviour:**
    - It never covers or moves the button, and clicks pass through it.
    - It has nothing focusable and never takes focus.
    - It disappears on mouse-out, blur, Escape, a press or a scroll.
    - Keyboard focus reads it out through a polite live region; hover doesn't.
    - With reduced motion on, it appears without a fade.
  - **Prices:**
    - The demo store and Amazon: their price elements (the Amazon selectors are not yet confirmed on a live page).
    - Enabled Shopify stores: the product JSON (`GET /products/<handle>.js`, read-only) for the selected variant, then the `og:price` tag, then the theme's price element. US dollars only.
- **Urgency messaging:** product, cart and checkout pages are checked for countdown timers, "deal ends in" and sale-ending banners, low-stock claims ("Only 2 left"), other shoppers' activity ("14 people have this in their cart") and add-ons or subscriptions that were ticked before you touched them.
  - **Checks:** the deterministic pattern checks run first (`extension/src/urgency.js`). Only the matching snippets (at most 8, 160 characters each) then go to Gemini Nano in the offscreen document, on this device and never in the cloud, to confirm each one and describe it in a short neutral phrase.
  - **When Nano isn't ready:** the pattern results are shown as they are.
  - **Nano can't change the guidance:** it can drop a text finding it says isn't urgency messaging, but never a ticked box. Its phrase replaces only the short title; the guidance under each item ("This timer is a sales nudge, not necessarily a real deadline.") always comes from code, and phrases that accuse the store are thrown away.
- **Where it shows:**
  - **The pill:** "Urgency messaging detected · 2", beside the price (or in the bottom-left corner when there is no price element). It opens a short list: what each message is, the text found and neutral guidance.
  - **The overlay:** shows the count with one line of context.
- **On Shopify's checkout page,** only text outside the payment form is checked, no checkbox is looked at there, and nothing with an `@` is used.
- **Display:** the bar and the pill live in closed shadow roots on the store page, with text set by `textContent`, like the "Held back" toast.

**Safety rules (also covered by tests)**
- TradeOff never clicks, submits or posts anything for the shopper. The only requests it makes to a store are `GET /cart.js` and, on Shopify product pages and grid cards without a readable price, `GET /products/<handle>.js`. Its only navigation is back to the cart after **Save** on Shopify's checkout page.
- A checkout click is held only after the overlay has really opened. With no total, on any error, on a payment page or when the site is paused, the click goes through untouched.
- On Shopify's checkout page, no click, key or form event is intercepted or read: every listener returns there before looking at the event. Only the order summary's text is read, never the payment form.
- The longest a checkout is held is the Boss Mechanics cooldown: 30 s from the score alone, and at most 60 s with Coach rules (`boss_max_cooldown_seconds`). Wait 24 hours is always available at once. If the overlay doesn't load within 8 seconds, it's removed and checkout continues.
- The overlay page can be framed on any https site, which it needs in order to open on enabled stores. It's served only from a per-session address (`use_dynamic_url`), so a page can't load it or probe for TradeOff by the extension's fixed ID. The background serves goals, runs and decisions only to an overlay whose tab is on a built-in store or a site you enabled.
- **What's saved, what stays:** the overlay (signed in) and the dashboard's Recent decisions say it plainly: your choice is saved to your account with the item, store, amount and goal, plus the optional tag and the impulse level (low, medium or high). The impulse score and the browsing signals behind it never leave the device. When the cloud writes the reality check, **Show** lists every value it got, the goal's name included.

**What to check on a real Shopify store**
1. The total in the overlay matches the cart, also right after you change a quantity in the drawer.
2. Check out in the drawer and on `/cart` both open the overlay. Update, remove and quantity buttons don't.
3. Express buttons (Shop Pay, PayPal, Google Pay) aren't held at the cart. Those that lead to Shopify's checkout page get the last-chance overlay there; Apple Pay and Google Pay sheets that finish payment without that page aren't covered.
4. On the checkout page, the last-chance overlay shows the order summary's total once; reloading doesn't show it again. Don't fill in the payment form.
5. The console shows no errors from TradeOff.

**Firestore rules** live in `firestore.rules`. Deploy them with `npx firebase-tools deploy --only firestore:rules`.

**Deploying to Firebase Hosting**

Firebase Hosting serves the dashboard (a single-page app), the demo store (`public/demo-store/`) and the extension's sign-in page (`hosting/`):

```sh
npm run build:hosting    # dashboard + demo store, then the sign-in page, into hosting-dist/
npm run deploy:hosting   # build and deploy (needs `npx firebase-tools login`)
```

- `vite.guard.js` checks every output file after the build. A hosted build fails if it contains the App Check debug token, or if the dashboard is missing `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY`. The extension build fails if it contains that key. The debug token belongs only in the extension's offscreen chunk.
- `firebase.json` sends unknown paths to the dashboard (`index.html`); real files such as `/extension-sign-in.html` and `/demo-store/*.html` are served as they are. Hashed assets are cached for a year; HTML is revalidated on every load.
- Google sign-in works on the hosted dashboard because `opportunity-cost-fe9d6.web.app` is an authorized domain in Firebase Auth (Settings → Authorized domains). It's there by default.

