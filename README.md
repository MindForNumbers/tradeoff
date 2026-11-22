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

The TradeOff Chrome extension lives in `extension/` and is built separately from the dashboard. On checkout pages it reads the cart total and shows a "Before you buy…" overlay with the opportunity-cost facts for a hard-coded test goal, and it pauses clicks on the place-order button until you choose "Save for 24 hours" or "Ignore & Buy". It doesn't use Firebase yet.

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

On the checkout page, the overlay opens and the page's DevTools console logs `[TradeOff] checkout detected { total, store, url }`. After "Ignore & Buy", "Place your order" goes through; until then, clicking it reopens the overlay. The extension also runs on Amazon product, cart and checkout pages, but its Amazon selectors haven't been tested yet.

**Where the engine runs, and its logs**

The Opportunity Cost Engine (Gemini Nano and the Firebase calls) runs in a hidden offscreen document that stays open for the whole browser session, so Nano stays loaded across pages. The extension asks it to warm Nano up on supported product, cart and checkout pages, before you reach the overlay.

To see the engine's logs (prefix `[TradeOff engine]`: Nano status at warm-up, which route answered, timings):

1. Open `chrome://extensions`.
2. On the TradeOff card, next to **Inspect views**, click **offscreen.html**. (The link appears once a supported page has been opened.)
3. In the DevTools window that opens, check the **Console** tab.

The store page's own console shows the content script (`[TradeOff]`), and the background service worker's logs are under **Inspect views: service worker**.
