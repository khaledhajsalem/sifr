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

export function getPref(name, fallback) {
  try { return localStorage.getItem(`sifr.${name}`) ?? fallback; } catch { return fallback; }
}

export function setPref(name, value) {
  try { localStorage.setItem(`sifr.${name}`, value); } catch { /* private mode */ }
}
