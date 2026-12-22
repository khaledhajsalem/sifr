// Password and recovery: showing a recovery key, changing the password, issuing a new key.

import { h } from './util.js';
import { icon } from './icons.js';
import { modal, passwordField, strengthMeter, toast } from './ui.js';
import { passwordStrength, WrongPasswordError } from './crypto.js';
import { saveFile } from './platform.js';

export const MIN_PASSWORD = 8;

function recoveryFile(recoveryKey) {
  return [
    'Sifr recovery key',
    '=================',
    '',
    recoveryKey,
    '',
    'If you forget your master password, this key opens your vault and lets you',
    'set a new one. Keep it offline and away from the vault file itself: anyone',
    'holding both can read everything.',
    '',
    `Issued ${new Date().toISOString().slice(0, 10)}`,
    '',
  ].join('\r\n');
}

/**
 * The recovery key, with ways to keep it and a confirmation the user must tick.
 * `onConfirm(checked)` fires whenever the tick changes.
 */
export function recoveryKeyPanel(recoveryKey, onConfirm) {
  const copy = h('button', {
    class: 'btn btn-sm', type: 'button', html: icon('copy', 14),
    onclick: async () => {
      try { await navigator.clipboard.writeText(recoveryKey); toast('Recovery key copied', { kind: 'ok' }); }
      catch { toast('Could not copy. Select the key and copy it by hand.', { kind: 'error' }); }
    },
  }, h('span', null, 'Copy'));
  const save = h('button', {
    class: 'btn btn-sm', type: 'button', html: icon('download', 14),
    onclick: async () => {
      if (await saveFile(new Blob([recoveryFile(recoveryKey)], { type: 'text/plain' }), 'sifr-recovery-key.txt')) toast('Recovery key saved', { kind: 'ok' });
    },
  }, h('span', null, 'Save as file'));
  const tick = h('input', { type: 'checkbox', onchange: () => onConfirm(tick.checked) });

  return h('div', { class: 'rk' },
    h('div', { class: 'rk-key', 'aria-label': 'Recovery key' }, recoveryKey.split('-').map((group) => h('span', null, group))),
    h('div', { class: 'rk-actions' }, copy, save),
    h('label', { class: 'check' }, tick, h('span', null, 'I have stored this key somewhere safe')),
  );
}

/** Validate a new password pair. Returns an error message, or null when it is acceptable. */
export function passwordProblem(password, confirmation) {
  if (password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters. A passphrase of several words is best.`;
  if (password !== confirmation) return 'The two passwords do not match.';
  return null;
}

/** Shared shell for the dialogs below: a form with an error line and a busy state. */
function formDialog({ title, text, fields, submitLabel, busyLabel, danger = false, onSubmit }) {
  return modal((close) => {
    const error = h('p', { class: 'form-error', role: 'alert' });
    const submit = h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, type: 'submit' }, submitLabel);
    const cancel = h('button', { class: 'btn', type: 'button', onclick: () => close(undefined) }, 'Cancel');
    const form = h('form', {
      class: 'form',
      onsubmit: async (e) => {
        e.preventDefault();
        error.textContent = '';
        submit.disabled = cancel.disabled = true;
        submit.textContent = busyLabel;
        try {
          await onSubmit({ close, fail: (message) => { throw new Error(message); } });
        } catch (err) {
          if (!(err instanceof WrongPasswordError) && !err.expected) console.error(err);
          error.textContent = err instanceof WrongPasswordError ? 'That password is not correct.' : err.message;
          submit.disabled = cancel.disabled = false;
          submit.textContent = submitLabel;
        }
      },
    }, fields, error, h('div', { class: 'dialog-actions' }, cancel, submit));
    return [h('h2', { class: 'dialog-title' }, title), h('p', { class: 'dialog-text' }, text), form];
  }, { dismissable: false });
}

/**
 * Guard for something that cannot be undone: the action goes ahead only once
 * `verify(password)` accepts the master password. Resolves true, or false if cancelled.
 */
export function confirmWithPassword({ title, text, confirm, verify }) {
  const password = passwordField({ label: 'Master password', autocomplete: 'current-password', autofocus: true });
  return formDialog({
    title, text,
    fields: [password.el],
    submitLabel: confirm,
    busyLabel: 'Checking password…',
    danger: true,
    async onSubmit({ close }) {
      try {
        await verify(password.input.value);
      } catch (err) {
        setTimeout(() => password.input.select());   // after the form is enabled again
        throw err;
      }
      close(true);
    },
  }).then(Boolean);
}

export function changePasswordDialog(vault) {
  const current = passwordField({ label: 'Current password', autocomplete: 'current-password', autofocus: true });
  const next = passwordField({ label: 'New password', autocomplete: 'new-password' });
  const confirm = passwordField({ label: 'Confirm new password', autocomplete: 'new-password' });
  return formDialog({
    title: 'Change master password',
    text: 'Your notes are not re-encrypted, so this is instant. Your recovery key stays the same.',
    fields: [current.el, next.el, strengthMeter(next.input, passwordStrength), confirm.el],
    submitLabel: 'Change password',
    busyLabel: 'Deriving keys…',
    async onSubmit({ close, fail }) {
      const problem = passwordProblem(next.input.value, confirm.input.value);
      if (problem) fail(problem);
      await vault.changePassword(current.input.value, next.input.value);
      close(true);
      toast('Master password changed', { kind: 'ok' });
    },
  });
}

export function newRecoveryKeyDialog(vault) {
  const password = passwordField({ label: 'Master password', autocomplete: 'current-password', autofocus: true });
  return formDialog({
    title: 'Issue a new recovery key',
    text: 'Use this if your recovery key may have been seen or lost. The old key stops working immediately.',
    fields: [password.el],
    submitLabel: 'Create new key',
    busyLabel: 'Deriving keys…',
    async onSubmit({ close }) {
      const recoveryKey = await vault.newRecoveryKey(password.input.value);
      close(true);
      showRecoveryKey(recoveryKey);
    },
  });
}

/** Show a freshly issued recovery key and wait until the user confirms they kept it. */
export function showRecoveryKey(recoveryKey) {
  return modal((close) => {
    const done = h('button', { class: 'btn btn-primary', type: 'button', disabled: true, onclick: () => close(true) }, 'Done');
    return [
      h('h2', { class: 'dialog-title' }, 'Your new recovery key'),
      h('p', { class: 'dialog-text' }, 'This is the only time it is shown. If you forget your password, it is the one other way into your vault.'),
      recoveryKeyPanel(recoveryKey, (checked) => { done.disabled = !checked; }),
      h('div', { class: 'dialog-actions' }, done),
    ];
  }, { dismissable: false, className: 'dialog-wide' });
}
