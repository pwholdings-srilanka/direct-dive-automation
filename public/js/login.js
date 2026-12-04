// login.js: six-box passcode entry for the login page.
// Handles typing, paste, Backspace, arrow keys, auto-submit and server responses.

(function () {
  'use strict';

  const form = document.getElementById('login-form');
  const otp = document.getElementById('otp');
  const boxes = Array.from(document.querySelectorAll('.otp-box'));
  const message = document.getElementById('login-message');
  const submitBtn = document.getElementById('login-submit');
  const submitLabel = submitBtn.querySelector('.btn-label');
  const submitIcon = submitBtn.querySelector('.icon');
  let busy = false;

  function code() {
    return boxes.map((b) => b.value).join('');
  }

  function showMessage(text) {
    message.textContent = text;
  }

  function focusBox(i) {
    const box = boxes[Math.max(0, Math.min(boxes.length - 1, i))];
    box.focus();
    box.select();
  }

  // Fill boxes from a string of digits, starting at index `start`.
  function fillFrom(start, digits) {
    let i = start;
    for (const d of digits) {
      if (i >= boxes.length) break;
      boxes[i].value = d;
      i++;
    }
    return i;
  }

  function clearBoxes() {
    boxes.forEach((b) => (b.value = ''));
  }

  function setBusy(on) {
    busy = on;
    submitBtn.disabled = on;
    boxes.forEach((b) => (b.disabled = on));
    submitLabel.textContent = on ? 'Checking…' : 'Unlock portal';
    if (on) {
      submitIcon.style.display = 'none';
      const spin = document.createElement('span');
      spin.className = 'spin size-[18px] animate-spin rounded-full border-2 border-current border-r-transparent';
      spin.setAttribute('aria-hidden', 'true');
      submitBtn.insertBefore(spin, submitLabel);
    } else {
      submitIcon.style.display = '';
      const spin = submitBtn.querySelector('.spin');
      if (spin) spin.remove();
    }
  }

  function shake() {
    otp.classList.remove('animate-shake');
    void otp.offsetWidth; // restart the animation
    otp.classList.add('animate-shake');
  }

  function maybeAutoSubmit() {
    if (/^\d{6}$/.test(code())) submit();
  }

  boxes.forEach((box, i) => {
    box.addEventListener('focus', () => box.select());

    box.addEventListener('input', () => {
      const digits = box.value.replace(/\D/g, '');
      if (!digits) {
        box.value = '';
        return;
      }
      // Some phones put several digits into one box (autofill); spread them out.
      const next = fillFrom(i, digits);
      if (next < boxes.length) focusBox(next);
      else boxes[boxes.length - 1].focus();
      maybeAutoSubmit();
    });

    box.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !box.value && i > 0) {
        e.preventDefault();
        boxes[i - 1].value = '';
        focusBox(i - 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        focusBox(i - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        focusBox(i + 1);
      }
    });

    box.addEventListener('paste', (e) => {
      const text = (e.clipboardData || window.clipboardData).getData('text') || '';
      const digits = text.replace(/\D/g, '');
      if (!digits) return;
      e.preventDefault();
      if (digits.length >= boxes.length) {
        fillFrom(0, digits.slice(0, boxes.length));
        boxes[boxes.length - 1].focus();
      } else {
        const next = fillFrom(i, digits);
        focusBox(next);
      }
      maybeAutoSubmit();
    });
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submit();
  });

  async function submit() {
    if (busy) return;
    const passcode = code();
    if (!/^\d{6}$/.test(passcode)) {
      showMessage('Enter all 6 digits of the passcode.');
      focusBox(boxes.findIndex((b) => !b.value));
      return;
    }

    showMessage('');
    setBusy(true);
    let res;
    let data = {};
    try {
      res = await fetch('/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ passcode }),
      });
      data = await res.json().catch(() => ({}));
    } catch {
      setBusy(false);
      showMessage("Can't reach the portal server. Check the connection and try again.");
      return;
    }
    setBusy(false);

    if (res.ok && data.ok) {
      window.location.replace('/');
      return;
    }

    if (res.status === 429 || data.error === 'locked') {
      const m = data.minutes || 15;
      showMessage(`Too many wrong attempts. Try again in ${m} minute${m === 1 ? '' : 's'}.`);
    } else if (data.error === 'invalid') {
      const n = data.attemptsLeft;
      showMessage(`Incorrect passcode. ${n} attempt${n === 1 ? '' : 's'} left before a 15-minute lockout.`);
    } else {
      showMessage('Something went wrong. Try again.');
    }
    shake();
    clearBoxes();
    focusBox(0);
  }

  focusBox(0);
})();
