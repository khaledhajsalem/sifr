# Contributing to Sifr

Thank you for considering a contribution. Sifr is a small project with a narrow purpose:
a private notebook that people can trust. Changes that serve that purpose are welcome, whether
they are bug reports, fixes, translations, documentation or new features.

**Security problems are reported privately.** Please follow [SECURITY.md](SECURITY.md) and do
not open a public issue for them.

## Ways to help

- **Report a bug.** Say what you did, what you expected and what happened, with the version
  and your operating system. Never attach a real vault file or paste real note content.
- **Test on macOS or Linux.** The app is developed on Windows. Reports from other platforms,
  good or bad, are especially useful.
- **Review the cryptography.** [docs/cryptography.md](docs/cryptography.md) describes the
  design. Criticism is welcome.
- **Propose a feature.** Open an issue before writing a large change, so the approach can be
  agreed first.

## Setting up

You need Node.js 22+, Rust 1.94+ and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.

```sh
npm install      # installs dependencies and builds src/vendor
npm run dev      # desktop app with live reload
npm run web      # the same interface in a browser, at http://localhost:4173
npm test         # unit tests
npm run test:e2e # browser tests; needs Chrome, Chromium or Edge (or set CHROME_PATH)
```

`src/vendor` is generated from `node_modules` by `scripts/build-vendor.mjs` and is not
committed. Run `npm run vendor` after changing a dependency or anything in
`scripts/vendor-src`.

## How the code is organised

The interface in `src/` is plain ES modules with no framework and no build step: what you
edit is what runs. The desktop shell in `src-tauri/` is deliberately thin. The README has a
map of the main files.

A few rules keep the app trustworthy. Please keep to them:

1. **Plaintext never reaches storage.** Everything written through `src/js/storage/` is
   ciphertext. New metadata about an item goes inside its encrypted `head`, never into a new
   database column.
2. **Keys stay in `crypto.js` and `vault.js`.** Other modules ask the vault to do things; they
   do not handle key material.
3. **The Rust side never sees secrets.** No passwords, keys or decrypted content cross the
   IPC boundary, except content the user has explicitly chosen to save as a file.
4. **No network.** The app makes no requests. Do not add remote fonts, scripts, analytics,
   update checks or links that load inside the app.
5. **No `innerHTML` with user content.** Build DOM with the `h()` helper, which inserts text as
   text. Markup generated for export goes through the escaping in `convert.js`.
6. **A change to the vault format** needs a new `format` number, a migration, and an update
   to `docs/cryptography.md` in the same pull request.

## Style

- JavaScript: modern syntax, two-space indentation, single quotes, semicolons. Small modules
  with a comment at the top saying what the module is for. Comments explain *why*.
- Rust: `cargo fmt` and no `cargo clippy` warnings.
- Interface text: plain, short, sentence case. Say what happened and what the person can do.
- Keep dependencies few. A new runtime dependency needs a reason in the pull request.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Make the change, with tests where the behaviour can be tested (`tests/` uses `node --test`).
   Anything that touches saving, loading or deleting needs a test for what happens when
   storage fails; `tests/e2e/reliability.e2e.mjs` shows how to inject a failure.
3. Run `npm test` and `npm run test:e2e`, and `cargo fmt --check`, `cargo clippy` and
   `cargo test` in `src-tauri` if you touched Rust.
4. Try the change in the running app, in both themes if it is visual.
5. Open the pull request and describe what changed and why. Screenshots help for anything visible.

By contributing, you agree that your contribution is licensed under the project's licence,
GPL-3.0-or-later.

## Conduct

Be kind and assume good faith. Disagree about ideas, not people. Harassment and personal
attacks are not accepted here. This project follows the spirit of the
[Contributor Covenant](https://www.contributor-covenant.org/version/2/1/code_of_conduct/);
if someone's behaviour is a problem, contact the maintainer through their GitHub profile.
