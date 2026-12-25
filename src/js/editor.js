// Rich-text editor: TipTap/ProseMirror with tables, task lists, links, colour,
// and two custom nodes whose payload lives in the vault as encrypted attachments.

import {
  Editor, Extension, Node, mergeAttributes, StarterKit, TableKit, TaskList, TaskItem, Highlight, TextAlign,
  TextStyle, Color, Subscript, Superscript, Typography, Placeholder, Selection, NodeSelection,
  Plugin, PluginKey, Decoration, DecorationSet,
} from '../vendor/editor.bundle.js';
import { h, formatBytes, textDirection } from './util.js';
import { icon } from './icons.js';
import { openPopover, openMenu, closePopover } from './ui.js';
import { openExternal } from './platform.js';

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/svg+xml', 'image/bmp']);

const HIGHLIGHTS = [
  ['Yellow', 'var(--hl-yellow)'], ['Green', 'var(--hl-green)'], ['Blue', 'var(--hl-blue)'],
  ['Pink', 'var(--hl-pink)'], ['Violet', 'var(--hl-violet)'],
];
const TEXT_COLORS = [
  ['Red', 'var(--tc-red)'], ['Orange', 'var(--tc-orange)'], ['Green', 'var(--tc-green)'],
  ['Blue', 'var(--tc-blue)'], ['Violet', 'var(--tc-violet)'], ['Grey', 'var(--tc-grey)'],
];

// Text can be set a few steps smaller or larger than its surroundings. The sizes are
// relative, so they follow the heading or the display size they sit in.
export const TEXT_SIZES = [
  { label: 'Small', value: '0.85em', labelClass: 'size-small' },
  { label: 'Normal', value: null, labelClass: '' },
  { label: 'Large', value: '1.25em', labelClass: 'size-large' },
  { label: 'Extra large', value: '1.5em', labelClass: 'size-xl' },
  { label: 'Huge', value: '2em', labelClass: 'size-huge' },
];
const SIZE_VALUES = new Set(TEXT_SIZES.map((s) => s.value).filter(Boolean));

/** Font size as an attribute of the text-style mark, limited to the steps above. */
const TextSize = Extension.create({
  name: 'textSize',
  addGlobalAttributes() {
    return [{
      types: ['textStyle'],
      attributes: {
        fontSize: {
          default: null,
          // Only our own steps: text pasted from a web page keeps the note's sizes, not the page's.
          parseHTML: (el) => (SIZE_VALUES.has(el.style.fontSize) ? el.style.fontSize : null),
          renderHTML: (attrs) => (attrs.fontSize ? { style: `font-size: ${attrs.fontSize}` } : {}),
        },
      },
    }];
  },
});

// ── Encrypted attachment nodes ───────────────────────────────────────────────

const attachmentAttr = {
  default: null,
  parseHTML: (el) => el.getAttribute('data-attachment'),
  renderHTML: (attrs) => ({ 'data-attachment': attrs.attachment }),
};

/** An image stored as an encrypted attachment and decrypted only for display. */
const secureImage = (ctx) => Node.create({
  name: 'secureImage',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return { attachment: attachmentAttr, alt: { default: '' } };
  },
  parseHTML() { return [{ tag: 'img[data-attachment]' }]; },
  renderHTML({ HTMLAttributes }) { return ['img', mergeAttributes(HTMLAttributes)]; },
  addNodeView() {
    return ({ node }) => {
      const img = h('img', { alt: node.attrs.alt || '', draggable: false });
      const status = h('span', null, 'Decrypting…');
      const dom = h('figure', { class: 'secure-image is-loading' },
        h('div', { class: 'secure-image-wait', html: icon('lock', 16) }, status), img);
      ctx?.attachmentUrl(node.attrs.attachment).then((url) => {
        img.onload = () => dom.classList.remove('is-loading');
        img.src = url;
      }, () => { status.textContent = 'Image unavailable'; dom.classList.add('is-missing'); });
      return { dom };
    };
  },
});

/** A file of any type, stored encrypted and offered for download. */
const fileAttachment = (ctx) => Node.create({
  name: 'fileAttachment',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    const data = (name) => ({
      default: null,
      parseHTML: (el) => el.getAttribute(`data-${name}`),
      renderHTML: (attrs) => (attrs[name] == null ? {} : { [`data-${name}`]: attrs[name] }),
    });
    return { attachment: attachmentAttr, name: data('name'), size: data('size'), mime: data('mime') };
  },
  parseHTML() { return [{ tag: 'div[data-file-attachment]' }]; },
  renderHTML({ HTMLAttributes }) { return ['div', mergeAttributes({ 'data-file-attachment': '' }, HTMLAttributes)]; },
  addNodeView() {
    return ({ node }) => {
      const { attachment, name, size } = node.attrs;
      const ext = (name?.includes('.') ? name.split('.').pop() : 'file').slice(0, 4);
      const dom = h('div', { class: 'file-card', contentEditable: 'false' },
        h('div', { class: 'file-card-badge' }, ext),
        h('div', { class: 'file-card-text' },
          h('div', { class: 'file-card-name' }, name ?? 'Attachment'),
          h('div', { class: 'file-card-meta' }, h('span', { html: icon('lock', 11) }), `${formatBytes(Number(size) || 0)} · encrypted`),
        ),
        h('button', { class: 'btn btn-quiet file-card-get', type: 'button', html: icon('download', 15), onclick: () => ctx?.downloadAttachment(attachment) },
          h('span', null, 'Save')),
      );
      return { dom };
    };
  },
});

// ── Writing direction ────────────────────────────────────────────────────────
// Each block follows the first letter of its own text, so Arabic and English can
// share a note. dir="auto" cannot do this for lists, quotes and tables: it ignores
// children that carry their own dir, so the bullets of an Arabic list would stay on
// the left. Direction is worked out here instead and applied as a decoration; it is
// never stored in the note.

function directionDecorations(doc) {
  const decorations = [];
  const visit = (parent, start, inherited) => {
    parent.forEach((node, offset) => {
      if (!node.isBlock || node.isAtom) return;
      const pos = start + offset;
      const own = node.type.spec.code ? 'ltr' : textDirection(node.textBetween(0, Math.min(node.content.size, 600), ' '));
      // Rows keep the direction of their table, so columns never flip mid-table.
      const dir = node.type.name === 'tableRow' ? inherited : own ?? inherited;
      decorations.push(Decoration.node(pos, pos + node.nodeSize, { dir }));
      if (!node.isTextblock) visit(node, pos + 1, dir);
    });
  };
  visit(doc, 0, 'ltr');
  return DecorationSet.create(doc, decorations);
}

const BlockDirection = Extension.create({
  name: 'blockDirection',
  addProseMirrorPlugins() {
    const key = new PluginKey('blockDirection');
    return [new Plugin({
      key,
      state: {
        init: (config, state) => directionDecorations(state.doc),
        apply: (tr, current) => (tr.docChanged ? directionDecorations(tr.doc) : current),
      },
      props: { decorations: (state) => key.getState(state) },
    })];
  },
});

function extensions(ctx, placeholder) {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      link: {
        openOnClick: false,
        autolink: true,
        defaultProtocol: 'https',
        protocols: ['http', 'https', 'mailto', 'tel'],
        HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' },
      },
      dropcursor: { color: 'var(--accent)', width: 2 },
    }),
    TableKit.configure({ table: { resizable: true, cellMinWidth: 80 } }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Highlight.configure({ multicolor: true }),
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    TextStyle,
    Color,
    TextSize,
    Subscript,
    Superscript,
    Typography,
    Placeholder.configure({ placeholder }),
    BlockDirection,
    secureImage(ctx),
    fileAttachment(ctx),
  ];
}

/** Convert an HTML string to a document, using the same schema as the editor. */
export function htmlToDoc(html) {
  const editor = new Editor({ element: document.createElement('div'), extensions: extensions(null, ''), content: html });
  const doc = editor.getJSON();
  editor.destroy();
  return doc;
}

// ── Links ────────────────────────────────────────────────────────────────────

function normalizeUrl(raw) {
  let value = raw.trim();
  if (!value) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) value = (/^[^\s/]+@[^\s/]+\.[^\s/]+$/.test(value) ? 'mailto:' : 'https://') + value;
  try {
    const url = new URL(value);
    return ['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

function linkEditor(editor, anchor) {
  const existing = editor.getAttributes('link').href ?? '';
  const input = h('input', { class: 'input', type: 'text', value: existing, placeholder: 'Paste or type a link', spellcheck: false, 'aria-label': 'Link address' });
  const apply = () => {
    const href = normalizeUrl(input.value);
    if (!href) { input.classList.add('is-invalid'); input.focus(); return; }
    const chain = editor.chain().focus();
    if (editor.state.selection.empty && !existing) {
      chain.insertContent({ type: 'text', text: input.value.trim(), marks: [{ type: 'link', attrs: { href } }] }).run();
    } else {
      chain.extendMarkRange('link').setLink({ href }).run();
    }
    closePopover();
  };
  const form = h('form', { class: 'link-form', onsubmit: (e) => { e.preventDefault(); apply(); } },
    h('span', { class: 'link-form-icon', html: icon('link', 15) }),
    input,
    h('button', { class: 'btn btn-primary btn-sm', type: 'submit' }, existing ? 'Update' : 'Add link'),
  );
  if (openPopover(anchor, form, { className: 'popover-pad' })) setTimeout(() => { input.focus(); input.select(); });
}

/** Small card shown when an existing link is clicked. */
function linkCard(editor, linkEl, toolbarAnchor) {
  const href = linkEl.getAttribute('href');
  const card = h('div', { class: 'link-card' },
    h('span', { class: 'link-card-url', title: href }, href.replace(/^https?:\/\//, '')),
    h('button', { class: 'tb-btn', type: 'button', 'data-tip': 'Open in browser', html: icon('external', 15), onclick: () => { closePopover(); openExternal(href); } }),
    h('button', { class: 'tb-btn', type: 'button', 'data-tip': 'Edit link', html: icon('edit', 15), onclick: () => { closePopover(); linkEditor(editor, linkEl.isConnected ? linkEl : toolbarAnchor); } }),
    h('button', { class: 'tb-btn', type: 'button', 'data-tip': 'Remove link', html: icon('x', 15), onclick: () => { closePopover(); editor.chain().focus().extendMarkRange('link').unsetLink().run(); } }),
  );
  openPopover(linkEl, card, { className: 'popover-pad' });
}

// ── Toolbar ──────────────────────────────────────────────────────────────────

const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';

function swatchRow(options, onPick, { clearLabel, style }) {
  return h('div', { class: 'swatches' },
    h('button', { class: 'swatch swatch-clear', type: 'button', 'data-tip': clearLabel, html: icon('x', 13), onclick: () => onPick(null) }),
    options.map(([name, value]) => h('button', {
      class: `swatch swatch-${style}`, type: 'button', 'data-tip': name, 'aria-label': name,
      style: style === 'text' ? { color: value } : { background: value },
      onclick: () => onPick(value),
    }, style === 'text' ? 'A' : null)),
  );
}

function tablePicker(onPick) {
  const COLS = 8, ROWS = 6;
  const label = h('div', { class: 'grid-pick-label' }, 'Insert table');
  const cells = [];
  const paint = (r, c) => {
    cells.forEach((cell) => cell.classList.toggle('is-on', cell.r <= r && cell.c <= c));
    label.textContent = r < 0 ? 'Insert table' : `${c + 1} × ${r + 1} table`;
  };
  const grid = h('div', { class: 'grid-pick', onpointerleave: () => paint(-1, -1) });
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const cell = h('button', { class: 'grid-pick-cell', type: 'button', 'aria-label': `${c + 1} by ${r + 1}`, onpointerenter: () => paint(r, c), onfocus: () => paint(r, c), onclick: () => onPick(r + 1, c + 1) });
      cell.r = r; cell.c = c;
      cells.push(cell);
      grid.append(cell);
    }
  }
  return h('div', { class: 'grid-pick-wrap' }, grid, label);
}

function buildToolbar(editor, ctx, pickFiles) {
  const run = (fn) => () => fn(editor.chain().focus()).run();
  const tracked = [];

  const button = ({ icon: ic, text, tip, key, onClick, active, enabled, className = '' }) => {
    const el = h('button', {
      class: `tb-btn ${className}`, type: 'button', 'aria-label': tip,
      'data-tip': key ? `${tip}  ${key}` : tip,
      html: ic ? icon(ic, 16) : '',
      onmousedown: (e) => e.preventDefault(),   // keep the text selection
      onclick: (e) => onClick(e.currentTarget),
    }, text ? h('span', { class: 'tb-glyph' }, text) : null);
    if (active || enabled) tracked.push({ el, active, enabled });
    return el;
  };
  const group = (...kids) => h('div', { class: 'tb-group' }, kids);

  // Block style
  const styleLabel = h('span', { class: 'tb-style-label' }, 'Text');
  const styles = [
    { label: 'Text', labelClass: 'style-p', hint: `${mod}+Alt+0`, is: () => editor.isActive('paragraph'), set: (c) => c.setParagraph() },
    { label: 'Heading 1', labelClass: 'style-h1', hint: `${mod}+Alt+1`, is: () => editor.isActive('heading', { level: 1 }), set: (c) => c.setHeading({ level: 1 }) },
    { label: 'Heading 2', labelClass: 'style-h2', hint: `${mod}+Alt+2`, is: () => editor.isActive('heading', { level: 2 }), set: (c) => c.setHeading({ level: 2 }) },
    { label: 'Heading 3', labelClass: 'style-h3', hint: `${mod}+Alt+3`, is: () => editor.isActive('heading', { level: 3 }), set: (c) => c.setHeading({ level: 3 }) },
  ];
  const styleButton = h('button', {
    class: 'tb-btn tb-style', type: 'button', 'aria-label': 'Text style',
    onmousedown: (e) => e.preventDefault(),
    onclick: (e) => openMenu(e.currentTarget, styles.map((s) => ({ ...s, checked: s.is(), onSelect: run(s.set) })), { className: 'popover-styles' }),
  }, styleLabel, h('span', { class: 'tb-caret', html: icon('chevron-down', 13) }));

  const currentSize = () => editor.getAttributes('textStyle').fontSize ?? null;
  const sizeButton = button({
    icon: 'text-size', tip: 'Text size', active: () => Boolean(currentSize()),
    onClick: (el) => openMenu(el, TEXT_SIZES.map((size) => ({
      label: size.label, labelClass: size.labelClass, checked: currentSize() === size.value,
      onSelect: run((c) => (size.value
        ? c.setMark('textStyle', { fontSize: size.value })
        : c.setMark('textStyle', { fontSize: null }).removeEmptyTextStyle())),
    })), { className: 'popover-styles' }),
  });

  const linkButton = button({ icon: 'link', tip: 'Link', key: `${mod}+K`, onClick: (el) => linkEditor(editor, el), active: () => editor.isActive('link') });

  const ALIGN = [['left', 'Align left'], ['center', 'Align centre'], ['right', 'Align right']];
  const currentAlign = () => ALIGN.find(([v]) => v !== 'left' && editor.isActive({ textAlign: v }))?.[0] ?? 'left';
  const alignButton = h('button', {
    class: 'tb-btn tb-drop', type: 'button', 'aria-label': 'Alignment', 'data-tip': 'Alignment',
    onmousedown: (e) => e.preventDefault(),
    onclick: (e) => openMenu(e.currentTarget, ALIGN.map(([value, label]) => ({
      label, icon: `align-${value}`, checked: currentAlign() === value, onSelect: run((c) => c.setTextAlign(value)),
    }))),
  });

  const bar = h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': 'Formatting' },
    group(
      button({ icon: 'undo', tip: 'Undo', key: `${mod}+Z`, onClick: run((c) => c.undo()), enabled: () => editor.can().undo() }),
      button({ icon: 'redo', tip: 'Redo', key: `${mod}+Shift+Z`, onClick: run((c) => c.redo()), enabled: () => editor.can().redo() }),
    ),
    group(styleButton, sizeButton),
    group(
      button({ text: 'B', className: 'g-bold', tip: 'Bold', key: `${mod}+B`, onClick: run((c) => c.toggleBold()), active: () => editor.isActive('bold') }),
      button({ text: 'I', className: 'g-italic', tip: 'Italic', key: `${mod}+I`, onClick: run((c) => c.toggleItalic()), active: () => editor.isActive('italic') }),
      button({ text: 'U', className: 'g-underline', tip: 'Underline', key: `${mod}+U`, onClick: run((c) => c.toggleUnderline()), active: () => editor.isActive('underline') }),
      button({ text: 'S', className: 'g-strike', tip: 'Strikethrough', key: `${mod}+Shift+S`, onClick: run((c) => c.toggleStrike()), active: () => editor.isActive('strike') }),
      button({ icon: 'code', tip: 'Inline code', key: `${mod}+E`, onClick: run((c) => c.toggleCode()), active: () => editor.isActive('code') }),
    ),
    group(
      button({
        icon: 'marker', tip: 'Highlight', active: () => editor.isActive('highlight'),
        onClick: (el) => openPopover(el, swatchRow(HIGHLIGHTS, (color) => {
          closePopover();
          run((c) => (color ? c.setHighlight({ color }) : c.unsetHighlight()))();
        }, { clearLabel: 'No highlight', style: 'fill' }), { className: 'popover-pad' }),
      }),
      button({
        text: 'A', className: 'g-color', tip: 'Text colour', active: () => Boolean(editor.getAttributes('textStyle').color),
        onClick: (el) => openPopover(el, swatchRow(TEXT_COLORS, (color) => {
          closePopover();
          run((c) => (color ? c.setColor(color) : c.unsetColor()))();
        }, { clearLabel: 'Default colour', style: 'text' }), { className: 'popover-pad' }),
      }),
      linkButton,
    ),
    group(
      button({ icon: 'list', tip: 'Bulleted list', key: `${mod}+Shift+8`, onClick: run((c) => c.toggleBulletList()), active: () => editor.isActive('bulletList') }),
      button({ icon: 'list-ordered', tip: 'Numbered list', key: `${mod}+Shift+7`, onClick: run((c) => c.toggleOrderedList()), active: () => editor.isActive('orderedList') }),
      button({ icon: 'list-check', tip: 'Checklist', key: `${mod}+Shift+9`, onClick: run((c) => c.toggleTaskList()), active: () => editor.isActive('taskList') }),
    ),
    group(
      button({ icon: 'quote', tip: 'Quote', key: `${mod}+Shift+B`, onClick: run((c) => c.toggleBlockquote()), active: () => editor.isActive('blockquote') }),
      button({ icon: 'code-block', tip: 'Code block', key: `${mod}+Alt+C`, onClick: run((c) => c.toggleCodeBlock()), active: () => editor.isActive('codeBlock') }),
    ),
    group(alignButton),
    group(
      button({
        icon: 'table', tip: 'Table',
        onClick: (el) => openPopover(el, tablePicker((rows, cols) => {
          closePopover();
          run((c) => c.insertTable({ rows, cols, withHeaderRow: true }))();
        }), { className: 'popover-pad' }),
      }),
      button({ icon: 'image', tip: 'Image', onClick: () => pickFiles('image/*') }),
      button({ icon: 'clip', tip: 'Attach file', onClick: () => pickFiles('') }),
    ),
    group(
      button({
        icon: 'more', tip: 'More formatting',
        onClick: (el) => openMenu(el, [
          { label: 'Superscript', icon: 'superscript', hint: `${mod}+.`, checked: editor.isActive('superscript'), onSelect: run((c) => c.toggleSuperscript()) },
          { label: 'Subscript', icon: 'subscript', hint: `${mod}+,`, checked: editor.isActive('subscript'), onSelect: run((c) => c.toggleSubscript()) },
          { sep: true },
          { label: 'Divider', icon: 'rule', onSelect: run((c) => c.setHorizontalRule()) },
          { label: 'Clear formatting', icon: 'eraser', onSelect: run((c) => c.unsetAllMarks().clearNodes()) },
        ], { placement: 'bottom-end' }),
      }),
    ),
  );

  const tableTool = (ic, tip, fn, className = '') => button({ icon: ic, tip, onClick: run(fn), className });
  const tableBar = h('div', { class: 'tablebar', hidden: true },
    h('span', { class: 'tablebar-label' }, 'Table'),
    group(
      tableTool('row-above', 'Insert row above', (c) => c.addRowBefore()),
      tableTool('row-below', 'Insert row below', (c) => c.addRowAfter()),
      tableTool('col-left', 'Insert column left', (c) => c.addColumnBefore()),
      tableTool('col-right', 'Insert column right', (c) => c.addColumnAfter()),
    ),
    group(
      tableTool('header', 'Toggle header row', (c) => c.toggleHeaderRow()),
      tableTool('merge', 'Merge or split cells', (c) => c.mergeOrSplit()),
    ),
    group(
      h('button', { class: 'tb-text', type: 'button', onmousedown: (e) => e.preventDefault(), onclick: run((c) => c.deleteRow()) }, 'Delete row'),
      h('button', { class: 'tb-text', type: 'button', onmousedown: (e) => e.preventDefault(), onclick: run((c) => c.deleteColumn()) }, 'Delete column'),
      h('button', { class: 'tb-text is-danger', type: 'button', onmousedown: (e) => e.preventDefault(), onclick: run((c) => c.deleteTable()) }, 'Delete table'),
    ),
  );

  const update = () => {
    for (const { el, active, enabled } of tracked) {
      if (active) el.classList.toggle('is-active', Boolean(active()));
      if (enabled) el.disabled = !enabled();
    }
    styleLabel.textContent = styles.find((s) => s.label !== 'Text' && s.is())?.label ?? 'Text';
    tableBar.hidden = !editor.isActive('table');
    const align = currentAlign();
    if (alignButton.dataset.align !== align) {
      alignButton.dataset.align = align;
      alignButton.innerHTML = icon(`align-${align}`, 16) + `<span class="tb-caret">${icon('chevron-down', 12)}</span>`;
    }
  };

  return { bar, tableBar, update, linkButton };
}

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * ctx: { addAttachment({name, mime, bytes}) → id, attachmentUrl(id) → url,
 *        downloadAttachment(id), notify(message) }
 */
export function createNoteEditor({ mount, doc, ctx, editable = true, onUpdate }) {
  // Insert a block (image or file) without replacing a block that is currently
  // selected, then leave the caret after it so typing continues below.
  const insertBlock = (node, pos) => {
    const { selection } = editor.state;
    const at = pos ?? (selection instanceof NodeSelection ? selection.to : null);
    const chain = editor.chain().focus();
    (at == null ? chain.insertContent(node) : chain.insertContentAt(at, node))
      .command(({ tr }) => {
        if (tr.selection instanceof NodeSelection) tr.setSelection(Selection.near(tr.doc.resolve(tr.selection.to), 1));
        return true;
      })
      .scrollIntoView()
      .run();
  };

  const insertFiles = async (files, pos) => {
    for (const file of files) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const name = file.name || `pasted-${Date.now()}.png`;
        const id = await ctx.addAttachment({ name, mime: file.type, bytes });
        insertBlock(IMAGE_TYPES.has(file.type)
          ? { type: 'secureImage', attrs: { attachment: id, alt: name } }
          : { type: 'fileAttachment', attrs: { attachment: id, name, size: String(file.size), mime: file.type } }, pos);
        pos = null;
      } catch (err) {
        ctx.notify(err.message);
      }
    }
  };

  const pickFiles = (accept) => {
    const input = h('input', { type: 'file', multiple: true, accept, onchange: () => insertFiles([...input.files]) });
    input.click();
  };

  const editor = new Editor({
    element: mount,
    extensions: extensions(ctx, 'Start writing, or type  #  for a heading,  -  for a list,  []  for a checklist…'),
    content: doc ?? '',
    editable,
    editorProps: {
      attributes: { class: 'prose', spellcheck: 'true', 'aria-label': 'Note content' },
      handlePaste(view, event) {
        const files = [...(event.clipboardData?.files ?? [])];
        if (!files.length) return false;
        event.preventDefault();
        insertFiles(files);
        return true;
      },
      handleDrop(view, event, slice, moved) {
        const files = [...(event.dataTransfer?.files ?? [])];
        if (moved || !files.length) return false;
        event.preventDefault();
        insertFiles(files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
        return true;
      },
      handleKeyDown(view, event) {
        if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'k') {
          event.preventDefault();
          event.stopPropagation();
          linkEditor(editor, toolbar.linkButton);
          return true;
        }
        return false;
      },
    },
    onUpdate: () => onUpdate?.(),
  });

  const toolbar = buildToolbar(editor, ctx, pickFiles);
  let frame = 0;
  const refresh = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(toolbar.update); };
  editor.on('transaction', refresh);
  toolbar.update();

  const onClick = (e) => {
    const link = e.target.closest?.('a[href]');
    if (!link || !mount.contains(link)) return;
    e.preventDefault();
    if (editable) linkCard(editor, link, toolbar.linkButton);
  };
  mount.addEventListener('click', onClick);

  return {
    editor,
    toolbar: toolbar.bar,
    tableBar: toolbar.tableBar,
    getDoc: () => editor.getJSON(),
    focus(where = 'end') {
      editor.view.focus();            // synchronously, so the next keystroke lands here
      editor.commands.focus(where);
    },
    destroy() {
      cancelAnimationFrame(frame);
      mount.removeEventListener('click', onClick);
      closePopover();
      editor.destroy();
    },
  };
}
