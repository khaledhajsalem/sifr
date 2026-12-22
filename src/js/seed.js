// Sample content for a new vault. It goes through exactly the same encryption path
// as anything typed by hand.

import { utf8 } from './util.js';

const HOUR = 3600000, DAY = 24 * HOUR;

const ARTWORK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 360">
  <defs>
    <radialGradient id="g" cx="50%" cy="50%" r="60%"><stop offset="0" stop-color="#2a2417"/><stop offset="1" stop-color="#121210"/></radialGradient>
    <pattern id="p" width="60" height="52" patternUnits="userSpaceOnUse">
      <path d="M0 0h60M0 52h60M0 0l30 52 30-52" fill="none" stroke="#e2ae5a" stroke-opacity=".16"/>
      <circle cx="0" cy="0" r="2" fill="#ece7dc" fill-opacity=".5"/><circle cx="60" cy="0" r="2" fill="#ece7dc" fill-opacity=".5"/>
      <circle cx="30" cy="52" r="2" fill="#ece7dc" fill-opacity=".5"/>
    </pattern>
  </defs>
  <rect width="960" height="360" fill="url(#g)"/><rect width="960" height="360" fill="url(#p)"/>
  <circle cx="480" cy="180" r="118" fill="#121210" stroke="#e2ae5a" stroke-opacity=".35"/>
  <g transform="translate(480 180) scale(6.200) translate(-16 -16)">
    <path fill="#ece7dc" fill-rule="evenodd" d="M4 16a12 12 0 1 0 24 0a12 12 0 1 0-24 0zM8.100 15.400a8.800 8.800 0 1 0 17.600 0a8.800 8.800 0 1 0-17.600 0z"/>
    <path fill="#e2ae5a" d="M16.900 11.900l3.500 3.500-3.500 3.500-3.500-3.500z"/>
  </g>
</svg>`;

const FORMAT_NOTES = `SIFR VAULT FORMAT 1
===================

A vault is one SQLite database.

  vault(k, v)                 the public header: KDF parameters, public key,
                              identity seed sealed under the password and under
                              the recovery key, vault-key capsule
  items(id, wk, head, body)   one row per folder, notebook, note and attachment

  id     random 128-bit identifier
  wk     the item's own 256-bit key, wrapped under the vault key
  head   AES-256-GCM( item key, metadata JSON )
  body   AES-256-GCM( item key, note document or file bytes )

Every ciphertext is bound to its row id and column, so rows and fields
cannot be swapped without detection.
`;

export async function seedVault(vault, htmlToDoc) {
  const now = Date.now();
  const personal = await vault.createFolder('Personal');
  const work = await vault.createFolder('Work');
  const start = await vault.createNotebook('Getting started', null, 'amber');
  const journal = await vault.createNotebook('Journal', personal, 'rose');
  const reading = await vault.createNotebook('Reading', personal, 'violet');
  const projects = await vault.createNotebook('Projects', work, 'blue');
  const meetings = await vault.createNotebook('Meetings', work, 'teal');

  const add = async (notebook, title, age, build, extra = {}) => {
    const id = await vault.createNote(notebook, { title, created: now - age - DAY, updated: now - age, ...extra });
    const html = typeof build === 'function' ? await build(id) : build;
    await vault.saveNote(id, { title, doc: htmlToDoc(html) });
    await vault.patch(id, { updated: now - age });
    return id;
  };

  await add(null, 'Old draft', 9 * DAY, `<p>Notes you delete wait here until you empty the trash. Restore this one or remove it for good.</p>`, { trashed: now - 2 * DAY });

  await add(reading, 'Reading list', 6 * DAY, `
    <p>Books queued for the winter, roughly in order.</p>
    <table>
      <tr><th>Title</th><th>Author</th><th>Status</th></tr>
      <tr><td>The Code Book</td><td>Simon Singh</td><td><mark data-color="var(--hl-green)">Finished</mark></td></tr>
      <tr><td>Cryptonomicon</td><td>Neal Stephenson</td><td><mark data-color="var(--hl-yellow)">Reading</mark></td></tr>
      <tr><td>The Pragmatic Programmer</td><td>Hunt &amp; Thomas</td><td>Next</td></tr>
      <tr><td>A Pattern Language</td><td>Christopher Alexander</td><td>Someday</td></tr>
    </table>
    <blockquote><p>“A reader lives a thousand lives before he dies.” George R. R. Martin</p></blockquote>`);

  await add(journal, 'A quiet Sunday', 3 * DAY, `
    <p>Slow morning. Coffee on the balcony, the city still half asleep.</p>
    <p>Three things worth keeping from this week:</p>
    <ol>
      <li><p>Shipping something small beats planning something big.</p></li>
      <li><p>Long walks fix more bugs than long nights.</p></li>
      <li><p>Write things down <em>the same day</em>. Memory edits itself.</p></li>
    </ol>
    <p>Tomorrow: call home, finish the roadmap, book the train.</p>`);

  await add(meetings, 'Weekly sync · 18 December', 2 * DAY, `
    <h2>Agenda</h2>
    <ul><li><p>Desktop build status</p></li><li><p>Sync protocol review</p></li><li><p>Beta invitations</p></li></ul>
    <h2>Decisions</h2>
    <ul>
      <li><p>Ship the <strong>portable build first</strong>, installer second.</p></li>
      <li><p>Keep the vault as a single file so it can live on a USB stick.</p></li>
    </ul>
    <h2>Actions</h2>
    <ul data-type="taskList">
      <li data-type="taskItem" data-checked="true"><p>Share the storage schema with the team</p></li>
      <li data-type="taskItem" data-checked="false"><p>Benchmark unlock time with 10,000 notes</p></li>
      <li data-type="taskItem" data-checked="false"><p>Draft the beta announcement</p></li>
    </ul>`);

  await add(projects, 'Launch plan', 26 * HOUR, `
    <p>Everything needed to take Sifr from a first demo to an app people trust with their notes.</p>
    <h2>Milestones</h2>
    <table>
      <tr><th>Milestone</th><th>Scope</th><th>Target</th><th>State</th></tr>
      <tr><td>Demo</td><td>Editor, vault, encryption in the browser</td><td>December</td><td><mark data-color="var(--hl-green)">Done</mark></td></tr>
      <tr><td>Desktop app</td><td>Native window, native SQLite file, auto-lock</td><td>December</td><td><mark data-color="var(--hl-green)">Done</mark></td></tr>
      <tr><td>Portable build</td><td>Single folder, runs from removable media</td><td>December</td><td><mark data-color="var(--hl-green)">Done</mark></td></tr>
      <tr><td>Security review</td><td>Independent audit of the key hierarchy and file format</td><td>Winter</td><td><mark data-color="var(--hl-yellow)">Next</mark></td></tr>
      <tr><td>Encrypted sync</td><td>Device enrolment with hybrid key encapsulation</td><td>Spring</td><td>Planned</td></tr>
    </table>
    <h2>Open questions</h2>
    <ul data-type="taskList">
      <li data-type="taskItem" data-checked="true"><p>Which key-derivation parameters on low-memory machines?</p></li>
      <li data-type="taskItem" data-checked="true"><p>Recovery: a printable key, sealed separately from the password</p></li>
      <li data-type="taskItem" data-checked="false"><p>Biometric unlock through the OS keychain</p></li>
    </ul>`, { fav: true });

  await add(start, 'Formatting showcase', 5 * HOUR, `
    <p>Everything a serious note needs, with keyboard shortcuts and Markdown-style typing for all of it.</p>
    <h2>Text</h2>
    <p><strong>Bold</strong>, <em>italic</em>, <u>underline</u>, <s>strikethrough</s>, <code>inline code</code>,
      <mark data-color="var(--hl-yellow)">highlights</mark> in <mark data-color="var(--hl-blue)">several</mark> <mark data-color="var(--hl-pink)">colours</mark>,
      <span style="color: var(--tc-red)">coloured</span> <span style="color: var(--tc-blue)">text</span>, and
      <a href="https://csrc.nist.gov/pubs/fips/203/final">links</a>. Formulas too: E = mc<sup>2</sup>, H<sub>2</sub>O.</p>
    <h2>Lists</h2>
    <ul><li><p>Bulleted lists</p><ul><li><p>with nesting</p></li></ul></li></ul>
    <ol><li><p>Numbered lists</p></li><li><p>that keep count for you</p></li></ol>
    <ul data-type="taskList">
      <li data-type="taskItem" data-checked="true"><p>Checklists you can tick</p></li>
      <li data-type="taskItem" data-checked="false"><p>Type <code>[ ]</code> and a space to start one</p></li>
    </ul>
    <h2>Tables</h2>
    <p>Click inside a table to add, remove or merge rows and columns. Drag a column edge to resize.</p>
    <table>
      <tr><th>Type this</th><th>To get</th><th>Shortcut</th></tr>
      <tr><td><code>#</code> then space</td><td>Heading 1</td><td>Ctrl + Alt + 1</td></tr>
      <tr><td><code>-</code> then space</td><td>Bulleted list</td><td>Ctrl + Shift + 8</td></tr>
      <tr><td><code>&gt;</code> then space</td><td>Quote</td><td>Ctrl + Shift + B</td></tr>
      <tr><td><code>\`\`\`</code> then space</td><td>Code block</td><td>Ctrl + Alt + C</td></tr>
    </table>
    <h2>Quotes and code</h2>
    <blockquote><p>Privacy is not about having something to hide. It is about having something to protect.</p></blockquote>
    <pre><code>const sealed = await seal(itemKey, note);   // AES-256-GCM
await db.update(id, sealed);                // only ciphertext is stored</code></pre>
    <hr>
    <p style="text-align: center"><em>Paragraphs can be centred or right-aligned as well.</em></p>`);

  await add(start, 'How your notes are protected', 2 * HOUR, async (id) => {
    const bytes = utf8(FORMAT_NOTES);
    const file = await vault.addAttachment(id, { name: 'vault-format.txt', mime: 'text/plain', bytes });
    return `
    <p>Sifr encrypts on this device, before anything is written to disk. The database holds ciphertext only: no titles, no notebook names, no dates.</p>
    <h2>The key chain</h2>
    <ol>
      <li><p>Your <strong>master password</strong> is stretched with Argon2id into a key that exists only in memory.</p></li>
      <li><p>That key opens your <strong>identity</strong>: an ML-KEM-1024 and X25519 key pair.</p></li>
      <li><p>The identity decapsulates the <strong>vault key</strong>.</p></li>
      <li><p>The vault key opens a <strong>separate random key for every item</strong>.</p></li>
    </ol>
    <p>Your <strong>recovery key</strong> is a second, independent way to open the identity. It is 256 random bits, shown once and never stored, so only you can hold it.</p>
    <h2>Algorithms</h2>
    <table>
      <tr><th>Purpose</th><th>Algorithm</th><th>Strength</th></tr>
      <tr><td>Password stretching</td><td>Argon2id, 64 MiB, 3 passes</td><td>Memory-hard</td></tr>
      <tr><td>Key encapsulation</td><td>ML-KEM-1024 (FIPS 203) + X25519</td><td>NIST level 5, hybrid</td></tr>
      <tr><td>Recovery key</td><td>256 random bits, HKDF-SHA-512</td><td>256-bit</td></tr>
      <tr><td>Content encryption</td><td>AES-256-GCM</td><td>256-bit, authenticated</td></tr>
    </table>
    <blockquote><p>Hybrid means an attacker has to break <em>both</em> the post-quantum scheme and the classical one. A future quantum computer is not enough, and neither is a flaw found in either algorithm.</p></blockquote>
    <h2>See it for yourself</h2>
    <p>Open <strong>Vault security</strong> at the bottom of the sidebar to view this very note exactly as it is stored. The file format is described in the attachment below, which is itself encrypted.</p>
    <div data-file-attachment data-attachment="${file}" data-name="vault-format.txt" data-size="${bytes.length}" data-mime="text/plain"></div>`;
  });

  await add(start, 'Welcome to Sifr', 4 * 60000, async (id) => {
    const bytes = utf8(ARTWORK);
    const image = await vault.addAttachment(id, { name: 'sifr.svg', mime: 'image/svg+xml', bytes });
    return `
    <p>A private place to think. Everything you write here is encrypted on your device with <mark data-color="var(--hl-yellow)">hybrid post-quantum cryptography</mark> before it is saved.</p>
    <img data-attachment="${image}" alt="Sifr">
    <blockquote><p><strong>Sifr</strong> (صِفر) is the Arabic word for zero. Carried into medieval Latin as <em>cifra</em>, it gave English both “zero” and “cipher”.</p></blockquote>
    <h2>Find your way around</h2>
    <ul>
      <li><p><strong>Folders</strong> group notebooks. <strong>Notebooks</strong> hold notes. Drag a note onto a notebook to move it.</p></li>
      <li><p>Right-click anything in the sidebar or the note list for more actions.</p></li>
      <li><p>Search looks through the full text of every note, on this device only.</p></li>
    </ul>
    <h2>Try it</h2>
    <ul data-type="taskList">
      <li data-type="taskItem" data-checked="true"><p>Create your vault</p></li>
      <li data-type="taskItem" data-checked="false"><p>Put your recovery key somewhere safe and offline</p></li>
      <li data-type="taskItem" data-checked="false"><p>Write a note and insert a table from the toolbar</p></li>
      <li data-type="taskItem" data-checked="false"><p>Paste or drop an image straight into the page</p></li>
      <li data-type="taskItem" data-checked="false"><p>Attach a file with the paperclip</p></li>
      <li data-type="taskItem" data-checked="false"><p>Lock the vault, then unlock it again</p></li>
    </ul>
    <blockquote><p>The image above and every attachment are stored as encrypted items, each with its own key.</p></blockquote>`;
  }, { pinned: true, fav: true });
}
