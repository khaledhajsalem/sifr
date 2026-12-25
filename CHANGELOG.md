# Changelog

All notable changes to Sifr are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- A note that cannot be read or decrypted no longer opens as an empty, editable note.
  Typing in that empty editor used to overwrite the stored note. The note is now left
  untouched and the pane offers to try again.
- "Encrypted & saved" now appears only once the note has reached storage. In the browser
  build a failed write to IndexedDB was logged and otherwise ignored; it is now shown,
  kept pending and retried.
- A stored vault that cannot be opened (unreadable storage, a damaged file) is no longer
  treated as "no vault yet". The create screen there could lead to writing a new vault over
  the old one in the browser build. There is now a separate screen that changes nothing,
  with a way to save the stored data as it is.
- Edits made in the last moment before closing are no longer lost: the desktop app waits
  for them to be written before the window closes, and the browser build asks before
  leaving while a write is outstanding.
- Exporting the vault over an existing file no longer deletes that file first. The copy is
  written beside it, verified, and only then takes its place.
- Exporting a note now says when an attachment could not be read, and asks whether to
  export without it, instead of leaving it out silently.
- Errors from the desktop back end are shown with their message instead of "undefined".

### Added

- Text size for a selection: small, large, extra large and huge, from the toolbar. Sizes
  are relative, so they follow the heading or display size around them, and they are kept
  in HTML and PDF exports.
- Display settings in the note header (**Aa**): the size of note text, from 80% to 180%,
  and the Arabic typeface. On the desktop, <kbd>Ctrl</kbd> <kbd>+</kbd>, <kbd>-</kbd> and
  <kbd>0</kbd> change the size too.
- IBM Plex Sans Arabic as a second Arabic typeface, next to Noto.
- Browser tests that inject storage failures, and storage tests for the desktop back end,
  both run in CI.

### Changed

- "View stored ciphertext" in a note's menu is now "View encrypted data" and opens a
  dialog for that note alone. It used to open the vault panel, where the password actions
  made it look as if a note had a password of its own.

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
