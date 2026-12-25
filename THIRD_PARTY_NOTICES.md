# Third-party notices

Sifr is licensed under GPL-3.0-or-later. It includes or is built with the works below, each
under its own licence. Their licence texts ship with the corresponding packages; the notices
for code bundled into the app are also collected at build time in
`src/vendor/*.LEGAL.txt`.

## Bundled into the app

| Component | Used for | Licence |
| --- | --- | --- |
| [@noble/post-quantum](https://github.com/paulmillr/noble-post-quantum) | ML-KEM-1024, hybrid KEM combiner | MIT |
| [@noble/curves](https://github.com/paulmillr/noble-curves) | X25519 | MIT |
| [@noble/hashes](https://github.com/paulmillr/noble-hashes) | SHA-2, SHA-3, SHAKE | MIT |
| [hash-wasm](https://github.com/Daninet/hash-wasm) | Argon2id | MIT |
| [TipTap](https://github.com/ueberdosis/tiptap) | Editor | MIT |
| [ProseMirror](https://github.com/ProseMirror) | Editor core | MIT |
| [sql.js](https://github.com/sql-js/sql.js) | SQLite in the browser build | MIT |
| [SQLite](https://sqlite.org) | Vault storage | Public domain |
| [Tauri](https://github.com/tauri-apps/tauri) and its dialog, opener and single-instance plugins | Desktop shell | MIT or Apache-2.0 |
| [rusqlite](https://github.com/rusqlite/rusqlite) | SQLite bindings | MIT |
| [serde](https://github.com/serde-rs/serde), [serde_json](https://github.com/serde-rs/json) | Serialisation | MIT or Apache-2.0 |
| [webview2-com](https://github.com/wravery/webview2-rs), [windows-core](https://github.com/microsoft/windows-rs) | PDF export on Windows | MIT; MIT or Apache-2.0 |

The complete list of Rust and npm dependencies, with exact versions, is in `src-tauri/Cargo.lock`
and `package-lock.json`.

## Fonts

| Typeface | Licence |
| --- | --- |
| [Inter](https://github.com/rsms/inter) | SIL Open Font License 1.1 |
| [Newsreader](https://github.com/productiontype/Newsreader) | SIL Open Font License 1.1 |
| [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) | SIL Open Font License 1.1 |
| [Noto Sans Arabic](https://github.com/notofonts/arabic) | SIL Open Font License 1.1 |
| [Noto Naskh Arabic](https://github.com/notofonts/arabic) | SIL Open Font License 1.1 |
| [IBM Plex Sans Arabic](https://github.com/IBM/plex) | SIL Open Font License 1.1 |

Fonts are packaged through [Fontsource](https://fontsource.org).

## Build tools

[esbuild](https://github.com/evanw/esbuild) (MIT) bundles the third-party JavaScript.
The [Tauri CLI](https://github.com/tauri-apps/tauri) (MIT or Apache-2.0) builds the desktop app.
