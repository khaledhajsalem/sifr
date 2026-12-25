// Hand-drawn 24px stroke icons. Static, trusted markup.

const P = {
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  folder: '<path d="M3 7.5a2 2 0 0 1 2-2h4.2l2 2.5H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  'folder-plus': '<path d="M3 7.5a2 2 0 0 1 2-2h4.2l2 2.5H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v5M9.5 13.5h5"/>',
  book: '<path d="M5 5a2 2 0 0 1 2-2h12v15H7a2 2 0 0 0-2 2z"/><path d="M5 20a2 2 0 0 0 2 2h12v-4"/><path d="M9.5 7.5h5.5"/>',
  'book-plus': '<path d="M5 5a2 2 0 0 1 2-2h12v15H7a2 2 0 0 0-2 2z"/><path d="M5 20a2 2 0 0 0 2 2h12v-4"/><path d="M12 7.5v5M9.5 10h5"/>',
  note: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  notes: '<rect x="4" y="3.5" width="16" height="17" rx="2.5"/><path d="M8 8.5h8M8 12.5h8M8 16.5h5"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  star: '<path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z"/>',
  pin: '<path d="M9 3.5h6l-.8 6.2 3.3 3.3v1.5h-11V13l3.3-3.3z"/><path d="M12 14.5V21"/>',
  trash: '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l.9 12a2 2 0 0 0 2 1.8h5.2a2 2 0 0 0 2-1.8l.9-12M10 11v6M14 11v6"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2.2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2.2"/><path d="M8 11V8a4 4 0 0 1 7.6-1.7"/>',
  shield: '<path d="M12 3 5 6v5.4c0 4.4 2.9 8.1 7 9.6 4.1-1.5 7-5.2 7-9.6V6z"/><path d="m9 12.2 2.2 2.2 3.8-4"/>',
  key: '<circle cx="8" cy="15.5" r="4"/><path d="m11 12.5 9-9M16.5 7l2.5 2.5M13.8 9.7l2 2"/>',
  sun: '<circle cx="12" cy="12" r="3.8"/><path d="M12 2.5v2M12 19.5v2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M2.5 12h2M19.5 12h2M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path d="M20 14.3A8 8 0 0 1 9.7 4 8 8 0 1 0 20 14.3z"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  'text-size': '<path d="m2.500 18.500 5-13 5 13M4.300 14h6.400"/><path d="m14 18.500 3.500-9 3.500 9M15.300 15.300h4.400"/>',
  more: '<circle cx="5.5" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.3" fill="currentColor" stroke="none"/>',
  link: '<path d="M10.5 13.5a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M13.5 10.5a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.1" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r="1.1" fill="currentColor" stroke="none"/><circle cx="4.5" cy="18" r="1.1" fill="currentColor" stroke="none"/>',
  'list-ordered': '<path d="M10 6h10M10 12h10M10 18h10M3.8 4.5h1.4v4M3.8 8.5h3M3.8 14.6c.2-1.5 3-1.6 3-.1 0 1.2-3 1.8-3 3.5h3.2"/>',
  'list-check': '<rect x="3" y="4" width="6" height="6" rx="1.5"/><path d="m3.5 17 2 2 3.5-4M13 7h8M13 17h8"/>',
  quote: '<path d="M5 5v14"/><path d="M10 8h10M10 12h10M10 16h6"/>',
  code: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5"/>',
  'code-block': '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m10 9-3 3 3 3M14 9l3 3-3 3"/>',
  rule: '<path d="M3 12h18"/><path d="M7 6.5h10M7 17.5h10" opacity=".4"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 9.5h18M3 14.8h18M9.5 4v16"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="m4 17.5 5-5 4 4 2.5-2.5 4.5 4.5"/>',
  clip: '<path d="m20 11.3-8.3 8.3a5 5 0 0 1-7.1-7.1l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.3 8.3a1.7 1.7 0 0 1-2.4-2.4l7.6-7.6"/>',
  undo: '<path d="M8 5 4 9l4 4"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  redo: '<path d="m16 5 4 4-4 4"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
  'align-left': '<path d="M4 6h16M4 12h10M4 18h13"/>',
  'align-center': '<path d="M4 6h16M7 12h10M5.5 18h13"/>',
  'align-right': '<path d="M4 6h16M10 12h10M7 18h13"/>',
  marker: '<path d="m14.5 4.5 5 5-8.8 8.8H6.5v-4.2z"/><path d="M4 21h16" />',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  download: '<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>',
  upload: '<path d="M12 16V5M7 9.5l5-5 5 5M5 20h14"/>',
  eye: '<path d="M2.5 12s3.5-6.5 9.500-6.5S21.500 12 21.500 12s-3.500 6.500-9.500 6.500S2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.8"/>',
  restore: '<path d="M4 12a8 8 0 1 0 2.6-5.900L4 8.500"/><path d="M4 4v4.500h4.500"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.500 6.500 4 4"/>',
  move: '<path d="M3 7.500a2 2 0 0 1 2-2h4.200l2 2.500H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 13.500h6M12.500 11l2.500 2.500-2.500 2.500"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2.500"/><path d="M9.500 4v16"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  'row-above': '<rect x="3" y="11" width="18" height="9" rx="2"/><path d="M12 3v5M9.500 5.500h5"/>',
  'row-below': '<rect x="3" y="4" width="18" height="9" rx="2"/><path d="M12 16v5M9.500 18.500h5"/>',
  'col-left': '<rect x="11" y="3" width="9" height="18" rx="2"/><path d="M3 12h5M5.500 9.500v5"/>',
  'col-right': '<rect x="4" y="3" width="9" height="18" rx="2"/><path d="M16 12h5M18.500 9.500v5"/>',
  merge: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 12h8M10 9.500 7.500 12l2.500 2.500M14 9.500l2.500 2.500-2.500 2.500"/>',
  header: '<rect x="3" y="4" width="18" height="16" rx="2.500"/><path d="M3 10h18"/><path d="M6.500 7h11" stroke-width="2.600"/>',
  superscript: '<path d="m4 19 8-11M4 8l8 11"/><path d="M15.500 5.800c.300-1.600 3.600-1.700 3.600.200 0 1.400-3.600 2-3.600 4h3.800"/>',
  subscript: '<path d="m4 16 8-11M4 5l8 11"/><path d="M15.500 14.800c.300-1.600 3.600-1.700 3.600.200 0 1.400-3.600 2-3.600 4h3.800"/>',
  eraser: '<path d="m7 20-3.500-3.500a2 2 0 0 1 0-2.800l9.200-9.200a2 2 0 0 1 2.800 0l4 4a2 2 0 0 1 0 2.800L11 20z"/><path d="M7 20h13M8.500 9.500l6 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.500M12 7.600v.100"/>',
  warn: '<path d="M12 4 2.800 19.500h18.400z"/><path d="M12 10v4.500M12 17v.100"/>',
};

/** SVG markup for an icon. */
export function icon(name, size = 16) {
  const body = P[name];
  if (!body) throw new Error(`Unknown icon: ${name}`);
  return `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

/**
 * The Sifr mark: a zero drawn with a broad pen, holding the rhombic dot that is both
 * the Arabic-Indic zero (٠) and the unit of measure in Arabic calligraphy.
 */
export function logo(size = 28) {
  return `<svg class="logo" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true">
    <path fill="currentColor" fill-rule="evenodd" d="M4 16a12 12 0 1 0 24 0a12 12 0 1 0-24 0zM8.100 15.400a8.800 8.800 0 1 0 17.600 0a8.800 8.800 0 1 0-17.600 0z"/>
    <path fill="var(--accent)" d="M16.900 11.900l3.500 3.500-3.500 3.500-3.500-3.500z"/>
  </svg>`;
}
