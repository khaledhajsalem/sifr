# Security

Sifr exists to keep notes private, so reports about its security are the most valuable
contributions it can receive.

## Reporting a vulnerability

Please **do not open a public issue** for a security problem.

Report it privately through GitHub:
**[Report a vulnerability](https://github.com/khaledhajsalem/sifr/security/advisories/new)**
(Security tab → Advisories → Report a vulnerability).

Include what you can of the following:

- what an attacker can do, and what they need to start with (the vault file, the unlocked
  app, a crafted note or vault, a malicious file to import)
- steps or a proof of concept
- the version or commit, and the platform

You can expect an acknowledgement within a week. Once a fix is ready, it is released
together with an advisory that credits you, unless you prefer otherwise. Please allow a
reasonable time for the fix before publishing details.

There is no bug bounty. The project is maintained by volunteers.

## Supported versions

Only the latest release receives security fixes.

## Status

**The design and the code have not been independently audited.** The cryptographic
primitives come from reviewed libraries (noble, hash-wasm, the browser's WebCrypto) and the
constructions are standard, but the way they are put together here has only been reviewed by
its author. Treat the claims below as design goals that are tested, not as certified facts.

## Threat model

### What Sifr is designed to protect against

Someone who obtains a copy of the vault, without the password or the recovery key. That
covers a lost or stolen laptop or USB stick, a backup or cloud-drive copy, and someone who
copies the file while the app is locked or closed. Such a person:

- cannot read note text, titles, notebook or folder names, dates, attachment names or
  attachment contents
- cannot tell which item is a note, a notebook, a folder or an attachment
- cannot move a ciphertext to another item or field, replace the public key, or change stored
  data without the change being detected when the vault is opened
- must run Argon2id (64 MiB, 3 passes) for every password guess
- would have to break **both** ML-KEM-1024 and X25519 to recover the vault key from the
  public part of the file, which is meant to keep recorded vaults safe from future quantum
  computers and from a flaw found later in either algorithm

### What it does not protect against

- **A compromised device.** Malware, a keylogger, a malicious browser extension (in the web
  build), or anyone with access to your unlocked session can read what you can read.
- **Memory while unlocked.** Keys are held as non-extractable WebCrypto keys and raw key
  bytes are overwritten after use, but JavaScript gives no control over copies made by the
  runtime, and decrypted notes are in memory while they are open. Lock the vault when you
  step away; auto-lock is on by default.
- **A weak password.** Argon2id slows guessing down; it cannot rescue a guessable password.
- **Losing both the password and the recovery key.** There is no back door and no reset.
  The data is gone.
- **Exported files.** A note exported to PDF, HTML or Markdown, and an attachment saved to
  disk, are ordinary unencrypted files.
- **Traffic analysis of the file itself.** The file reveals how many items exist, roughly
  how large each is, and when the file last changed.
- **Rollback and removal.** Someone who can write to the vault file can replace it with an
  older copy of itself, or delete whole items from it. Sifr detects altered items, not missing
  ones or a return to an earlier valid state.
- **Deleting the file from outside the app.** Sifr asks for the master password before it
  deletes a vault, which stops accidents and anyone who finds the app open or locked. It
  cannot stop someone who can reach the file itself from removing it. Keep a backup.
- **Operating-system traces.** Swap, hibernation files, crash dumps and file-system
  journals are outside the app's control. Use full-disk encryption as well.

### Known limitations of the current design

- **Changing the password does not re-encrypt the vault.** It re-seals the same identity seed
  under the new password, which is why it is instant. Someone who already holds an *old copy*
  of the vault file **and** knows the *old* password can still open that old copy, and the
  keys in it also open newer copies. The same holds for a replaced recovery key. If a
  password or recovery key may have leaked together with a copy of the file, create a new
  vault and move your notes into it. Full key rotation is planned.
- **No forward secrecy between versions of a note.** Each item keeps one key for its
  lifetime.
- **Deleted data.** The desktop app opens SQLite with `secure_delete`, which overwrites
  deleted records, but solid-state drives and copy-on-write file systems may retain old
  blocks. Attachments removed from a note are deleted with the note, not at the moment they
  are removed from the text.
- **The browser build** depends on the browser's storage, which other software on the
  machine and browser extensions with the right permissions can reach. Prefer the desktop
  app for anything that matters.

## How the app limits its own exposure

- A strict Content-Security-Policy: no remote scripts, styles, images or connections; no
  inline scripts. The app makes no network requests at all.
- All third-party code is bundled from pinned dependencies at build time.
- The desktop shell exposes a small set of commands. The web view never passes a
  file-system path: files are chosen through native dialogs opened by the Rust side.
- Links open in the system browser, never inside the app window, and only `http`, `https`,
  `mailto` and `tel` links are accepted.
- Exported HTML is generated from the note's structure with every value escaped, carries its
  own restrictive Content-Security-Policy, and contains no scripts.
- One instance at a time: a second launch focuses the first, so two processes never write
  the same vault.

The cryptographic design is documented in [docs/cryptography.md](docs/cryptography.md).
