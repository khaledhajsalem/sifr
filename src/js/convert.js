// Turn a note document (ProseMirror JSON) into HTML or Markdown.
//
// Pure functions: no DOM, no vault. The caller decides what an image or a file
// attachment points at by passing `image(attrs)` and `file(attrs)` resolvers.

import { formatBytes, textDirection } from './util.js';

// Colours are stored as theme variables. An exported file has no theme, so it
// gets the values of the light one.
const PALETTE = {
  '--hl-yellow': 'rgba(245, 205, 60, .5)',
  '--hl-green': 'rgba(120, 205, 140, .42)',
  '--hl-blue': 'rgba(120, 180, 245, .42)',
  '--hl-pink': 'rgba(245, 140, 175, .4)',
  '--hl-violet': 'rgba(180, 155, 245, .42)',
  '--tc-red': '#b93226',
  '--tc-orange': '#a85a08',
  '--tc-green': '#25744b',
  '--tc-blue': '#2261b3',
  '--tc-violet': '#6741c4',
  '--tc-grey': '#7a7364',
};

/** A font size relative to its surroundings, such as "1.25em", within sensible bounds. */
function relativeSize(value) {
  const match = typeof value === 'string' && /^(\d(?:\.\d{1,3})?)em$/.exec(value);
  return match && Number(match[1]) >= 0.5 && Number(match[1]) <= 4 ? value : null;
}

function cssColor(value) {
  if (typeof value !== 'string') return null;
  const themed = /^var\((--[a-z-]+)\)$/.exec(value.trim());
  if (themed) return PALETTE[themed[1]] ?? null;
  return /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%/]+\))$/i.test(value.trim()) ? value.trim() : null;
}

const SAFE_LINK = /^(https?:|mailto:|tel:)/i;
const linkHref = (mark) => (SAFE_LINK.test(mark.attrs?.href ?? '') ? mark.attrs.href : null);

const span = (cell, name) => Math.max(1, Number(cell.attrs?.[name]) || 1);
const alignOf = (node) => (['left', 'center', 'right', 'justify'].includes(node.attrs?.textAlign) ? node.attrs.textAlign : null);

/** Heading levels move down by one, because the note title is the top heading. */
const headingLevel = (node) => Math.min(6, (Number(node.attrs?.level) || 1) + 1);

/** Plain text of a node, with line breaks between blocks. */
function plainText(node) {
  if (node.text) return node.text;
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'fileAttachment') return node.attrs?.name ?? '';
  return (node.content ?? []).map(plainText).join(node.content?.some((c) => c.content) ? '\n' : '');
}

// ── HTML ─────────────────────────────────────────────────────────────────────

export const escapeHtml = (value) =>
  String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function htmlMark(mark, inner) {
  switch (mark.type) {
    case 'bold': return `<strong>${inner}</strong>`;
    case 'italic': return `<em>${inner}</em>`;
    case 'underline': return `<u>${inner}</u>`;
    case 'strike': return `<s>${inner}</s>`;
    case 'code': return `<code>${inner}</code>`;
    case 'subscript': return `<sub>${inner}</sub>`;
    case 'superscript': return `<sup>${inner}</sup>`;
    case 'highlight': {
      const color = cssColor(mark.attrs?.color);
      return `<mark${color ? ` style="background-color: ${color}"` : ''}>${inner}</mark>`;
    }
    case 'textStyle': {
      const color = cssColor(mark.attrs?.color);
      const size = relativeSize(mark.attrs?.fontSize);
      const style = [color && `color: ${color}`, size && `font-size: ${size}`].filter(Boolean).join('; ');
      return style ? `<span style="${style}">${inner}</span>` : inner;
    }
    case 'link': {
      const href = linkHref(mark);
      return href ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer">${inner}</a>` : inner;
    }
    default: return inner;
  }
}

function htmlInline(nodes = []) {
  return nodes.map((node) => {
    if (node.type === 'hardBreak') return '<br>';
    if (node.type !== 'text') return '';
    return (node.marks ?? []).reduce((inner, mark) => htmlMark(mark, inner), escapeHtml(node.text ?? ''));
  }).join('');
}

/**
 * Each block takes its direction from the first letter of its text, and says so only
 * where that differs from the block around it. (dir="auto" is no use on lists, quotes
 * and tables: it ignores children that have a dir of their own.)
 */
function htmlBlock(node, ctx, parentDir) {
  const dir = node.type === 'tableRow' ? parentDir : node.type === 'codeBlock' ? 'ltr' : textDirection(plainText(node)) ?? parentDir;
  const kids = () => htmlBlocks(node.content, ctx, dir);
  const align = alignOf(node);
  const turn = dir === parentDir ? '' : ` dir="${dir}"`;
  const flow = `${turn}${align ? ` style="text-align: ${align}"` : ''}`;
  switch (node.type) {
    case 'paragraph': return `<p${flow}>${htmlInline(node.content) || '<br>'}</p>`;
    case 'heading': { const tag = `h${headingLevel(node)}`; return `<${tag}${flow}>${htmlInline(node.content)}</${tag}>`; }
    case 'blockquote': return `<blockquote${turn}>\n${kids()}\n</blockquote>`;
    case 'bulletList': return `<ul${turn}>\n${kids()}\n</ul>`;
    case 'orderedList': {
      const start = Number(node.attrs?.start) || 1;
      return `<ol${turn}${start !== 1 ? ` start="${start}"` : ''}>\n${kids()}\n</ol>`;
    }
    case 'listItem': return `<li${turn}>${kids()}</li>`;
    case 'taskList': return `<ul class="tasks"${turn}>\n${kids()}\n</ul>`;
    case 'taskItem': {
      const done = Boolean(node.attrs?.checked);
      return `<li class="task${done ? ' is-done' : ''}"${turn}><input type="checkbox" disabled${done ? ' checked' : ''}><div>${kids()}</div></li>`;
    }
    case 'codeBlock': {
      const language = /^[\w+#.-]{1,32}$/.test(node.attrs?.language ?? '') ? ` class="language-${node.attrs.language}"` : '';
      return `<pre${turn}><code${language}>${escapeHtml(plainText(node))}</code></pre>`;
    }
    case 'horizontalRule': return '<hr>';
    case 'table': return `<div class="table"><table${turn}>\n${kids()}\n</table></div>`;
    case 'tableRow': return `<tr>${kids()}</tr>`;
    case 'tableHeader':
    case 'tableCell': {
      const tag = node.type === 'tableHeader' ? 'th' : 'td';
      const cols = span(node, 'colspan'), rows = span(node, 'rowspan');
      return `<${tag}${turn}${cols > 1 ? ` colspan="${cols}"` : ''}${rows > 1 ? ` rowspan="${rows}"` : ''}>${kids()}</${tag}>`;
    }
    case 'secureImage': {
      const src = ctx.image?.(node.attrs ?? {});
      const alt = escapeHtml(node.attrs?.alt ?? '');
      return src ? `<figure><img src="${escapeHtml(src)}" alt="${alt}"></figure>` : `<p class="missing">Image unavailable${alt ? `: ${alt}` : ''}</p>`;
    }
    case 'fileAttachment': {
      const { name, size } = node.attrs ?? {};
      const label = name ?? 'Attachment';
      const ext = (label.includes('.') ? label.split('.').pop() : 'file').slice(0, 4);
      const card = `<span class="file-badge">${escapeHtml(ext)}</span><span class="file-text"><b>${escapeHtml(label)}</b><small>${escapeHtml(formatBytes(Number(size) || 0))}</small></span>`;
      const href = ctx.file?.(node.attrs ?? {});
      return href
        ? `<a class="file" href="${escapeHtml(href)}" download="${escapeHtml(label)}">${card}</a>`
        : `<div class="file">${card}</div>`;
    }
    default: return node.content ? kids() : '';
  }
}

function htmlBlocks(nodes = [], ctx, dir) {
  return nodes.map((node) => htmlBlock(node, ctx, dir)).filter(Boolean).join('\n');
}

/**
 * HTML for the body of a note.
 * `image(attrs)` returns a URL for an image, `file(attrs)` a URL for a download link;
 * either may return null, and the item is then shown without a link.
 */
export function docToHtml(doc, ctx = {}) {
  return htmlBlocks(doc?.content, ctx, 'ltr');
}

// ── Markdown ─────────────────────────────────────────────────────────────────

/** Percent-encode what would end a Markdown link target early. */
const mdUrl = (url) => url.replace(/[()<>\s]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);

// Marks in the order they nest, outermost first.
const MD_MARKS = {
  link: (mark) => { const href = linkHref(mark); return href && ['[', `](${mdUrl(href)})`]; },
  bold: () => ['**', '**'],
  italic: () => ['*', '*'],
  strike: () => ['~~', '~~'],
  underline: () => ['<u>', '</u>'],
  highlight: () => ['<mark>', '</mark>'],
  superscript: () => ['<sup>', '</sup>'],
  subscript: () => ['<sub>', '</sub>'],
};
const MD_ORDER = Object.keys(MD_MARKS);

const escapeMd = (text) => text.replace(/[\\`*_[\]<~]/g, '\\$&').replace(/&(?=#?\w+;)/g, '\\&');

/** Stop ordinary text at the start of a line from being read as a heading, list or quote. */
const escapeLineStart = (line) => line
  .replace(/^(\s*)(#{1,6}(?=\s|$)|>|[-+=](?=\s|$|[-=]))/, '$1\\$2')
  .replace(/^(\s*\d+)([.)])(?=\s|$)/, '$1\\$2');

function codeSpan(text) {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  const pad = /^`|`$/.test(text) || (text.trim() !== text && text.trim()) ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

function mdInline(nodes = [], { lineBreak = '  \n' } = {}) {
  let out = '';
  const open = [];   // marks currently open: { key, close }

  const closeDownTo = (depth) => {
    if (open.length <= depth) return;
    const trailing = /\s*$/.exec(out)[0];           // closing markers must touch the text
    out = out.slice(0, out.length - trailing.length);
    while (open.length > depth) out += open.pop().close;
    out += trailing;
  };

  for (const node of nodes) {
    if (node.type === 'hardBreak') { out = out.replace(/[ \t]+$/, '') + lineBreak; continue; }
    if (node.type !== 'text' || !node.text) continue;

    const blank = !node.text.trim();
    const wanted = [];
    for (const type of MD_ORDER) {
      const mark = node.marks?.find((m) => m.type === type);
      const pair = mark && MD_MARKS[type](mark);
      if (pair) wanted.push({ key: type === 'link' ? `link:${mark.attrs.href}` : type, open: pair[0], close: pair[1] });
    }

    let keep = 0;
    while (keep < open.length && keep < wanted.length && open[keep].key === wanted[keep].key) keep++;
    closeDownTo(keep);

    let text = node.text;
    if (!blank) {
      const leading = /^\s*/.exec(text)[0];          // opening markers must touch the text
      if (wanted.length > keep && leading) { out += leading; text = text.slice(leading.length); }
      for (const mark of wanted.slice(keep)) { out += mark.open; open.push(mark); }
    }
    out += node.marks?.some((m) => m.type === 'code') ? codeSpan(text) : escapeMd(text);
  }
  closeDownTo(0);
  return out;
}

const prefixLines = (text, first, rest = first) =>
  text.split('\n').map((line, i) => ((i ? rest : first) + line).replace(/\s+$/, '')).join('\n');

function mdList(node, ctx, marker) {
  return (node.content ?? []).map((item, i) => {
    const bullet = marker(item, i);
    const parts = (item.content ?? []).map((child) => [child, mdBlock(child, ctx)]).filter(([, text]) => text);
    let body = '';
    parts.forEach(([child, text], n) => {
      // A nested list sits directly under its paragraph; other blocks get a blank line.
      if (n) body += /List$/.test(child.type) ? '\n' : '\n\n';
      body += text;
    });
    // Content lines up under the text after the marker; a checkbox is part of that text.
    return prefixLines(body, bullet, ' '.repeat(bullet.replace(/\[.\] $/, '').length));
  }).join('\n');
}

function mdCell(cell) {
  return (cell.content ?? []).map((block) => (
    block.type === 'paragraph' || block.type === 'heading'
      ? mdInline(block.content, { lineBreak: '<br>' })
      : escapeMd(plainText(block)).replace(/\n+/g, '<br>')
  )).filter(Boolean).join('<br>').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function mdTable(node, ctx) {
  const rows = (node.content ?? []).filter((row) => row.content?.length);
  const merged = rows.some((row) => row.content.some((cell) => span(cell, 'colspan') > 1 || span(cell, 'rowspan') > 1));
  // Markdown tables cannot merge cells; HTML is valid inside Markdown, so use that.
  if (!rows.length || merged) return htmlBlock(node, ctx, 'ltr');

  const width = Math.max(...rows.map((row) => row.content.length));
  const line = (cells) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
  const hasHeader = rows[0].content.every((cell) => cell.type === 'tableHeader');
  const body = hasHeader ? rows.slice(1) : rows;
  const rule = Array.from({ length: width }, (_, i) => {
    const align = alignOf(rows[0].content[i]?.content?.[0] ?? {});
    return align === 'center' ? ':---:' : align === 'right' ? '---:' : align === 'left' ? ':---' : '---';
  });
  return [
    line(hasHeader ? rows[0].content.map(mdCell) : []),
    line(rule),
    ...body.map((row) => line(row.content.map(mdCell))),
  ].join('\n');
}

const mdLabel = (text) => escapeMd(String(text)).replace(/\n/g, ' ');

function mdBlock(node, ctx) {
  switch (node.type) {
    case 'paragraph': return mdInline(node.content).split('\n').map(escapeLineStart).join('\n');
    case 'heading': return `${'#'.repeat(headingLevel(node))} ${mdInline(node.content, { lineBreak: ' ' })}`.trimEnd();
    case 'blockquote': return prefixLines(mdBlocks(node.content, ctx), '> ');
    case 'bulletList': return mdList(node, ctx, () => '- ');
    case 'orderedList': { const start = Number(node.attrs?.start) || 1; return mdList(node, ctx, (item, i) => `${start + i}. `); }
    case 'taskList': return mdList(node, ctx, (item) => `- [${item.attrs?.checked ? 'x' : ' '}] `);
    case 'codeBlock': {
      const code = plainText(node);
      const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map((run) => run.length));
      const fence = '`'.repeat(longest + 1);
      const language = /^[\w+#.-]{1,32}$/.test(node.attrs?.language ?? '') ? node.attrs.language : '';
      return `${fence}${language}\n${code}\n${fence}`;
    }
    case 'horizontalRule': return '---';
    case 'table': return mdTable(node, ctx);
    case 'secureImage': {
      const src = ctx.image?.(node.attrs ?? {});
      return src ? `![${mdLabel(node.attrs?.alt ?? '')}](${mdUrl(src)})` : '*Image unavailable*';
    }
    case 'fileAttachment': {
      const { name, size } = node.attrs ?? {};
      const label = mdLabel(name ?? 'Attachment');
      const href = ctx.file?.(node.attrs ?? {});
      return `${href ? `[${label}](${mdUrl(href)})` : label} (${formatBytes(Number(size) || 0)})`;
    }
    default: return node.content ? mdBlocks(node.content, ctx) : '';
  }
}

function mdBlocks(nodes = [], ctx) {
  return nodes.map((node) => mdBlock(node, ctx)).filter(Boolean).join('\n\n');
}

/**
 * GitHub-flavoured Markdown for the body of a note.
 * `image(attrs)` and `file(attrs)` return the relative path to link to, or null.
 * What Markdown cannot say (underline, highlight, merged cells) falls back to inline HTML;
 * text colour and alignment are dropped.
 */
export function docToMarkdown(doc, ctx = {}) {
  return mdBlocks(doc?.content, ctx);
}

/** Markdown for a note title, on one line. */
export const markdownTitle = (title) => `# ${escapeMd(title.replace(/\s+/g, ' ').trim())}`;
