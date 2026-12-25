// Theme and other device-local preferences. Nothing here is sensitive.

import { syncWindowTheme } from './platform.js';

export const currentTheme = () => document.documentElement.dataset.theme;

export function toggleTheme() {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('sifr.theme', next); } catch { /* private mode */ }
  syncWindowTheme(next);
  window.dispatchEvent(new Event('themechange'));
  return next;
}

// ── How notes are displayed ──────────────────────────────────────────────────
// Applied before first paint by theme-boot.js; these keep it in step afterwards.

export const ZOOM_STEPS = [80, 90, 100, 110, 125, 140, 160, 180];
export const ARABIC_FONTS = [
  { id: 'noto', name: 'Noto', family: '"Noto Sans Arabic"' },
  { id: 'plex', name: 'IBM Plex', family: '"IBM Plex Sans Arabic"' },
];

/** Size of note text, as a percentage of the standard size. */
export function currentZoom() {
  const saved = Number(getPref('zoom', '100'));
  return ZOOM_STEPS.includes(saved) ? saved : 100;
}

export function setZoom(percent) {
  const zoom = ZOOM_STEPS.includes(percent) ? percent : 100;
  setPref('zoom', String(zoom));
  document.documentElement.style.setProperty('--doc-zoom', String(zoom / 100));
  window.dispatchEvent(new Event('displaychange'));
  return zoom;
}

/** One step larger (+1) or smaller (-1). Returns the new size. */
export function stepZoom(direction) {
  const at = ZOOM_STEPS.indexOf(currentZoom()) + direction;
  return setZoom(ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, at))]);
}

export const currentArabicFont = () => (getPref('arabicFont', 'noto') === 'plex' ? 'plex' : 'noto');

export function setArabicFont(id) {
  const font = id === 'plex' ? 'plex' : 'noto';
  setPref('arabicFont', font);
  if (font === 'plex') document.documentElement.dataset.arabicFont = 'plex';
  else delete document.documentElement.dataset.arabicFont;
  window.dispatchEvent(new Event('displaychange'));
  return font;
}

export function getPref(name, fallback) {
  try { return localStorage.getItem(`sifr.${name}`) ?? fallback; } catch { return fallback; }
}

export function setPref(name, value) {
  try { localStorage.setItem(`sifr.${name}`, value); } catch { /* private mode */ }
}
