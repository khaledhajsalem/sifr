<p align="center">
  <img src="src/assets/icon.svg" width="96" height="96" alt="Sifr logo">
</p>

<h1 align="center">Sifr · صِفر</h1>

<p align="center">
  Private notes, encrypted on your device with hybrid post-quantum cryptography.<br>
  Local first. No account. No server. One portable vault file.
</p>

<p align="center">
  <a href="https://github.com/khaledhajsalem/sifr/actions/workflows/ci.yml"><img src="https://github.com/khaledhajsalem/sifr/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--or--later-blue.svg" alt="License: GPL-3.0-or-later"></a>
  <img src="https://img.shields.io/badge/desktop-Tauri%202-24C8DB.svg" alt="Built with Tauri 2">
  <img src="https://img.shields.io/badge/status-early%20release%2C%20not%20audited-orange.svg" alt="Status: early release, not audited">
</p>

![Sifr with a note open](docs/screenshots/app-dark.png)

## The name

*Sifr* (صِفر, pronounced "sifr") is the Arabic word for **zero**. Medieval translators carried it
into Latin as *cifra*, and from there it became two English words: **zero** and **cipher**.

Both meanings describe the app. A cipher protects your notes, and zero is what anyone else
gets to know about them.

## What it does

**Write**

- Folders, notebooks and notes, with favourites, pinning, trash and drag-and-drop filing
- A rich editor: headings, bold, italic, underline, strikethrough, highlights and text colour,
  links, bulleted, numbered and check lists, quotes, code blocks, tables with merged cells,
  superscript and subscript, alignment, and five text sizes
- Markdown-style typing (`#`, `-`, `>`, `[ ]`, <code>```</code>) and the usual keyboard shortcuts
- Images and file attachments, pasted, dropped or picked
- Arabic and other right-to-left scripts: each paragraph, list and table takes its direction
  from its own text, so languages mix freely in one note
- A choice of Arabic typeface (Noto or IBM Plex Sans Arabic) and of how large note text is shown
- Full-text search that runs on your device
- Dark and light themes

**Protect**

- Everything is encrypted before it is stored: note text, titles, notebook and folder names,
  dates, file names and attachments
- Hybrid post-quantum key encapsulation (ML-KEM-1024 with X25519), AES-256-GCM, Argon2id
- A recovery key for a forgotten password, shown once and never stored
- Change the password or issue a new recovery key at any time
- Deleting a vault takes the master password, not only a click
- Auto-lock after inactivity

**Own**

- The vault is one SQLite file. Copy it, back it up, carry it on a USB stick.
- Portable mode keeps the program and its data in one folder
- Export a note as PDF, a self-contained HTML page, or Markdown
- Export or open whole vault files
- Works fully offline: the app makes no network requests

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/gate.png" alt="Creating a vault"></td>
    <td width="50%"><img src="docs/screenshots/security.png" alt="The vault security panel"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/arabic.png" alt="An Arabic note in the light theme"></td>
    <td><img src="docs/screenshots/export.png" alt="Exporting a note"></td>
  </tr>
</table>

## How your notes are protected

```mermaid
flowchart LR
  P[Master password] -- Argon2id --> K[Key-encryption key]
  R[Recovery key] -- HKDF-SHA-512 --> K2[Recovery wrap key]
  K -- opens --> S[Identity seed]
  K2 -- opens --> S
  S -- expands to --> I[ML-KEM-1024 + X25519 key pair]
  I -- decapsulates --> V[Vault key]
  V -- unwraps --> N[One key per item]
  N -- AES-256-GCM --> C[Item metadata and content]
```

| Step | Algorithm | Parameters |
| --- | --- | --- |
| Password hashing | Argon2id | 64 MiB, 3 passes, 16-byte random salt |
| Key encapsulation | ML-KEM-1024 (FIPS 203) combined with X25519 | Both must be broken to recover the key |
| Encryption | AES-256-GCM | Random 96-bit nonce; ciphertext bound to its item and field |
| Recovery key | 256 random bits | Crockford base32, 13 groups of 4 |

Every item (note, notebook, folder, attachment) has its own random 256-bit key. The database
holds only an opaque id and three ciphertexts per item, so even the number of notebooks or
the name of an attached file cannot be read from the file.

The design, the file format and their limits are described in
[docs/cryptography.md](docs/cryptography.md). The threat model is in [SECURITY.md](SECURITY.md).

> [!IMPORTANT]
> Sifr is a young project and its cryptographic design **has not been independently audited**.
> It builds on well-reviewed libraries and standard constructions, but until an audit happens,
> do not make it the only protection for information whose exposure would put someone at risk.

## Get Sifr

### Download

Installers are attached to each [release](https://github.com/khaledhajsalem/sifr/releases).
Windows is the platform the app is developed and tested on. macOS and Linux builds are
produced by the same code but have had little testing so far: reports are welcome.

### Build from source

You need [Node.js](https://nodejs.org) 22 or newer, [Rust](https://rustup.rs) 1.94 or newer,
and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.

```sh
git clone https://github.com/khaledhajsalem/sifr.git
cd sifr
npm install        # also bundles the third-party code into src/vendor
npm run dev        # run the desktop app with live reload
npm run build      # build the app and its installer into src-tauri/target/release
```

### Portable mode

Put an empty file named `portable` (or `portable.txt`) next to the Sifr executable. From then
on the vault, the settings and the web-view profile live in a `SifrData` folder beside the
program, and nothing is written elsewhere on the computer.

Without that file, the vault is `vault.sifr` in your user data folder
(`%APPDATA%\io.github.khaledhajsalem.sifr` on Windows). The path is shown under
**Vault security → Vault file**.

### Run in a browser

The interface is plain HTML, CSS and JavaScript modules with no build step, so it also runs in
a browser. It is handy for development and for trying the app.

```sh
npm install
npm run web        # http://localhost:4173
```

In a browser the vault is kept in that browser's IndexedDB instead of a file, and it uses the
same format: a vault exported from one opens in the other.

## Exporting a note

Open a note's menu (**⋯**) and choose **Export…**.

| Format | What you get |
| --- | --- |
| PDF | A typeset document with embedded fonts. The desktop app on Windows writes the file directly; elsewhere the print dialog opens with *Save as PDF*. |
| HTML | One file that opens in any browser, with images and attached files embedded in it. |
| Markdown | GitHub-flavoured Markdown. A note with images or attachments becomes a `.zip` holding the `.md` file and an `attachments` folder. |

Exported files are ordinary, unencrypted files. Sifr says so before it writes one.

## Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| New note | <kbd>Alt</kbd> <kbd>N</kbd> |
| Search | <kbd>Ctrl</kbd> <kbd>/</kbd> |
| Lock the vault | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>L</kbd> |
| Focus mode | <kbd>Ctrl</kbd> <kbd>\\</kbd> |
| Save now | <kbd>Ctrl</kbd> <kbd>S</kbd> |
| Larger, smaller, standard text (desktop) | <kbd>Ctrl</kbd> <kbd>+</kbd>, <kbd>-</kbd>, <kbd>0</kbd> |
| Add a link | <kbd>Ctrl</kbd> <kbd>K</kbd> |
| Heading 1, 2, 3 | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>1</kbd> … <kbd>3</kbd> |
| Bulleted, numbered, check list | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>8</kbd>, <kbd>7</kbd>, <kbd>9</kbd> |

On macOS, use <kbd>⌘</kbd> in place of <kbd>Ctrl</kbd>.

## How it is built

```
src/                 The whole interface: HTML, CSS and JavaScript modules, no framework
  js/crypto.js       Key hierarchy and encryption
  js/vault.js        Items, search and attachments on top of an encrypted store
  js/storage/        Where ciphertext goes: a SQLite file (desktop) or IndexedDB (browser)
  js/editor.js       The editor, built on TipTap and ProseMirror
  js/convert.js      Note to Markdown and HTML, for export
src-tauri/           The desktop shell, in Rust: SQLite, native dialogs, portable mode, PDF
scripts/             Bundling of third-party code; a small static server
tests/               Unit tests, and browser tests in tests/e2e (node --test)
docs/                Design notes and screenshots
```

All cryptography happens in the web view. The Rust side stores and returns ciphertext and
never sees a key, a password or a note. Third-party code is bundled at install time into
`src/vendor`, so the running app loads nothing from the network.

## Roadmap

- Independent security review
- Encrypted sync between devices
- Import from Markdown folders and other note apps
- Tags, note history and templates
- Mobile apps
- Interface translations, starting with Arabic

## Contributing

Bug reports, ideas and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
Please report security problems privately, as described in [SECURITY.md](SECURITY.md).

## Acknowledgements

Sifr stands on the work of others, in particular
[noble](https://paulmillr.com/noble/) (ML-KEM, X25519, SHA-3),
[hash-wasm](https://github.com/Daninet/hash-wasm) (Argon2id),
[TipTap](https://tiptap.dev) and [ProseMirror](https://prosemirror.net),
[Tauri](https://tauri.app), [SQLite](https://sqlite.org) through
[rusqlite](https://github.com/rusqlite/rusqlite) and [sql.js](https://sql.js.org),
and the Inter, Newsreader, JetBrains Mono and Noto Arabic typefaces.
Licences are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

Copyright © 2026 Khaled Salem.

Sifr is free software: you can redistribute it and/or modify it under the terms of the
[GNU General Public License](LICENSE) as published by the Free Software Foundation, either
version 3 of the License, or (at your option) any later version. It is distributed in the hope
that it will be useful, but **without any warranty**.
