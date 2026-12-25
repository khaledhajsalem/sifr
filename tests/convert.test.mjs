// Note export: document → Markdown and HTML.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { docToHtml, docToMarkdown, markdownTitle } from '../src/js/convert.js';

const t = (text, ...marks) => ({ type: 'text', text, marks: marks.map((m) => (typeof m === 'string' ? { type: m } : m)) });
const p = (...content) => ({ type: 'paragraph', content });
const doc = (...content) => ({ type: 'doc', content });
const cell = (type, ...content) => ({ type, attrs: { colspan: 1, rowspan: 1 }, content });
const link = (href) => ({ type: 'link', attrs: { href } });
const md = (...content) => docToMarkdown(doc(...content));
const html = (...content) => docToHtml(doc(...content));

test('markdown: marks nest and whitespace stays outside the markers', () => {
  assert.equal(md(p(t('Plain, '), t('bold', 'bold'), t(' and ', 'bold', 'italic'), t('both', 'bold', 'italic'), t('.'))), 'Plain, **bold *and both***.');
  assert.equal(md(p(t('x'), t(' spaced ', 'bold'), t('y'))), 'x **spaced** y');
  assert.equal(md(p(t('H'), t('2', 'subscript'), t('O, '), t('under', 'underline'), t(', '), t('hot', { type: 'highlight', attrs: { color: 'var(--hl-pink)' } }))), 'H<sub>2</sub>O, <u>under</u>, <mark>hot</mark>');
});

test('markdown: code spans survive backticks', () => {
  assert.equal(md(p(t('a`b', 'code'))), '``a`b``');
  assert.equal(md(p(t('`tick`', 'code'))), '`` `tick` ``');
});

test('markdown: text that looks like syntax is escaped', () => {
  assert.equal(md(p(t('# not a heading'))), '\\# not a heading');
  assert.equal(md(p(t('- not a list'))), '\\- not a list');
  assert.equal(md(p(t('1. not numbered'))), '1\\. not numbered');
  assert.equal(md(p(t('> not a quote'))), '\\> not a quote');
  assert.equal(md(p(t('2 * 3 < 7, snake_case, [x]'))), '2 \\* 3 \\< 7, snake\\_case, \\[x\\]');
  assert.equal(md(p(t('-5 degrees'))), '-5 degrees');
});

test('markdown: headings sit one level below the note title', () => {
  assert.equal(markdownTitle('  My *note*\n'), '# My \\*note\\*');
  assert.equal(md({ type: 'heading', attrs: { level: 1 }, content: [t('Plan')] }), '## Plan');
  assert.equal(md({ type: 'heading', attrs: { level: 3 }, content: [t('Detail')] }), '#### Detail');
});

test('markdown: lists, nested lists and checklists', () => {
  const nested = { type: 'bulletList', content: [
    { type: 'listItem', content: [p(t('one')), { type: 'orderedList', attrs: { start: 3 }, content: [
      { type: 'listItem', content: [p(t('three'))] },
      { type: 'listItem', content: [p(t('four')), p(t('more'))] },
    ] }] },
    { type: 'listItem', content: [p(t('two'))] },
  ] };
  assert.equal(md(nested), '- one\n  3. three\n  4. four\n\n     more\n- two');

  const tasks = { type: 'taskList', content: [
    { type: 'taskItem', attrs: { checked: true }, content: [p(t('done'))] },
    { type: 'taskItem', attrs: { checked: false }, content: [p(t('todo')), { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [p(t('inner'))] }] }] },
  ] };
  assert.equal(md(tasks), '- [x] done\n- [ ] todo\n  - [ ] inner');
});

test('markdown: quotes, code blocks, rules and hard breaks', () => {
  assert.equal(md({ type: 'blockquote', content: [p(t('Quoted')), p(t('twice', 'italic'))] }), '> Quoted\n>\n> *twice*');
  assert.equal(md({ type: 'codeBlock', attrs: { language: 'js' }, content: [t('a\n```\nb')] }), '````js\na\n```\nb\n````');
  assert.equal(md({ type: 'horizontalRule' }), '---');
  assert.equal(md(p(t('one'), { type: 'hardBreak' }, t('two'))), 'one  \ntwo');
});

test('markdown: tables, with an HTML fallback for merged cells', () => {
  const table = { type: 'table', content: [
    { type: 'tableRow', content: [cell('tableHeader', p(t('Name'))), cell('tableHeader', { type: 'paragraph', attrs: { textAlign: 'right' }, content: [t('Cost')] })] },
    { type: 'tableRow', content: [cell('tableCell', p(t('a|b'), { type: 'hardBreak' }, t('c'))), cell('tableCell', p(t('1', 'bold')), p(t('more')))] },
  ] };
  assert.equal(md(table), '| Name | Cost |\n| --- | ---: |\n| a\\|b<br>c | **1**<br>more |');

  const headless = { type: 'table', content: [{ type: 'tableRow', content: [cell('tableCell', p(t('a'))), cell('tableCell', p(t('b')))] }] };
  assert.equal(md(headless), '|  |  |\n| --- | --- |\n| a | b |');

  const merged = { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 2, rowspan: 1 }, content: [p(t('wide'))] }] }] };
  assert.match(md(merged), /<td colspan="2">/);
});

test('markdown: images and files link to the paths the caller provides', () => {
  const paths = { i1: 'attachments/chart 1.png', f1: 'attachments/report (final).pdf' };
  const resolve = ({ attachment }) => paths[attachment] ?? null;
  const out = docToMarkdown(doc(
    { type: 'secureImage', attrs: { attachment: 'i1', alt: 'Chart' } },
    { type: 'secureImage', attrs: { attachment: 'gone', alt: 'Lost' } },
    { type: 'fileAttachment', attrs: { attachment: 'f1', name: 'report (final).pdf', size: '40000' } },
  ), { image: resolve, file: resolve });
  assert.equal(out, '![Chart](attachments/chart%201.png)\n\n*Image unavailable*\n\n[report (final).pdf](attachments/report%20%28final%29.pdf) (39.1 KB)');
});

test('links: only web, mail and phone addresses are kept', () => {
  assert.equal(md(p(t('site', link('https://example.com/a (b)')))), '[site](https://example.com/a%20%28b%29)');
  assert.equal(md(p(t('evil', link('javascript:alert(1)')))), 'evil');
  assert.equal(html(p(t('evil', link('javascript:alert(1)')))), '<p>evil</p>');
  assert.equal(html(p(t('mail', link('mailto:a@example.com')))), '<p><a href="mailto:a@example.com" rel="noopener noreferrer">mail</a></p>');
});

test('html: text and attributes are escaped', () => {
  assert.equal(html(p(t('<script>alert("x")</script> & more'))), '<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; more</p>');
  const image = docToHtml(doc({ type: 'secureImage', attrs: { attachment: 'i', alt: '"><img src=x>' } }), { image: () => 'data:image/png;base64,AA==' });
  assert.equal(image, '<figure><img src="data:image/png;base64,AA==" alt="&quot;&gt;&lt;img src=x&gt;"></figure>');
});

test('html: colours come from the fixed palette and nothing else gets through', () => {
  assert.equal(html(p(t('hot', { type: 'highlight', attrs: { color: 'var(--hl-pink)' } }))), '<p><mark style="background-color: rgba(245, 140, 175, .4)">hot</mark></p>');
  assert.equal(html(p(t('red', { type: 'textStyle', attrs: { color: 'var(--tc-red)' } }))), '<p><span style="color: #b93226">red</span></p>');
  assert.equal(html(p(t('odd', { type: 'textStyle', attrs: { color: 'red;background:url(//x)' } }))), '<p>odd</p>');
});

test('html: text size is kept as a relative size, and only as one', () => {
  const sized = (fontSize, extra = {}) => html(p(t('big', { type: 'textStyle', attrs: { fontSize, ...extra } })));
  assert.equal(sized('1.25em'), '<p><span style="font-size: 1.25em">big</span></p>');
  assert.equal(sized('2em', { color: 'var(--tc-red)' }).includes('font-size: 2em'), true);
  assert.match(sized('2em', { color: 'var(--tc-red)' }), /style="color: [^;"]+; font-size: 2em"/);
  for (const bad of ['40px', '9em', '0.1em', '1em; position: fixed', 'calc(1em * 9)', 'expression(alert(1))']) {
    assert.equal(sized(bad), '<p>big</p>', bad);
  }
  assert.equal(md(p(t('big', { type: 'textStyle', attrs: { fontSize: '1.5em' } }))), 'big');
});

test('html: structure, alignment and direction', () => {
  assert.equal(html({ type: 'paragraph', attrs: { textAlign: 'center' }, content: [t('مرحبا')] }), '<p dir="rtl" style="text-align: center">مرحبا</p>');
  assert.equal(html(p()), '<p><br></p>');
  assert.equal(html({ type: 'heading', attrs: { level: 2 }, content: [t('Part')] }), '<h3>Part</h3>');
  assert.match(html({ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [p(t('done'))] }] }), /<li class="task is-done"><input type="checkbox" disabled checked>/);
  assert.match(html({ type: 'orderedList', attrs: { start: 4 }, content: [{ type: 'listItem', content: [p(t('four'))] }] }), /^<ol start="4">/);
});

test('html: direction follows the text, and is stated only where it changes', () => {
  const item = (...content) => ({ type: 'listItem', content });
  const list = { type: 'bulletList', content: [
    item(p(t('المجلدات تجمع الدفاتر'))),
    item(p(t('English inside')), { type: 'bulletList', content: [item(p(t('nested'))), item(p())] }),
    item({ type: 'codeBlock', content: [t('שלום = 1')] }),
  ] };
  assert.equal(html(list), [
    '<ul dir="rtl">',
    '<li><p>المجلدات تجمع الدفاتر</p></li>',
    '<li dir="ltr"><p>English inside</p>',
    '<ul>',
    '<li><p>nested</p></li>',
    '<li><p><br></p></li>',
    '</ul></li>',
    '<li><pre dir="ltr"><code>שלום = 1</code></pre></li>',
    '</ul>',
  ].join('\n'));
  assert.equal(html(p(t('123 → '), t('مرحبا'))), '<p dir="rtl">123 → مرحبا</p>');
  assert.equal(html(p(t('Sifr (صِفر)'))), '<p>Sifr (صِفر)</p>');
});

test('html: a file becomes a download link only when the caller provides one', () => {
  const node = { type: 'fileAttachment', attrs: { attachment: 'f', name: 'a.txt', size: '12' } };
  assert.match(docToHtml(doc(node), { file: () => 'data:application/octet-stream;base64,AA==' }), /^<a class="file" href="data:application\/octet-stream;base64,AA==" download="a.txt">/);
  assert.match(docToHtml(doc(node)), /^<div class="file">/);
});
