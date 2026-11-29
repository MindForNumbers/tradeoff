// The theme before first paint (no flash), for the popup and the overlay: the same rules as
// src/lib/theme.js. Extension pages can't run inline scripts (MV3's CSP), and chrome.storage is
// async, so this reads what's already at hand: the overlay's ?theme= (from the content script's
// copy of chrome.storage.local), or the popup's localStorage copy. The page's own script then
// keeps it current. The overlay doesn't set color-scheme (see overlay.css).
(function () {
  var themes = ['system', 'light', 'dark'];
  var overlay = /\/overlay\.html$/.test(location.pathname);
  var pref = 'system';
  try {
    pref = overlay ? new URLSearchParams(location.search).get('theme') : localStorage.getItem('tradeoff:theme');
  } catch {
    // storage blocked: System
  }
  if (themes.indexOf(pref) < 0) pref = 'system';
  var mm = window.matchMedia;
  var dark = pref === 'dark' || (pref !== 'light' && !(mm && mm('(prefers-color-scheme: light)').matches && !mm('(prefers-color-scheme: dark)').matches));
  var root = document.documentElement;
  root.dataset.theme = dark ? 'dark' : 'light';
  if (!overlay) root.style.colorScheme = dark ? 'dark' : 'light';
})();
