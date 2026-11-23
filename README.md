# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.

## Chrome extension (in progress)

The TradeOff Chrome extension lives in `extension/` and is built separately from the dashboard. On checkout pages it reads the cart total and shows a "Before you buy…" overlay that compares the purchase with one of your goals from the dashboard, and it pauses clicks on the place-order button until you choose "Save for 24 hours" or "Ignore & Buy".

**Build it**

```sh
npm run build:extension   # one-off build into extension-dist/
npm run watch:extension   # rebuild on every change
```

**Load it in Chrome**

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension-dist/` folder.
3. After a rebuild, click the reload icon on the TradeOff card, then refresh the page you're testing.

**Try it on the demo store**

Start the dev server with `npm run dev`, then open:

- http://localhost:5173/demo-store/product.html: a product page for a fictional store, Northwind Supply
- http://localhost:5173/demo-store/checkout.html: the checkout page ($249.99)
- http://localhost:5173/demo-store/checkout.html?total=1249.50: the checkout page with a different total
- http://localhost:5173/demo-store/sponsored.html: a made-up sponsored post. **Shop now** opens the product page with `utm_source=instagram&utm_medium=paid`, the tags a paid social ad adds. Click **Add to cart** within a minute and the overlay shows a high impulse score.

On the checkout page, the overlay opens and the page's DevTools console logs `[TradeOff] checkout detected { total, store, url }`. After "Ignore & Buy", "Place your order" goes through; until then, clicking it reopens the overlay. The extension also runs on Amazon product, cart and checkout pages, but its Amazon selectors haven't been tested yet.

**Where the engine runs, and its logs**

The Opportunity Cost Engine (Gemini Nano and the Firebase calls) runs in a hidden offscreen document that stays open for the whole browser session, so Nano stays loaded across pages. The extension asks it to warm Nano up on supported product, cart and checkout pages, before you reach the overlay.

To see the engine's logs (prefix `[TradeOff engine]`: Nano status at warm-up, which route answered, timings):

1. Open `chrome://extensions`.
2. On the TradeOff card, next to **Inspect views**, click **offscreen.html**. (The link appears once a supported page has been opened.)
3. In the DevTools window that opens, check the **Console** tab.

The store page's own console shows the content script (`[TradeOff]`), and the background service worker's logs are under **Inspect views: service worker**.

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
- **Fields:** decision (`saved` or `bought`), the amount, the goal, the store and item names, which reality check you saw (`on-device`, `cloud` or `fallback`), whether its facts were verified, and the days-delayed and percentage figures.
- **"Save for 24 hours"** also records `revisitAfter`, 24 hours later. It doesn't change the goal's saved amount, because no money actually moved.
- **Never saved:** impulse or browsing signals.

The buttons never wait for the save. The offscreen document retries once and logs a failure. When you're signed out, nothing is saved.

The dashboard's **Total Money Saved** is the live sum of your `saved` decisions, and **Recent decisions** lists the last 10.

**Impulse score and Boss Mechanics**

The overlay shows an impulse score from 0 to 100, its level (low, medium or high) and the reasons behind it, such as "Arrived from an ad" or "Checkout in 38 s". The score is calculated on this device. It goes into the on-device (Gemini Nano) prompt, but never into the cloud prompt or the saved decision.

- **Signals:** the content script notices how the store visit started (ad or social tags and click IDs, or a social or ad referrer), tab switches during the visit, and when you reach a product page and the checkout. The background keeps them per tab in `chrome.storage.session`, which store pages can't read and which clears when the tab closes or the browser quits. The time of day is read when the score is calculated. "Save for 24 hours" also remembers the checkout on this device (a one-way hash, not the cart's contents), so coming back to it can count.
- **Formula:** `src/lib/impulseScore.js` documents the weights. A calm daytime visit scores 10. An ad or social arrival, late night (11 pm to 4 am), a checkout less than a minute after the product page, and tab switches raise the score. Returning within 24 hours of saving the same checkout raises it, and returning after waiting 24 hours lowers it.
- **Boss Mechanics:** below 40, Ignore & Buy is available at once. From 40 to 69 it unlocks after 10 seconds; from 70, after 30 seconds, with a countdown ring and "Take a breath." Save for 24 hours is always available at once. The cooldown's end time is stored per tab and checkout, so refreshing or reopening doesn't reset it. The countdown is announced to screen readers every 10 seconds, and the ring doesn't animate when reduced motion is on.
- **Tuning:** Remote Config parameters `boss_medium_threshold` (40), `boss_high_threshold` (70), `boss_medium_cooldown_seconds` (10) and `boss_high_cooldown_seconds` (30). The defaults in brackets apply until you add them in the Firebase console, and invalid values fall back to them.
- **Signal breakdown (development only):** with the unpacked extension, the store page's console shows a collapsed group, `[TradeOff overlay] impulse score … signal breakdown`, with every line of the formula. The service worker's console logs the same. Store installs don't include it.

**Tests:** `npm test` runs the unit tests (Node's built-in test runner): the score formula, the visit signals and arrival detection.

**Firestore rules** live in `firestore.rules`. Deploy them with `npx firebase-tools deploy --only firestore:rules`.

**Deploying the sign-in page**

The sign-in page lives in `hosting/` and is the only thing deployed to Firebase Hosting (the dashboard isn't):

```sh
npm run build:hosting    # build into hosting-dist/
npm run deploy:hosting   # build and deploy (needs `npx firebase-tools login`)
```

