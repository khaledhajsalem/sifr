// Overlays: popovers, menus, dialogs, toasts.

import { h, clamp } from './util.js';
import { icon } from './icons.js';

const layer = () => document.getElementById('overlays');

// ── Popover ──────────────────────────────────────────────────────────────────

let current = null;
let lastClosed = { anchor: null, at: 0 };

export function closePopover() { current?.close(); }

function place(el, anchor, placement) {
  const r = anchor instanceof Element
    ? anchor.getBoundingClientRect()
    : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y, width: 0, height: 0 };
  const { offsetWidth: w, offsetHeight: ht } = el;
  const gap = 6, edge = 8;
  let left = placement.endsWith('end') ? r.right - w : placement.endsWith('center') ? r.left + r.width / 2 - w / 2 : r.left;
  let top = r.bottom + gap;
  if (placement.startsWith('top') || top + ht > innerHeight - edge) {
    const above = r.top - gap - ht;
    if (above >= edge || placement.startsWith('top')) top = above;
  }
  if (placement.startsWith('right')) { left = r.right + gap; top = r.top; }
  el.style.left = `${clamp(left, edge, Math.max(edge, innerWidth - w - edge))}px`;
  el.style.top = `${clamp(top, edge, Math.max(edge, innerHeight - ht - edge))}px`;
}

/**
 * Show floating content next to an element (or at a point).
 * Clicking the same anchor again while it is open closes it.
 */
export function openPopover(anchor, content, { placement = 'bottom-start', className = '', onClose } = {}) {
  if (anchor instanceof Element && lastClosed.anchor === anchor && performance.now() - lastClosed.at < 350) {
    lastClosed.anchor = null;
    return null;
  }
  closePopover();
  const el = h('div', { class: `popover ${className}` }, content);
  layer().append(el);
  place(el, anchor, placement);

  const api = {
    el,
    close() {
      if (current !== api) return;
      current = null;
      el.remove();
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', api.close);
      window.removeEventListener('blur', api.close);
      onClose?.();
    },
  };
  const onDown = (e) => {
    if (el.contains(e.target)) return;
    if (anchor instanceof Element && anchor.contains(e.target)) lastClosed = { anchor, at: performance.now() };
    api.close();
  };
  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    e.preventDefault();
    api.close();
  };
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', api.close);
  window.addEventListener('blur', api.close);
  current = api;
  return api;
}

// ── Menu ─────────────────────────────────────────────────────────────────────

/**
 * items: { label, icon?, hint?, danger?, checked?, disabled?, onSelect }
 *      | { sep: true } | { heading: string } | { custom: Node }
 */
export function openMenu(anchor, items, opts = {}) {
  const list = h('div', { class: 'menu', role: 'menu' });
  const pop = () => popover;
  for (const item of items) {
    if (!item) continue;
    if (item.sep) { list.append(h('div', { class: 'menu-sep' })); continue; }
    if (item.heading) { list.append(h('div', { class: 'menu-heading' }, item.heading)); continue; }
    if (item.custom) { list.append(item.custom); continue; }
    list.append(h('button', {
      class: `menu-item${item.danger ? ' is-danger' : ''}${item.checked ? ' is-checked' : ''}`,
      role: 'menuitem', type: 'button', disabled: item.disabled,
      onclick: () => { pop()?.close(); item.onSelect?.(); },
    },
      h('span', { class: 'menu-icon', html: item.icon ? icon(item.icon, 15) : '' }),
      h('span', { class: `menu-label ${item.labelClass ?? ''}` }, item.label),
      item.hint && h('span', { class: 'menu-hint' }, item.hint),
      item.checked && h('span', { class: 'menu-check', html: icon('check', 14) }),
    ));
  }
  const popover = openPopover(anchor, list, opts);
  if (!popover) return null;
  list.addEventListener('keydown', (e) => {
    const buttons = [...list.querySelectorAll('.menu-item:not(:disabled)')];
    const i = buttons.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); buttons[(i + 1) % buttons.length]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); buttons[(i - 1 + buttons.length) % buttons.length]?.focus(); }
  });
  list.querySelector('.menu-item:not(:disabled)')?.focus({ preventScroll: true });
  return popover;
}

// ── Dialogs ──────────────────────────────────────────────────────────────────

/** Modal shell. Resolves with whatever is passed to `close`. */
export function modal(build, { className = '', dismissable = true } = {}) {
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const close = (value) => {
      document.removeEventListener('keydown', onKey, true);
      scrim.classList.add('is-leaving');
      setTimeout(() => scrim.remove(), 140);
      previous?.focus?.({ preventScroll: true });
      resolve(value);
    };
    const card = h('div', { class: `dialog ${className}`, role: 'dialog', 'aria-modal': 'true' });
    const scrim = h('div', { class: 'scrim', onpointerdown: (e) => { if (dismissable && e.target === scrim) close(undefined); } }, card);
    const onKey = (e) => {
      if (e.key === 'Escape' && dismissable && !current) { e.stopPropagation(); close(undefined); }
      if (e.key === 'Tab') {
        const focusable = [...card.querySelectorAll('button, input, select, textarea, [tabindex="0"]')].filter((n) => !n.disabled);
        if (!focusable.length) return;
        const first = focusable[0], last = focusable.at(-1);
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    card.append(...[].concat(build(close)));
    layer().append(scrim);
    document.addEventListener('keydown', onKey, true);
    (card.querySelector('[autofocus]') ?? card.querySelector('input, button'))?.focus();
  });
}

export function promptDialog({ title, label, value = '', placeholder = '', confirm = 'Save' }) {
  return modal((close) => {
    const input = h('input', { class: 'input', type: 'text', value, placeholder, autofocus: true, maxLength: 120, 'aria-label': label ?? title });
    const submit = () => { const v = input.value.trim(); if (v) close(v); else input.focus(); };
    setTimeout(() => input.select());
    return [
      h('h2', { class: 'dialog-title' }, title),
      label && h('p', { class: 'dialog-text' }, label),
      h('form', { onsubmit: (e) => { e.preventDefault(); submit(); } },
        input,
        h('div', { class: 'dialog-actions' },
          h('button', { class: 'btn', type: 'button', onclick: () => close(null) }, 'Cancel'),
          h('button', { class: 'btn btn-primary', type: 'submit' }, confirm),
        ),
      ),
    ];
  }).then((v) => v ?? null);
}

export function confirmDialog({ title, body, confirm = 'Confirm', danger = false }) {
  return modal((close) => [
    h('h2', { class: 'dialog-title' }, title),
    h('p', { class: 'dialog-text' }, body),
    h('div', { class: 'dialog-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => close(false) }, 'Cancel'),
      h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, type: 'button', autofocus: true, onclick: () => close(true) }, confirm),
    ),
  ]).then(Boolean);
}

/** Choose one option from a list. options: { value, label, icon?, depth?, current? } */
export function pickDialog({ title, options, empty = 'Nothing to choose from.' }) {
  return modal((close) => [
    h('h2', { class: 'dialog-title' }, title),
    h('div', { class: 'pick-list' },
      options.length ? options.map((o) => h('button', {
        class: `pick-item${o.current ? ' is-current' : ''}`, type: 'button', disabled: o.disabled,
        style: { paddingLeft: `${10 + (o.depth ?? 0) * 18}px` },
        onclick: () => close(o.value),
      },
        h('span', { class: `pick-icon ${o.iconClass ?? ''}`, html: icon(o.icon ?? 'book', 15) }),
        h('span', { class: 'pick-label' }, o.label),
        o.current && h('span', { class: 'pick-note' }, 'Current'),
      )) : h('p', { class: 'dialog-text' }, empty),
    ),
    h('div', { class: 'dialog-actions' }, h('button', { class: 'btn', type: 'button', onclick: () => close(undefined) }, 'Cancel')),
  ], { className: 'dialog-pick' });
}

// ── Toasts ───────────────────────────────────────────────────────────────────

/** Show a short message. `duration: 0` keeps it until dismissed. Returns { dismiss }. */
export function toast(message, { kind = 'info', action, duration = 3600 } = {}) {
  let host = document.getElementById('toasts');
  if (!host) { host = h('div', { id: 'toasts', 'aria-live': 'polite' }); layer().append(host); }
  const dismiss = () => { el.classList.add('is-leaving'); setTimeout(() => el.remove(), 180); };
  const el = h('div', { class: `toast toast-${kind}` },
    h('span', { class: 'toast-icon', html: icon(kind === 'error' ? 'warn' : kind === 'ok' ? 'check' : 'info', 15) }),
    h('span', { class: 'toast-text' }, message),
    action && h('button', { class: 'toast-action', type: 'button', onclick: () => { action.run(); dismiss(); } }, action.label),
  );
  host.append(el);
  if (duration > 0) setTimeout(dismiss, duration);
  return { dismiss };
}

// ── Password inputs ──────────────────────────────────────────────────────────

/** A labelled password input with a show/hide toggle. */
export function passwordField({ label, autocomplete = 'off', autofocus = false, large = false }) {
  const input = h('input', { class: `input${large ? ' input-lg' : ''}`, type: 'password', autocomplete, autofocus, required: true, spellcheck: false, 'aria-label': label });
  const eye = h('button', {
    class: 'pw-eye', type: 'button', 'aria-label': 'Show password', html: icon('eye', 17),
    onclick: () => { input.type = input.type === 'password' ? 'text' : 'password'; eye.classList.toggle('is-on', input.type === 'text'); input.focus(); },
  });
  const el = h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), h('span', { class: `pw${large ? ' pw-lg' : ''}` }, input, eye));
  return { el, input };
}

/** A strength bar that follows a password input. `rate` returns { score: 0-4, label }. */
export function strengthMeter(input, rate) {
  const label = h('span', { class: 'meter-label' });
  const el = h('div', { class: 'meter', dataset: { score: '' } }, h('span', { class: 'meter-track' }, h('span', { class: 'meter-bar' })), label);
  input.addEventListener('input', () => {
    const { score, label: text } = rate(input.value);
    el.dataset.score = input.value ? String(score) : '';
    label.textContent = text;
  });
  return el;
}
