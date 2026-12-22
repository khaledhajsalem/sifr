// Small shared helpers: bytes, ids, time, DOM.

const te = new TextEncoder();
const td = new TextDecoder();

export const utf8 = (s) => te.encode(s);
export const fromUtf8 = (b) => td.decode(b);

export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

export function toHex(bytes) {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

export function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromB64(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 128-bit random identifier. Ids carry no information about the item. */
export const newId = () => toHex(randomBytes(16));

export function debounce(fn, ms) {
  let timer = null;
  let pending = null;
  const run = () => { timer = null; const args = pending; pending = null; return fn(...args); };
  const wrapped = (...args) => { pending = args; clearTimeout(timer); timer = setTimeout(run, ms); };
  wrapped.flush = () => { if (timer) { clearTimeout(timer); return run(); } };
  wrapped.cancel = () => { clearTimeout(timer); timer = null; pending = null; };
  wrapped.pending = () => timer !== null;
  return wrapped;
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

const DAY = 86400000;
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

export function relTime(ts, now = Date.now()) {
  const diff = now - ts;
  if (diff < 60000) return 'Just now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  const days = Math.round((startOfDay(now) - startOfDay(ts)) / DAY);
  if (days === 0) return `${Math.floor(diff / 3600000)}h ago`;
  if (days === 1) return 'Yesterday';
  const d = new Date(ts);
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: 'long' });
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(undefined, sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

export const fullDate = (ts) =>
  new Date(ts).toLocaleString(undefined, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Plain text of a ProseMirror JSON document, one line per text block. */
export function docText(doc) {
  const out = [];
  (function walk(node) {
    if (node.text) out.push(node.text);
    if (node.type === 'fileAttachment' && node.attrs?.name) out.push(node.attrs.name, '\n');
    if (node.type === 'hardBreak') out.push('\n');
    if (node.content) {
      node.content.forEach(walk);
      if (node.content.some((c) => c.text !== undefined)) out.push('\n');
    }
  })(doc);
  return out.join('');
}

const FIRST_LETTER = /\p{L}/u;
const RTL_LETTER = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;

/**
 * 'rtl' or 'ltr', decided by the first letter in the text (the rule browsers use
 * for dir="auto"), or null when the text has no letters to go by.
 */
export function textDirection(text) {
  const first = FIRST_LETTER.exec(text);
  return first ? (RTL_LETTER.test(first[0]) ? 'rtl' : 'ltr') : null;
}

export const wordCount = (text) => (text.match(/\S+/g) || []).length;

/**
 * Tiny hyperscript helper. Text children are always inserted as text nodes;
 * the `html` prop is reserved for static, trusted markup (icons).
 */
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'style' && typeof v === 'object') {
        for (const [prop, val] of Object.entries(v)) prop.startsWith('--') ? el.style.setProperty(prop, val) : (el.style[prop] = val);
      }
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k.includes('-') || k === 'role' || k === 'for' || !(k in el)) el.setAttribute(k, v === true ? '' : v);
      else el[k] = v;
    }
  }
  append(el, kids);
  return el;
}

function append(el, kids) {
  for (const kid of kids) {
    if (kid == null || kid === false) continue;
    if (Array.isArray(kid)) append(el, kid);
    else el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
