// The gate: create a vault, unlock it, or get back in with a recovery key.

import { h } from './util.js';
import { icon, logo } from './icons.js';
import { passwordStrength, WrongPasswordError, InvalidRecoveryKeyError } from './crypto.js';
import { passwordField, strengthMeter } from './ui.js';
import { recoveryKeyPanel, passwordProblem } from './account.js';
import { toggleTheme, currentTheme } from './theme.js';
import { isDesktop } from './platform.js';

const STEPS = [
  ['keygen', 'Generating your key pair', 'ML-KEM-1024 + X25519'],
  ['kdf', 'Stretching your password', 'Argon2id · 64 MiB · 3 passes'],
  ['seal', 'Sealing the vault key', 'AES-256-GCM'],
  ['seed', 'Encrypting your first notes', 'One fresh key per item'],
];

/** Slowly breathing triangular lattice behind the card: a nod to lattice cryptography. */
function lattice(canvas) {
  const ctx = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const S = 62, ROW = S * 0.866;
  let w = 0, ht = 0, dpr = 1, raf = 0, colors = {};

  const readColors = () => {
    const cs = getComputedStyle(canvas);
    colors = { line: cs.getPropertyValue('--lattice-line').trim(), node: cs.getPropertyValue('--lattice-node').trim(), glow: cs.getPropertyValue('--accent').trim() };
  };
  const resize = () => {
    dpr = Math.min(devicePixelRatio || 1, 2);
    w = canvas.clientWidth; ht = canvas.clientHeight;
    canvas.width = w * dpr; canvas.height = ht * dpr;
  };
  const point = (i, j, t) => {
    const phase = i * 1.7 + j * 2.3;
    return [(i + (j & 1) * 0.5) * S - S + Math.sin(t / 2600 + phase) * 5, j * ROW - ROW + Math.cos(t / 3100 + phase * 1.3) * 5];
  };
  const draw = (t) => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, ht);
    const cols = Math.ceil(w / S) + 3, rows = Math.ceil(ht / ROW) + 3;
    const cx = w / 2, cy = ht / 2, reach = Math.hypot(cx, cy) + 200;
    const front = (t / 9) % reach;

    ctx.lineWidth = 1;
    ctx.strokeStyle = colors.line;
    ctx.beginPath();
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const [x, y] = point(i, j, t);
        for (const [di, dj] of [[1, 0], [j & 1, 1], [(j & 1) - 1, 1]]) {
          const [x2, y2] = point(i + di, j + dj, t);
          ctx.moveTo(x, y); ctx.lineTo(x2, y2);
        }
      }
    }
    ctx.stroke();

    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const [x, y] = point(i, j, t);
        const lit = Math.max(0, 1 - Math.abs(Math.hypot(x - cx, y - cy) - front) / 110);
        ctx.globalAlpha = 1;
        ctx.fillStyle = colors.node;
        ctx.beginPath(); ctx.arc(x, y, 1.6, 0, 6.2832); ctx.fill();
        if (lit > 0.02) {
          ctx.globalAlpha = lit * 0.9;
          ctx.fillStyle = colors.glow;
          ctx.beginPath(); ctx.arc(x, y, 1.6 + lit * 1.8, 0, 6.2832); ctx.fill();
        }
      }
    }
    ctx.globalAlpha = 1;
    if (!still) raf = requestAnimationFrame(draw);
  };
  const restyle = () => { readColors(); if (still) draw(0); };
  const relayout = () => { resize(); if (still) draw(0); };

  readColors(); resize();
  window.addEventListener('resize', relayout);
  window.addEventListener('themechange', restyle);
  raf = requestAnimationFrame(draw);
  return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', relayout); window.removeEventListener('themechange', restyle); };
}

/**
 * mode: 'create' | 'unlock' | 'problem'
 * handlers:
 *   onCreate(password, withSamples, onStep) → { recoveryKey, enter() }
 *   onUnlock(password)
 *   onRecover(recoveryKey, newPassword)
 *   onOpenFile()   choose another vault file
 *   onReset()      delete the vault on this device
 * and, for 'problem' (a vault exists but could not be opened):
 *   problem        { text, detail?, location? }
 *   onRetry()      try to open it again
 *   onRescue?()    save what is stored, as it is, to a file
 *   onStartOver?() erase what is stored, after asking
 */
export function showGate(root, mode, handlers) {
  const canvas = h('canvas', { class: 'gate-lattice', 'aria-hidden': 'true' });
  const sub = h('p', { class: 'gate-sub' });
  const body = h('div', { class: 'gate-body' });
  const card = h('main', { class: 'gate-card' },
    h('div', { class: 'gate-mark', html: logo(46) }),
    h('h1', { class: 'gate-title' }, 'Sifr', h('span', { class: 'gate-title-ar', lang: 'ar', dir: 'rtl' }, 'صِفر')),
    sub, body,
  );

  const error = h('p', { class: 'form-error', role: 'alert' });
  const fail = (message) => {
    error.textContent = message;
    card.classList.remove('is-shaking');
    void card.offsetWidth;
    card.classList.add('is-shaking');
  };
  const submitButton = (ic, label) => h('button', { class: 'btn btn-primary btn-lg gate-submit', type: 'submit' },
    h('span', { html: icon(ic, 17) }), h('span', { class: 'gate-submit-label' }, label));
  const busy = (button, on, label) => {
    button.disabled = on;
    button.classList.toggle('is-busy', on);
    button.querySelector('.gate-submit-label').textContent = label;
  };
  const linkButton = (label, onclick) => h('button', { class: 'link-btn', type: 'button', onclick }, label);
  const openFileLink = () => linkButton('Open a vault file', () => handlers.onOpenFile().catch((err) => fail(err.message)));
  const show = (text, ...content) => {
    error.textContent = '';
    sub.textContent = text;
    body.replaceChildren(...content);
    body.querySelector('[autofocus]')?.focus();
  };

  // ── Create ────────────────────────────────────────────────────────────────

  function createView() {
    const password = passwordField({ label: 'Master password', autocomplete: 'new-password', autofocus: true, large: true });
    const confirm = passwordField({ label: 'Confirm password', autocomplete: 'new-password', large: true });
    const samples = h('input', { type: 'checkbox', checked: true });

    const stepList = h('ol', { class: 'steps', hidden: true },
      STEPS.map(([id, title, detail]) => h('li', { class: 'step', dataset: { step: id } },
        h('span', { class: 'step-dot', html: icon('check', 12) }),
        h('span', { class: 'step-text' }, h('b', null, title), h('small', null, detail)))));
    const showStep = async (id) => {
      let seen = false;
      for (const li of stepList.children) {
        const here = li.dataset.step === id;
        if (here) seen = true;
        li.classList.toggle('is-done', !seen);
        li.classList.toggle('is-active', here);
      }
      await new Promise((r) => setTimeout(r, 380));   // let each step be read
    };

    const links = h('div', { class: 'gate-links' }, openFileLink());
    const form = h('form', {
      class: 'gate-form',
      onsubmit: async (e) => {
        e.preventDefault();
        error.textContent = '';
        const problem = passwordProblem(password.input.value, confirm.input.value);
        if (problem) return fail(problem);
        form.hidden = links.hidden = true; stepList.hidden = false;
        try {
          const { recoveryKey, enter } = await handlers.onCreate(password.input.value, samples.checked, showStep);
          recoveryView(recoveryKey, enter);
        } catch (err) {
          console.error(err);
          form.hidden = links.hidden = false; stepList.hidden = true;
          fail(`Could not create the vault: ${err.message}`);
        }
      },
    },
      password.el,
      strengthMeter(password.input, passwordStrength),
      confirm.el,
      h('label', { class: 'check' }, samples, h('span', null, 'Start with a few sample notes')),
      error,
      submitButton('key', 'Create vault'),
    );
    show('Private notes, sealed on your device with post-quantum encryption.', form, stepList, links);
  }

  function recoveryView(recoveryKey, enter) {
    const go = h('button', { class: 'btn btn-primary btn-lg gate-submit', type: 'button', disabled: true, onclick: enter }, 'Open my vault');
    card.classList.add('is-wide');
    show('Your vault is ready. One last thing: keep this recovery key.',
      h('div', { class: 'gate-form' },
        h('p', { class: 'gate-note' }, h('span', { html: icon('warn', 14) }),
          'If you forget your master password, this key is the only other way in. It is shown once and never stored. Nobody can reset it for you.'),
        recoveryKeyPanel(recoveryKey, (checked) => { go.disabled = !checked; }),
        go,
      ));
  }

  // ── Unlock ────────────────────────────────────────────────────────────────

  function unlockView() {
    const password = passwordField({ label: 'Master password', autocomplete: 'current-password', autofocus: true, large: true });
    const submit = submitButton('unlock', 'Unlock');
    const form = h('form', {
      class: 'gate-form',
      onsubmit: async (e) => {
        e.preventDefault();
        error.textContent = '';
        busy(submit, true, 'Deriving key…');
        try {
          await handlers.onUnlock(password.input.value);
        } catch (err) {
          busy(submit, false, 'Unlock');
          if (!(err instanceof WrongPasswordError)) console.error(err);
          fail(err instanceof WrongPasswordError ? 'That password does not open this vault.' : err.message);
          password.input.select();
        }
      },
    }, password.el, error, submit);
    card.classList.remove('is-wide');
    show('Your vault is locked. Enter your master password to open it.', form,
      h('div', { class: 'gate-links' },
        linkButton('Forgot password?', recoverView),
        openFileLink(),
        linkButton('Delete this vault', () => handlers.onReset()),
      ));
  }

  // ── Recover ───────────────────────────────────────────────────────────────

  function recoverView() {
    const key = h('textarea', { class: 'input rk-input', rows: 3, required: true, autofocus: true, spellcheck: false, autocomplete: 'off', placeholder: 'XXXX-XXXX-XXXX-…', 'aria-label': 'Recovery key' });
    const password = passwordField({ label: 'New master password', autocomplete: 'new-password', large: true });
    const confirm = passwordField({ label: 'Confirm new password', autocomplete: 'new-password', large: true });
    const submit = submitButton('key', 'Reset password and unlock');
    const form = h('form', {
      class: 'gate-form',
      onsubmit: async (e) => {
        e.preventDefault();
        error.textContent = '';
        const problem = passwordProblem(password.input.value, confirm.input.value);
        if (problem) return fail(problem);
        busy(submit, true, 'Opening vault…');
        try {
          await handlers.onRecover(key.value, password.input.value);
        } catch (err) {
          busy(submit, false, 'Reset password and unlock');
          if (!(err instanceof InvalidRecoveryKeyError)) console.error(err);
          fail(err instanceof InvalidRecoveryKeyError ? 'That recovery key does not open this vault. Check it for typing mistakes.' : err.message);
        }
      },
    },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Recovery key'), key),
      password.el,
      strengthMeter(password.input, passwordStrength),
      confirm.el,
      error, submit,
    );
    show('Enter the recovery key you saved when you created this vault, then choose a new password.', form,
      h('div', { class: 'gate-links' }, linkButton('Back to unlock', unlockView)));
  }

  // ── A vault that could not be opened ──────────────────────────────────────
  // Never falls through to "create": that would invite the user to write over it.

  function problemView() {
    const { text, detail, location } = handlers.problem;
    const retry = h('button', { class: 'btn btn-primary btn-lg gate-submit', type: 'button', autofocus: true }, h('span', { html: icon('restore', 17) }), h('span', { class: 'gate-submit-label' }, 'Try again'));
    retry.onclick = async () => {
      error.textContent = '';
      busy(retry, true, 'Opening…');
      try { await handlers.onRetry(); } catch (err) { busy(retry, false, 'Try again'); fail(err.message); }
    };
    const guarded = (run) => () => Promise.resolve(run()).catch((err) => fail(err.message));
    card.classList.remove('is-wide');
    show('Your vault could not be opened.',
      h('div', { class: 'gate-form' },
        h('p', { class: 'gate-note gate-note-warn' }, h('span', { html: icon('warn', 14) }),
          h('span', null, h('b', null, text), ' Nothing has been changed or deleted.')),
        detail && h('p', { class: 'gate-detail' }, detail),
        location && h('div', { class: 'vault-path' }, h('span', { html: icon('file', 14) }), h('code', null, location)),
        error, retry),
      h('div', { class: 'gate-links' },
        handlers.onRescue && linkButton('Save a copy of the stored data', guarded(handlers.onRescue)),
        openFileLink(),
        handlers.onStartOver && linkButton('Erase it and start over', guarded(handlers.onStartOver)),
      ));
  }

  const themeBtn = h('button', {
    class: 'icon-btn gate-theme', type: 'button', 'aria-label': 'Switch theme', 'data-tip': 'Switch theme', 'data-tip-pos': 'left',
    html: icon(currentTheme() === 'dark' ? 'sun' : 'moon', 17),
    onclick: () => { themeBtn.innerHTML = icon(toggleTheme() === 'dark' ? 'sun' : 'moon', 17); },
  });

  const gate = h('div', { class: 'gate' },
    canvas, h('div', { class: 'gate-glow' }), themeBtn, card,
    h('footer', { class: 'gate-specs' },
      ['ML-KEM-1024 + X25519', 'AES-256-GCM', 'Argon2id', isDesktop ? 'One portable file' : 'Works offline'].map((s) => h('span', { class: 'spec' }, s))),
  );
  root.replaceChildren(gate);
  const stop = lattice(canvas);
  if (mode === 'create') createView(); else if (mode === 'problem') problemView(); else unlockView();

  return { destroy() { stop(); gate.remove(); } };
}
