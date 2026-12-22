// Sifr key hierarchy
// ------------------
//
//   password ──Argon2id──▶ KEK ───────────┐
//                                          ├─opens─▶ identity seed (32 bytes)
//   recovery key ──HKDF-SHA-512──▶ key ───┘            │ expands to ML-KEM-1024 + X25519 secret keys
//   vault-key capsule ──hybrid decapsulate─────────────┘──▶ shared secret ──opens──▶ vault key
//   vault key ──opens──▶ per-item key ──opens──▶ item head (metadata) and body (content)
//
// Every symmetric step is AES-256-GCM with a random 96-bit nonce and associated
// data that binds the ciphertext to the item id and field it belongs to.
// The hybrid KEM needs BOTH ML-KEM-1024 (FIPS 203) and X25519 to be broken, so the
// vault stays safe against a quantum attacker and against a flaw in either scheme.
// Adding a device or sharing later means encapsulating a key to another public key.
//
// The identity seed is sealed twice: once under the password, once under the
// recovery key. Changing the password or the recovery key re-seals the seed and
// touches nothing else, so it is instant however large the vault is.

import {
  ml_kem1024, createKitchenSink, _ecdhKem, x25519, sha512, shake256, sha3_256, argon2id,
} from '../vendor/crypto.bundle.js';
import { utf8, concat, randomBytes, toB64, fromB64, toHex } from './util.js';

export const SUITE = Object.freeze({
  format: 1,
  kdf: Object.freeze({ alg: 'argon2id', memoryKiB: 65536, iterations: 3, parallelism: 1 }),
  kem: 'ML-KEM-1024+X25519',
  kemLabel: 'Sifr-v1-KEM(ML-KEM-1024,X25519)-XOF(SHAKE256)-KDF(HKDF-SHA-512)',
  aead: 'AES-256-GCM',
});

const kem = createKitchenSink(SUITE.kemLabel, ml_kem1024, _ecdhKem(x25519), shake256, sha512);
export const KEM_SIZES = kem.lengths;

const DOMAIN = 'sifr/v1';
const aad = (...parts) => utf8([DOMAIN, ...parts].join('\u0000'));
const NONCE = 12;

export class WrongPasswordError extends Error {
  constructor() { super('Wrong password'); this.name = 'WrongPasswordError'; }
}

export class InvalidRecoveryKeyError extends Error {
  constructor() { super('Invalid recovery key'); this.name = 'InvalidRecoveryKeyError'; }
}

// ── AES-256-GCM ──────────────────────────────────────────────────────────────

/** Import raw key bytes as a non-extractable AES-256-GCM key, then wipe the bytes. */
async function importKey(raw) {
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  raw.fill(0);
  return key;
}

async function seal(key, plaintext, additionalData) {
  const iv = randomBytes(NONCE);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, plaintext);
  return concat(iv, new Uint8Array(ct));
}

async function open(key, blob, additionalData) {
  const iv = blob.subarray(0, NONCE);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, key, blob.subarray(NONCE));
  return new Uint8Array(pt);
}

// ── Recovery key encoding ────────────────────────────────────────────────────
// 256 random bits written in Crockford base32: no I, L, O or U, so it survives
// being read aloud or copied by hand. 52 characters in groups of four.

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const RECOVERY_BYTES = 32;
const RECOVERY_CHARS = Math.ceil((RECOVERY_BYTES * 8) / 5);

function encodeRecoveryKey(bytes) {
  let out = '', bits = 0, value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) out += B32[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g).join('-');
}

function decodeRecoveryKey(text) {
  const clean = String(text).toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (clean.length !== RECOVERY_CHARS) throw new InvalidRecoveryKeyError();
  const out = new Uint8Array(RECOVERY_BYTES);
  let bits = 0, value = 0, at = 0;
  for (const ch of clean) {
    const digit = B32.indexOf(ch);
    if (digit < 0) throw new InvalidRecoveryKeyError();
    value = ((value << 5) | digit) & 0xfff;
    bits += 5;
    if (bits >= 8 && at < RECOVERY_BYTES) { out[at++] = (value >>> (bits - 8)) & 0xff; bits -= 8; }
  }
  return out;
}

// ── Keys that open the identity seed ─────────────────────────────────────────

async function passwordKey(password, salt, kdf) {
  if (kdf.alg !== 'argon2id') throw new Error(`Unsupported KDF: ${kdf.alg}`);
  const raw = await argon2id({
    password: password.normalize('NFKC'),
    salt,
    memorySize: kdf.memoryKiB,
    iterations: kdf.iterations,
    parallelism: kdf.parallelism,
    hashLength: 32,
    outputType: 'binary',
  });
  return importKey(raw);
}

/** The recovery key is already 256 bits of entropy, so a plain KDF is enough. */
async function recoveryWrapKey(recoveryBytes, salt) {
  const base = await crypto.subtle.importKey('raw', recoveryBytes, 'HKDF', false, ['deriveKey']);
  recoveryBytes.fill(0);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-512', salt, info: aad('recovery-key') },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

const publicKeyId = (header) => toHex(sha3_256(fromB64(header.publicKey)));

/** Seal the seed under a password, with a fresh salt. Returns the header fields to store. */
async function sealSeedWithPassword(seed, password, keyId) {
  const salt = randomBytes(16);
  const kdf = { ...SUITE.kdf, salt: toB64(salt) };
  const kek = await passwordKey(password, salt, kdf);
  return { kdf, sealedSeed: toB64(await seal(kek, seed, aad('identity', keyId))) };
}

/** Seal the seed under a brand-new recovery key. Returns the header field and the key to show once. */
async function sealSeedWithNewRecoveryKey(seed, keyId) {
  const secret = randomBytes(RECOVERY_BYTES);
  const recoveryKey = encodeRecoveryKey(secret);
  const salt = randomBytes(16);
  const key = await recoveryWrapKey(secret, salt);
  return {
    recoveryKey,
    recovery: { salt: toB64(salt), sealedSeed: toB64(await seal(key, seed, aad('recovery', keyId))) },
  };
}

async function openSeedWithPassword(header, password) {
  const kek = await passwordKey(password, fromB64(header.kdf.salt), header.kdf);
  try {
    return await open(kek, fromB64(header.sealedSeed), aad('identity', publicKeyId(header)));
  } catch {
    throw new WrongPasswordError();
  }
}

async function openSeedWithRecoveryKey(header, recoveryKey) {
  if (!header.recovery) throw new InvalidRecoveryKeyError();
  const key = await recoveryWrapKey(decodeRecoveryKey(recoveryKey), fromB64(header.recovery.salt));
  try {
    return await open(key, fromB64(header.recovery.sealedSeed), aad('recovery', publicKeyId(header)));
  } catch {
    throw new InvalidRecoveryKeyError();
  }
}

function checkFormat(header) {
  if (header?.app !== 'sifr' || header.format !== SUITE.format || header.kem !== SUITE.kem) throw new Error('Unsupported vault format');
}

/** Seed → vault key. Verifies that the header's public key really belongs to this seed. */
async function vaultKeyFromSeed(header, seed) {
  if (toHex(kem.keygen(seed).publicKey) !== toHex(fromB64(header.publicKey))) throw new Error('Vault header has been tampered with');
  const sharedSecret = kem.decapsulate(fromB64(header.capsule), seed);
  const wrapKey = await importKey(sharedSecret);
  return importKey(await open(wrapKey, fromB64(header.sealedVaultKey), aad('vault-key')));
}

// ── Vault lifecycle ──────────────────────────────────────────────────────────

/**
 * Create the key material for a new vault.
 * Returns the public header (safe to store in the clear), the unlocked vault key,
 * and the recovery key, which is shown to the user once and never stored.
 */
export async function createVault(password, onStep = () => {}) {
  await onStep('keygen');
  const seed = randomBytes(KEM_SIZES.seed);
  const { publicKey } = kem.keygen(seed);
  const keyId = toHex(sha3_256(publicKey));

  await onStep('kdf');
  const byPassword = await sealSeedWithPassword(seed, password, keyId);

  await onStep('seal');
  const { recoveryKey, recovery } = await sealSeedWithNewRecoveryKey(seed, keyId);
  const vaultKeyRaw = randomBytes(32);
  const { cipherText, sharedSecret } = kem.encapsulate(publicKey);
  const wrapKey = await importKey(sharedSecret);
  const sealedVaultKey = await seal(wrapKey, vaultKeyRaw, aad('vault-key'));
  const vaultKey = await importKey(vaultKeyRaw);
  seed.fill(0);

  const header = {
    app: 'sifr',
    format: SUITE.format,
    created: Date.now(),
    kem: SUITE.kem,
    aead: SUITE.aead,
    publicKey: toB64(publicKey),
    ...byPassword,
    recovery,
    capsule: toB64(cipherText),
    sealedVaultKey: toB64(sealedVaultKey),
  };
  return { header, vaultKey, recoveryKey };
}

/** Recover the vault key from the stored header and the password. */
export async function unlockVault(header, password) {
  checkFormat(header);
  const seed = await openSeedWithPassword(header, password);
  try {
    return await vaultKeyFromSeed(header, seed);
  } finally {
    seed.fill(0);
  }
}

/** Replace the password. Needs the current one. Returns the new header. */
export async function changePassword(header, currentPassword, newPassword) {
  checkFormat(header);
  const seed = await openSeedWithPassword(header, currentPassword);
  try {
    return { ...header, ...(await sealSeedWithPassword(seed, newPassword, publicKeyId(header))) };
  } finally {
    seed.fill(0);
  }
}

/** Forgotten password: open the vault with the recovery key and set a new password. */
export async function recoverVault(header, recoveryKey, newPassword) {
  checkFormat(header);
  const seed = await openSeedWithRecoveryKey(header, recoveryKey);
  try {
    const vaultKey = await vaultKeyFromSeed(header, seed);
    return { header: { ...header, ...(await sealSeedWithPassword(seed, newPassword, publicKeyId(header))) }, vaultKey };
  } finally {
    seed.fill(0);
  }
}

/** Issue a new recovery key. The previous one stops working. Needs the password. */
export async function rotateRecoveryKey(header, password) {
  checkFormat(header);
  const seed = await openSeedWithPassword(header, password);
  try {
    const { recoveryKey, recovery } = await sealSeedWithNewRecoveryKey(seed, publicKeyId(header));
    return { header: { ...header, recovery }, recoveryKey };
  } finally {
    seed.fill(0);
  }
}

// ── Items ────────────────────────────────────────────────────────────────────

/** Fresh random key for one item, plus its copy wrapped under the vault key. */
export async function newItemKey(vaultKey, id) {
  const raw = randomBytes(32);
  const wrapped = await seal(vaultKey, raw, aad(id, 'key'));
  return { key: await importKey(raw), wrapped };
}

export async function openItemKey(vaultKey, id, wrapped) {
  return importKey(await open(vaultKey, wrapped, aad(id, 'key')));
}

/** field is 'head' or 'body'. A ciphertext moved to another row or field fails to open. */
export const sealField = (key, id, field, bytes) => seal(key, bytes, aad(id, field));
export const openField = (key, id, field, blob) => open(key, blob, aad(id, field));

// ── Presentation helpers ─────────────────────────────────────────────────────

/** Short, human-comparable fingerprint of the vault's public key. */
export function fingerprint(publicKeyB64) {
  const hex = toHex(sha3_256(fromB64(publicKeyB64)).subarray(0, 16)).toUpperCase();
  return hex.match(/.{4}/g).join(' ');
}

/** Rough password strength, 0 (weak) to 4 (excellent). A guide, not a guarantee. */
export function passwordStrength(pw) {
  if (!pw) return { score: 0, label: '' };
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/\d/.test(pw)) pool += 10;
  if (/[^A-Za-z0-9]/.test(pw)) pool += 33;
  const unique = new Set(pw).size;
  const effective = Math.min(pw.length, unique * 2);
  let bits = effective * Math.log2(Math.max(pool, 2));
  if (/^(.)\1+$/.test(pw) || /^(?:password|qwerty|letmein|123456|admin)/i.test(pw)) bits = Math.min(bits, 12);
  const score = bits < 36 ? 0 : bits < 52 ? 1 : bits < 70 ? 2 : bits < 95 ? 3 : 4;
  return { score, label: ['Weak', 'Fair', 'Good', 'Strong', 'Excellent'][score] };
}
