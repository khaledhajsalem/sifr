// Display settings: how large note text is drawn and which Arabic typeface is used.
// Kept on this device, like the theme. Nothing here changes what a note contains.

import { h } from './util.js';
import { openPopover } from './ui.js';
import { ZOOM_STEPS, ARABIC_FONTS, currentZoom, setZoom, stepZoom, currentArabicFont, setArabicFont } from './theme.js';

export function openDisplaySettings(anchor) {
  const value = h('output', { class: 'zoom-value', 'aria-live': 'polite' });
  const step = (direction, label, glyphClass) => h('button', {
    class: 'btn btn-sm zoom-step', type: 'button', 'aria-label': label, 'data-tip': label,
    onclick: () => { stepZoom(direction); paint(); },
  }, h('span', { class: `zoom-glyph ${glyphClass}` }, 'A'));
  const smaller = step(-1, 'Smaller text', 'is-small');
  const larger = step(1, 'Larger text', 'is-large');
  const reset = h('button', { class: 'link-btn', type: 'button', onclick: () => { setZoom(100); paint(); } }, 'Reset');

  const fonts = ARABIC_FONTS.map((font) => {
    const el = h('button', {
      class: 'font-choice', type: 'button', role: 'radio', 'data-font': font.id,
      onclick: () => { setArabicFont(font.id); paint(); },
    },
      h('span', { class: 'font-choice-sample', lang: 'ar', dir: 'rtl', style: { fontFamily: font.family } }, 'أبجد هوّز'),
      h('span', { class: 'font-choice-name' }, font.name));
    return { id: font.id, el };
  });

  function paint() {
    const zoom = currentZoom();
    value.textContent = `${zoom}%`;
    smaller.disabled = zoom === ZOOM_STEPS[0];
    larger.disabled = zoom === ZOOM_STEPS.at(-1);
    reset.hidden = zoom === 100;
    for (const { id, el } of fonts) {
      const chosen = id === currentArabicFont();
      el.classList.toggle('is-chosen', chosen);
      el.setAttribute('aria-checked', String(chosen));
    }
  }
  paint();

  return openPopover(anchor, h('div', { class: 'display-settings' },
    h('div', { class: 'display-head' }, h('span', { class: 'display-label' }, 'Text size'), reset),
    h('div', { class: 'zoom-row' }, smaller, value, larger),
    h('div', { class: 'display-head' }, h('span', { class: 'display-label' }, 'Arabic typeface')),
    h('div', { class: 'font-choices', role: 'radiogroup', 'aria-label': 'Arabic typeface' }, fonts.map((f) => f.el)),
    h('p', { class: 'display-note' }, 'Applies to every note on this device. Exported notes keep their own size.'),
  ), { placement: 'bottom-end', className: 'popover-pad' });
}
