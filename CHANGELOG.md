# Changelog

All notable changes to Sifr are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Deleting a vault now asks for its master password instead of a plain confirmation, both
  from the vault panel and from the lock screen. In the browser build, the same applies to
  replacing the stored vault with a vault file.

## [0.1.0]

First public version.

### Added

- Encrypted vault, format 1: Argon2id, ML-KEM-1024 combined with X25519, AES-256-GCM with a
  separate key for every item. Titles, names, dates and attachments are encrypted along with
  note text.
- Recovery key, shown once when a vault is created, for resetting a forgotten password.
- Change of master password and issue of a new recovery key, without re-encrypting notes.
- Folders, notebooks and notes, with favourites, pinning, trash, drag-and-drop filing and
  full-text search on the device.
- Rich-text editor: headings, text styles, highlights and colour, links, lists and
  checklists, quotes, code blocks, tables, images and file attachments.
- Per-block writing direction, so Arabic and other right-to-left scripts mix with
  left-to-right text in one note.
- Export of a note as PDF, self-contained HTML, or Markdown (zipped with its attachments).
- Export and opening of vault files; the same file works in the desktop app and the browser
  build.
- Desktop app built with Tauri 2: native SQLite vault file, native dialogs, single instance,
  portable mode.
- Dark and light themes, auto-lock, focus mode and a panel that shows the stored ciphertext
  of any note.

[Unreleased]: https://github.com/khaledhajsalem/sifr/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/khaledhajsalem/sifr/releases/tag/v0.1.0
