# Cryptography and vault format

This document describes vault format **1**: what is encrypted, with which keys, and how the
result is stored. It is written so that someone else could review the design or write a
compatible reader. The code it describes is in [`src/js/crypto.js`](../src/js/crypto.js).

Sifr's design has not been independently audited. See [SECURITY.md](../SECURITY.md) for the
threat model and the known limitations.

## Goals

1. A copy of the vault is useless without the password or the recovery key.
2. Nothing about an item is readable from the file: not its text, title, type, parent or dates.
3. Recorded vaults stay confidential if large quantum computers arrive, and also if one of
   the two key-agreement algorithms turns out to be flawed.
4. Changing the password is instant, whatever the size of the vault.
5. The format leaves room for more than one way in (a recovery key today; other devices
   or shared access later) without re-encrypting items.

## Primitives

| Purpose | Primitive | Implementation |
| --- | --- | --- |
| Password hashing | Argon2id, 64 MiB memory, 3 iterations, parallelism 1, 32-byte output | hash-wasm (WebAssembly) |
| Post-quantum KEM | ML-KEM-1024 (FIPS 203) | @noble/post-quantum |
| Classical KEM | X25519 | @noble/curves |
| KEM combiner | HKDF-SHA-512 over both shared secrets, ciphertexts and public keys | @noble/post-quantum |
| Seed expansion | SHAKE256 | @noble/hashes |
| Authenticated encryption | AES-256-GCM, 96-bit nonce, 128-bit tag | WebCrypto |
| Recovery-key derivation | HKDF-SHA-512 | WebCrypto |
| Fingerprints and key ids | SHA3-256 | @noble/hashes |
| Randomness | `crypto.getRandomValues` | WebCrypto |

## Key hierarchy

```
master password ──Argon2id(salt)──▶ key-encryption key ─────┐
                                                             ├─ AES-GCM opens ─▶ identity seed (32 bytes)
recovery key ──HKDF-SHA-512(salt)──▶ recovery wrap key ─────┘         │
                                                                       │ SHAKE256 expands to
                                                                       ▼
                                                 ML-KEM-1024 key pair + X25519 key pair
                                                                       │
capsule (hybrid KEM ciphertext, stored in the header) ── decapsulate ──┤
                                                                       ▼
                                                     shared secret (32 bytes)
                                                                       │ AES-GCM opens
                                                                       ▼
                                                              vault key (32 bytes)
                                                                       │ AES-GCM opens, per item
                                                                       ▼
                                                               item key (32 bytes)
                                                                       │ AES-GCM opens
                                                                       ▼
                                                        item head (metadata) and body (content)
```

### Identity seed

A vault has one 32-byte random seed. SHAKE256 expands it into the secret keys of both KEMs,
so the 32 bytes are the only long-term secret. The seed is stored twice in the header, sealed
under two independent keys:

- the **key-encryption key**, derived from the master password with Argon2id and a random
  16-byte salt. The password is normalised with Unicode NFKC first.
- the **recovery wrap key**, derived with HKDF-SHA-512 from the recovery key and its own
  random 16-byte salt. The recovery key is 256 bits of randomness, so a slow hash would add
  nothing.

Changing the password, recovering with the recovery key, and issuing a new recovery key each
re-seal the seed under a new key with a new salt. The seed, the vault key and every item stay
as they are. This is what makes those operations instant; its cost is discussed under
[Limitations](#limitations).

### Hybrid key encapsulation

The public key is the concatenation of an ML-KEM-1024 public key and an X25519 public key
(1,600 bytes). Encapsulating to it yields a 1,600-byte ciphertext (the *capsule*) and a
32-byte shared secret computed as

```
prk    = HKDF-Extract(SHA-512, salt = zeros,
                      ikm = "hybrid_prk" ‖ ss_mlkem ‖ ss_x25519 ‖ ct_mlkem ‖ pk_mlkem ‖ ct_x25519 ‖ pk_x25519 ‖ label)
secret = HKDF-Expand(SHA-512, prk, info = 0x0020 ‖ "shared_secret", 32 bytes)
label  = "Sifr-v1-KEM(ML-KEM-1024,X25519)-XOF(SHAKE256)-KDF(HKDF-SHA-512)"
```

This is the "KitchenSink" combiner of @noble/post-quantum, which follows the CFRG hybrid-KEM
drafts. Because both shared secrets, both ciphertexts and both public keys are hashed, the
result stays secret as long as **either** ML-KEM-1024 or X25519 holds.

The shared secret is used once, as an AES-256-GCM key that seals the random 32-byte **vault
key**.

Why a KEM at all, when the vault is opened with a password? Because it separates "who may
open the vault" from "what the vault is encrypted with". Giving another device or another
person access later means encapsulating the vault key to their public key, without touching a
single item, and anything encrypted to the public key today is already protected by the
post-quantum scheme.

### Items

Every note, notebook, folder and attachment is an *item* with a random 128-bit id and its own
random 256-bit key. The item key is stored wrapped under the vault key. Compromising one item
key exposes one item.

An item has two encrypted fields:

- **head**: a small JSON object with everything the app needs to list the item (its type,
  title or name, parent, timestamps, flags, an excerpt, and for attachments the file name,
  media type and size)
- **body**: the note's document, or the attachment's bytes. Folders and notebooks have none.

### Authenticated encryption and binding

Every ciphertext is `nonce (12 random bytes) ‖ AES-256-GCM ciphertext ‖ tag (16 bytes)`.

Each encryption passes *associated data* that names what the ciphertext is, so a ciphertext
that is moved somewhere else fails to open. The associated data is the UTF-8 encoding of the
parts below joined by a zero byte, always starting with the domain string `sifr/v1`:

| Ciphertext | Associated data parts |
| --- | --- |
| Seed sealed under the password | `identity`, hex(SHA3-256(public key)) |
| Seed sealed under the recovery key | `recovery`, hex(SHA3-256(public key)) |
| Vault key | `vault-key` |
| Item key | item id, `key` |
| Item head | item id, `head` |
| Item body | item id, `body` |

On unlock, the key pair is derived again from the seed and its public key is compared with
the one in the header. A header whose public key was swapped is rejected.

Nonces are random. With 96-bit nonces, the usual guidance is to stay below 2³² encryptions
per key. Item keys encrypt one item's saves and the vault key wraps item keys, so both stay
many orders of magnitude below that bound in any realistic use.

### Recovery key

32 random bytes, written in Crockford base32 as 52 characters in 13 groups of four, for
example `4ESB-33X3-JQFW-…`. The alphabet has no `I`, `L`, `O` or `U`; when a key is typed in,
`O` is read as `0` and `I` or `L` as `1`, and case, spaces and dashes are ignored.

The key is shown once, when the vault is created or when a new key is issued. It is never
stored.

## Vault file

A vault is a SQLite database with two tables. The desktop app keeps it as a file
(`vault.sifr`); the browser build keeps the same bytes in IndexedDB. Files are interchangeable
between the two.

```sql
CREATE TABLE vault (k TEXT PRIMARY KEY, v BLOB NOT NULL);
CREATE TABLE items (id TEXT PRIMARY KEY, wk BLOB NOT NULL, head BLOB NOT NULL, body BLOB);
```

`items` holds one row per item: the id (32 hex characters), the wrapped item key, the
encrypted head and the encrypted body. Nothing else. There are no plaintext columns, indexes
or timestamps.

`vault` holds one row, `header`: a JSON object that is public by design.

```jsonc
{
  "app": "sifr",
  "format": 1,
  "created": 1798000000000,            // milliseconds since the Unix epoch
  "kem": "ML-KEM-1024+X25519",
  "aead": "AES-256-GCM",
  "publicKey": "…",                    // base64, 1,600 bytes
  "kdf": { "alg": "argon2id", "memoryKiB": 65536, "iterations": 3, "parallelism": 1, "salt": "…" },
  "sealedSeed": "…",                   // seed under the password-derived key
  "recovery": { "salt": "…", "sealedSeed": "…" },   // seed under the recovery-key-derived key
  "capsule": "…",                      // hybrid KEM ciphertext, 1,600 bytes
  "sealedVaultKey": "…"                // vault key under the KEM shared secret
}
```

Binary values are base64. The Argon2id parameters are stored with the vault, so they can be
raised in a later version without breaking existing vaults.

### Opening a vault

1. Read the header. Refuse it unless `app`, `format` and `kem` are the expected values.
2. Derive the key-encryption key from the password with the stored Argon2id parameters and
   open `sealedSeed`. A failure here means the password is wrong.
3. Expand the seed into the key pair and check its public key against `publicKey`.
4. Decapsulate `capsule`, and with the shared secret open `sealedVaultKey`.
5. For each item, open its wrapped key with the vault key, then its head with the item key.
   Bodies are opened when a note or attachment is actually read.

## What stays in memory

AES keys are imported into WebCrypto as non-extractable keys, and the raw bytes they were
imported from are overwritten straight away. The seed is overwritten as soon as the vault key
has been recovered. Locking the vault drops every key and every decrypted item and clears
the interface.

JavaScript cannot guarantee that the runtime made no other copies, and the text of open
notes is necessarily in memory. This is defence in depth, not a guarantee.

## Limitations

- **No independent audit**, as said above.
- **Password change is not key rotation.** An attacker who has an *old copy* of the header
  and the *old* password can recover the seed, and the seed opens later versions of the vault
  too, because the vault key does not change. The same applies to a replaced recovery key.
  Rotating the seed and vault key (re-wrapping every item key, which is still cheap) is planned
  as a separate, explicit action.
- **No rollback protection.** A vault can be replaced by an older valid copy of itself
  without detection, and deleted rows are not noticed.
- **Sizes and counts are visible**: the number of items, the size of each ciphertext and the
  size of the file.
- **Search index.** Full-text search works on text decrypted in memory after unlock. Nothing
  searchable is stored.
- **Side channels** in the JavaScript and WebAssembly implementations (timing, memory
  access patterns) are outside what this design can control. They matter mainly to an
  attacker who can already run code on the device.

## Tests

`npm test` covers the properties this document claims: wrong passwords and recovery keys are
rejected, a password change keeps the vault key and retires the old password, a new recovery
key retires the old one, ciphertexts cannot be moved between items or fields, tampering is
detected, and a swapped public key or unknown format is refused.
