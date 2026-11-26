import { MAX_URGENCY_CANDIDATES, cleanSnippet } from '../../src/lib/urgencyReview.js';
import { rendered } from './productPage.js';

/*
 * Urgency messaging on product, cart and checkout pages: deterministic pattern checks over the
 * page's visible text (textContent of text nodes, which never includes what is typed into a
 * field), plus checkboxes that were already checked when the page showed them.
 *
 * Only short snippets that match a pattern leave this module (to the pill, and to Gemini Nano
 * on this device for a neutral description). Nothing is stored or sent to the cloud.
 *
 * On the checkout (payment) page the payment form is never read: text inside a form, fieldset
 * or address block is skipped, and no checkbox there is looked at.
 */

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'SELECT', 'OPTION', 'INPUT', 'BUTTON', 'SVG', 'IFRAME', 'HEAD']);
const MAX_TEXT_NODES = 20000;
// Cheap first look at each text node; only these get a snippet built and the full patterns.
const TRIGGER_RE = /\d|stock|hurry|end|expir|limited|today|sale|deal|offer|last|cart|bag|basket|people|shopper|customer|selling|gone|sold|remaining|left|reserved|timer/i;
const SHORT_TEXT = 24; // a bare "14:59" or "3 left": climb to the parent for its context

// "14:59", "1:02:33", "3 hrs 12 mins", "02h 15m 09s"; not a time of day ("10:30 AM").
const CLOCK_RE =
  /\b\d{1,2}\s*:\s*\d{2}(?:\s*:\s*\d{2})?\b(?!\s*(?:am|pm|a\.m|p\.m)\b)|\b\d{1,2}\s*(?:h|hrs?|hours?)\s*:?\s*\d{1,2}\s*(?:m|mins?|minutes?)\b|\b\d{1,2}\s*(?:m|mins?)\s*\d{1,2}\s*(?:s|secs?)\b/i;
const TIMER_CONTEXT_RE = /\b(?:ends?|ending|expires?|expiring|left|remaining|reserved|hurry|countdown|timer|within|only)\b/i;

const PATTERNS = [
  [
    'low-stock',
    /\b(?:only|just)\s+\d{1,3}\s+(?:left|remaining|available)\b|\b(?:only|just)\s+\d{1,3}\s+(?:\w+\s+){0,2}(?:left|remaining)\b|\b(?:only|just)\s+\d{1,3}\s+(?:left\s+)?in\s+stock\b|\blow\s+(?:in\s+)?stock\b|\b(?:almost|nearly)\s+(?:gone|sold\s+out)\b|\bselling\s+(?:out\s+)?fast\b/i,
  ],
  [
    'social-proof',
    /\b\d[\d,]{0,6}\+?\s+(?:other\s+)?(?:people|others|shoppers|customers|buyers|visitors|users)\b[^.!?]{0,40}?\b(?:carts?|bags?|baskets?|viewing|looking|watching|bought|purchased|added)\b|\bin\s+\d[\d,]{0,6}\+?\s+(?:other\s+)?(?:people'?s\s+|shoppers'?\s+)?(?:carts|bags|baskets)\b|\b\d[\d,]{0,6}\+?\s+(?:bought|sold|purchased)\s+in\s+(?:the\s+)?(?:past|last)\b/i,
  ],
  [
    'deal-ending',
    /\b(?:deal|sale|offer|discount|price|promo(?:tion)?|savings?|coupon)\s+(?:ends|expires|ending|expiring)\b|\b(?:ends|expires)\s+(?:in|soon|tonight|today|at\s+midnight)\b|\blimited[-\s]time\b|\btoday\s+only\b|\bflash\s+sale\b|\blightning\s+deal\b|\blast\s+chance\b|\bhurry\b/i,
  ],
];

// Labels of boxes that add something to the order or sign the shopper up.
const ADD_ON_RE =
  /subscri|auto-?ship|auto-?renew|auto-?replenish|auto-?deliver|recurring|deliver(?:y|ed)?\s+every|every\s+\d+\s+(?:days?|weeks?|months?)|protect|warranty|insurance|coverage|guarantee|add-?on|\badd\b[^.]{0,40}\$|donat|round\s+up|membership|free\s+trial|gift\s+wrap|priority/i;

/** The kind of urgency message in `text`, or null. Checks a timer first, then the patterns. */
export function classifyUrgencyText(text) {
  const t = String(text ?? '').replace(/\u00a0/g, ' ');
  if (CLOCK_RE.test(t) && TIMER_CONTEXT_RE.test(t)) return 'countdown';
  for (const [kind, re] of PATTERNS) if (re.test(t)) return kind;
  return null;
}

const textOf = (el) => cleanSnippet(el?.textContent ?? '');

function skipped(el, paymentPage) {
  for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
    if (SKIP_TAGS.has(e.tagName.toUpperCase())) return true;
    if (e.isContentEditable || e.getAttribute('contenteditable') === 'true') return true;
    if (e.id?.startsWith('tradeoff-')) return true; // TradeOff's own toast, bar, pill
    if (paymentPage && (e.tagName === 'FORM' || e.tagName === 'FIELDSET' || e.tagName === 'ADDRESS' || e.getAttribute('role') === 'form')) return true;
  }
  return false;
}

/** The element whose text is the snippet: the text's parent, or its parent if that's a bare "14:59". */
function snippetElement(textNode) {
  let el = textNode.parentElement;
  for (let i = 0; el && i < 3; i += 1) {
    const text = textOf(el);
    const needsContext = text.length < SHORT_TEXT || (CLOCK_RE.test(text) && !TIMER_CONTEXT_RE.test(text));
    if (!needsContext) break;
    const parent = el.parentElement;
    if (!parent || parent === el.ownerDocument.body || textOf(parent).length > 140) break;
    el = parent;
  }
  return el;
}

function checkboxLabel(box) {
  const labelled = box.labels?.[0] ?? box.closest?.('label');
  const byId = (box.getAttribute('aria-labelledby') ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => textOf(box.ownerDocument.getElementById(id)))
    .join(' ');
  return textOf(labelled) || byId || cleanSnippet(box.getAttribute('aria-label') ?? '') || textOf(box.parentElement);
}

/**
 * Checkboxes for an add-on or subscription that were checked before the shopper touched them:
 * checked in the page's markup (defaultChecked), or checked when first seen and not changed
 * by the shopper since (`touched`). Custom checkboxes: role="checkbox" aria-checked="true".
 */
function preCheckedBoxes(doc, { isVisible, touched, firstSeen }) {
  const found = [];
  for (const box of doc.querySelectorAll('input[type="checkbox"], [role="checkbox"]')) {
    if (found.length >= MAX_URGENCY_CANDIDATES) break;
    const native = box.tagName === 'INPUT';
    const checked = native ? box.checked : box.getAttribute('aria-checked') === 'true';
    if (firstSeen && !firstSeen.has(box)) firstSeen.set(box, checked);
    if (!checked || touched?.has(box)) continue;
    const preChecked = (native && box.defaultChecked) || firstSeen?.get(box) === true || !firstSeen;
    if (!preChecked) continue;
    const label = checkboxLabel(box);
    if (!label || !ADD_ON_RE.test(label)) continue;
    // A visually hidden native box styled by its label: the label counts.
    const shown = isVisible(box) || (box.labels?.[0] && isVisible(box.labels[0]));
    if (!shown) continue;
    found.push({ kind: 'pre-checked', text: label, element: box.labels?.[0] ?? box });
  }
  return found;
}

/**
 * Urgency candidates on the page: [{ kind, text, element, key }], at most
 * MAX_URGENCY_CANDIDATES, in page order (pre-checked boxes last).
 *   pageType   'payment' skips the payment form and all checkboxes
 *   touched    a WeakSet of checkboxes the shopper changed
 *   firstSeen  a WeakMap of checkbox -> checked when first seen (pass the same one each scan)
 * `key` ignores digits, so a ticking timer stays one finding.
 */
export function findUrgency(doc, { pageType = 'product', isVisible = rendered, touched, firstSeen } = {}) {
  const paymentPage = pageType === 'payment';
  const body = doc.body;
  if (!body) return [];
  const found = [];
  const elements = [];
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  let seen = 0;
  for (let node = walker.nextNode(); node && seen < MAX_TEXT_NODES; node = walker.nextNode()) {
    seen += 1;
    if (!TRIGGER_RE.test(node.data)) continue;
    const parent = node.parentElement;
    if (!parent || skipped(parent, paymentPage)) continue;
    const el = snippetElement(node);
    if (!el || elements.some((e) => e === el || e.contains(el) || el.contains(e))) continue;
    const text = textOf(el);
    if (!text || text.length > 140) continue;
    if (paymentPage && text.includes('@')) continue; // never anything that looks like contact details
    const kind = classifyUrgencyText(text);
    if (!kind || !isVisible(el)) continue;
    elements.push(el);
    found.push({ kind, text, element: el });
    if (found.length >= MAX_URGENCY_CANDIDATES) break;
  }
  if (!paymentPage && found.length < MAX_URGENCY_CANDIDATES) {
    found.push(...preCheckedBoxes(doc, { isVisible, touched, firstSeen }).slice(0, MAX_URGENCY_CANDIDATES - found.length));
  }
  return found.map((c) => ({ ...c, key: `${c.kind}|${c.text.replace(/\d+/g, '#').toLowerCase()}` }));
}
