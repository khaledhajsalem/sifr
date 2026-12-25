// Rebuilds everything in src/vendor from node_modules.  Run:  npm run vendor
// The app itself has no build step - only third-party code is bundled, so the
// whole thing works offline with zero network requests.
import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'src', 'vendor');
await mkdir(join(out, 'fonts'), { recursive: true });

const common = { bundle: true, format: 'esm', minify: true, target: 'es2022', legalComments: 'linked', logLevel: 'info' };
await build({ ...common, entryPoints: [join(root, 'scripts/vendor-src/crypto.js')], outfile: join(out, 'crypto.bundle.js') });
await build({ ...common, entryPoints: [join(root, 'scripts/vendor-src/editor.js')], outfile: join(out, 'editor.bundle.js') });

const nm = (...p) => join(root, 'node_modules', ...p);
const copies = [
  [nm('sql.js/dist/sql-wasm.js'), 'sql-wasm.js'],
  [nm('sql.js/dist/sql-wasm.wasm'), 'sql-wasm.wasm'],
  [nm('@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'), 'fonts/inter.woff2'],
  [nm('@fontsource-variable/inter/files/inter-latin-wght-italic.woff2'), 'fonts/inter-italic.woff2'],
  [nm('@fontsource-variable/newsreader/files/newsreader-latin-opsz-normal.woff2'), 'fonts/newsreader.woff2'],
  [nm('@fontsource-variable/newsreader/files/newsreader-latin-opsz-italic.woff2'), 'fonts/newsreader-italic.woff2'],
  [nm('@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2'), 'fonts/jetbrains-mono.woff2'],
  [nm('@fontsource-variable/noto-sans-arabic/files/noto-sans-arabic-arabic-wght-normal.woff2'), 'fonts/noto-sans-arabic.woff2'],
  [nm('@fontsource-variable/noto-naskh-arabic/files/noto-naskh-arabic-arabic-wght-normal.woff2'), 'fonts/noto-naskh-arabic.woff2'],
  // IBM Plex Sans Arabic has no variable build, so one file per weight.
  ...[400, 500, 600, 700].map((weight) => [
    nm(`@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-${weight}-normal.woff2`),
    `fonts/ibm-plex-sans-arabic-${weight}.woff2`,
  ]),
];
for (const [from, to] of copies) await copyFile(from, join(out, to));
console.log('src/vendor ready');
