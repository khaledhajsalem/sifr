// Key hierarchy: create, unlock, change password, recover, rotate the recovery key,
// and the bindings that stop ciphertext from being moved or swapped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../src/js/crypto.js';
import { utf8, fromUtf8, fromB64, toB64 } from '../src/js/util.js';

const PASSWORD = 'correct horse battery staple';
const ID = 'a'.repeat(32);
const OTHER_ID = 'b'.repeat(32);

/** Prove a vault key works by opening an item key that was wrapped with the original one. */
async function opensItems(vaultKey, fixture) {
  const key = await C.openItemKey(vaultKey, ID, fixture.wrapped);
  return fromUtf8(await C.openField(key, ID, 'body', fixture.body));
}

async function newVault() {
  const steps = [];
  const created = await C.createVault(PASSWORD, (step) => steps.push(step));
  const item = await C.newItemKey(created.vaultKey, ID);
  const fixture = { wrapped: item.wrapped, body: await C.sealField(item.key, ID, 'body', utf8('secret note')) };
  return { ...created, steps, item, fixture };
}

test('a new vault has a public header and a recovery key, and unlocks with its password', async () => {
  const { header, recoveryKey, steps, fixture } = await newVault();
  assert.deepEqual(steps, ['keygen', 'kdf', 'seal']);
  assert.equal(header.app, 'sifr');
  assert.equal(header.kem, 'ML-KEM-1024+X25519');
  assert.equal(header.kdf.memoryKiB, 65536);
  assert.equal(fromB64(header.publicKey).length, C.KEM_SIZES.publicKey);
  assert.match(recoveryKey, /^([0-9A-HJKMNP-TV-Z]{4}-){12}[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.ok(!JSON.stringify(header).includes(recoveryKey.replaceAll('-', '')), 'the recovery key is not stored');

  const vaultKey = await C.unlockVault(header, PASSWORD);
  assert.equal(await opensItems(vaultKey, fixture), 'secret note');
});

test('a wrong password is rejected', async () => {
  const { header } = await newVault();
  await assert.rejects(C.unlockVault(header, 'correct horse battery stapler'), C.WrongPasswordError);
});

test('changing the password keeps the vault key and retires the old password', async () => {
  const { header, fixture } = await newVault();
  await assert.rejects(C.changePassword(header, 'not it', 'new passphrase'), C.WrongPasswordError);

  const changed = await C.changePassword(header, PASSWORD, 'a new passphrase');
  assert.notEqual(changed.kdf.salt, header.kdf.salt);
  assert.equal(changed.sealedVaultKey, header.sealedVaultKey, 'items are not re-encrypted');
  await assert.rejects(C.unlockVault(changed, PASSWORD), C.WrongPasswordError);
  assert.equal(await opensItems(await C.unlockVault(changed, 'a new passphrase'), fixture), 'secret note');
});

test('the recovery key opens the vault and sets a new password', async () => {
  const { header, recoveryKey, fixture } = await newVault();
  const sloppy = recoveryKey.toLowerCase().replaceAll('-', ' ').replaceAll('0', 'o').replaceAll('1', 'l');
  const recovered = await C.recoverVault(header, sloppy, 'chosen after recovery');
  assert.equal(await opensItems(recovered.vaultKey, fixture), 'secret note');
  assert.equal(await opensItems(await C.unlockVault(recovered.header, 'chosen after recovery'), fixture), 'secret note');
  await assert.rejects(C.unlockVault(recovered.header, PASSWORD), C.WrongPasswordError);
});

test('malformed and wrong recovery keys are rejected', async () => {
  const { header, recoveryKey } = await newVault();
  const wrong = (recoveryKey[0] === '7' ? '8' : '7') + recoveryKey.slice(1);
  await assert.rejects(C.recoverVault(header, wrong, 'x'.repeat(12)), C.InvalidRecoveryKeyError);
  await assert.rejects(C.recoverVault(header, 'ABCD-EFGH', 'x'.repeat(12)), C.InvalidRecoveryKeyError);
  await assert.rejects(C.recoverVault(header, recoveryKey.replace(/.$/, '!'), 'x'.repeat(12)), C.InvalidRecoveryKeyError);
});

test('issuing a new recovery key retires the old one', async () => {
  const { header, recoveryKey, fixture } = await newVault();
  await assert.rejects(C.rotateRecoveryKey(header, 'not it'), C.WrongPasswordError);
  const rotated = await C.rotateRecoveryKey(header, PASSWORD);
  assert.notEqual(rotated.recoveryKey, recoveryKey);
  await assert.rejects(C.recoverVault(rotated.header, recoveryKey, 'x'.repeat(12)), C.InvalidRecoveryKeyError);
  const recovered = await C.recoverVault(rotated.header, rotated.recoveryKey, 'x'.repeat(12));
  assert.equal(await opensItems(recovered.vaultKey, fixture), 'secret note');
});

test('ciphertext is bound to its item and field', async () => {
  const { vaultKey, item, fixture } = await newVault();
  // A body presented as a head, or under another item's id, must not open.
  await assert.rejects(C.openField(item.key, ID, 'head', fixture.body));
  await assert.rejects(C.openField(item.key, OTHER_ID, 'body', fixture.body));
  // A wrapped key moved to another row must not open.
  await assert.rejects(C.openItemKey(vaultKey, OTHER_ID, fixture.wrapped));
  // One flipped bit is detected.
  const damaged = fixture.body.slice();
  damaged[damaged.length - 1] ^= 1;
  await assert.rejects(C.openField(item.key, ID, 'body', damaged));
});

test('sealing the same bytes twice gives different ciphertext', async () => {
  const { item } = await newVault();
  const a = await C.sealField(item.key, ID, 'body', utf8('same'));
  const b = await C.sealField(item.key, ID, 'body', utf8('same'));
  assert.notEqual(toB64(a), toB64(b));
});

test('a swapped public key or an unknown format is refused', async () => {
  const { header } = await newVault();
  const other = await newVault();
  await assert.rejects(C.unlockVault({ ...header, publicKey: other.header.publicKey }, PASSWORD));
  await assert.rejects(C.unlockVault({ ...header, format: 2 }, PASSWORD), /Unsupported vault format/);
  await assert.rejects(C.unlockVault({ ...header, app: 'other' }, PASSWORD), /Unsupported vault format/);
});

test('password strength is a rough guide', () => {
  assert.equal(C.passwordStrength('').score, 0);
  assert.equal(C.passwordStrength('password123').score, 0);
  assert.equal(C.passwordStrength('aaaaaaaaaaaaaaaaaaaa').score, 0);
  assert.ok(C.passwordStrength('correct horse battery staple').score >= 3);
});
