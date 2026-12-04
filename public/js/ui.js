// ui.js: window.UI, small shared helpers for every logged-in page.
// Icons (inline SVG sprite), HTML escaping, money/date formatting, api() fetch wrapper,
// toasts, busy buttons, dialogs/modals, banners and empty states.
// Keep full Tailwind class names in this file (never build them from pieces).

(function () {
  'use strict';

  // ---- Icons ---------------------------------------------------------------
  const ICONS = {
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
    sent: '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/>',
    plug: '<path d="M12 22v-5"/><path d="M9 8V2M15 8V2"/><path d="M18 8v5a6 6 0 0 1-12 0V8z"/>',
    out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    checks: '<path d="M18 6 7 17l-5-5"/><path d="m22 10-7.5 7.5L13 16"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
    book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    send: '<path d="m3 3 18 9-18 9 3-9z"/><path d="M6 12h15"/>',
    whatsapp: '<path fill="currentColor" stroke="none" d="M20.52 3.45A11.8 11.8 0 0 0 12.04 0C5.48 0 .14 5.34.14 11.9c0 2.1.55 4.14 1.59 5.95L.04 24l6.3-1.65a11.9 11.9 0 0 0 5.7 1.45c6.56 0 11.9-5.34 11.9-11.9 0-3.18-1.24-6.17-3.42-8.45zM12.04 21.8a9.87 9.87 0 0 1-5.03-1.38l-.36-.22-3.74.98 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.88 9.89-9.88 2.64 0 5.12 1.03 7 2.9a9.83 9.83 0 0 1 2.9 7c0 5.45-4.44 9.88-9.9 9.88zm5.43-7.4c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.4-1.47-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.44-.52.15-.18.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.61-.92-2.2-.24-.59-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.21 3.08.15.2 2.1 3.2 5.08 4.49.71.3 1.26.49 1.7.63.71.22 1.36.19 1.87.12.57-.09 1.76-.72 2-1.42.25-.69.25-1.29.18-1.41-.08-.13-.28-.2-.57-.35z"/>',
  };

  function icon(name, cls) {
    const body = ICONS[name] || ICONS.info;
    return `<svg class="${cls || ''}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  }

  // ---- Text and formatting ---------------------------------------------------
  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // "LKR 76,500.00": currency code first, 2 decimals, thousands separators.
  function money(amount, currency) {
    const n = Number(amount) || 0;
    const text = n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return currency ? `${currency} ${text}` : text;
  }

  function toDate(value) {
    if (!value) return null;
    // Plain YYYY-MM-DD dates are local days, not UTC midnight.
    const d = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + 'T00:00:00') : new Date(value);
    return isNaN(d) ? null : d;
  }

  function fmtDate(value) {
    const d = toDate(value);
    return d ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  }
  function fmtTime(value) {
    const d = toDate(value);
    return d ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';
  }
  function fmtDateTime(value) {
    const d = toDate(value);
    return d ? `${fmtDate(d)}, ${fmtTime(d)}` : '';
  }
  // "Today", "Yesterday", or "Mon 4 May".
  function fmtDay(value) {
    const d = toDate(value);
    if (!d) return '';
    const today = new Date();
    const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((start(today) - start(d)) / 86400000);
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Yesterday';
    return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  }
  function ago(value) {
    const d = toDate(value);
    if (!d) return '';
    const s = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
    if (s < 45) return 'just now';
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} h ago`;
    const days = Math.round(h / 24);
    return days === 1 ? 'yesterday' : `${days} days ago`;
  }

  // ---- API -----------------------------------------------------------------
  // Returns {ok, status, data}. Never throws; a network failure gives status 0.
  async function api(url, opts = {}) {
    const init = { method: opts.method || 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' } };
    if (opts.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    let res;
    try {
      res = await fetch(url, init);
    } catch {
      return { ok: false, status: 0, data: { error: "Can't reach the portal server. Check the connection and try again." } };
    }
    if (res.status === 401) {
      window.location.href = '/login';
      return { ok: false, status: 401, data: { error: 'unauthorized' } };
    }
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    return { ok: res.ok, status: res.status, data };
  }

  // ---- Toasts --------------------------------------------------------------
  function toast(text, kind) {
    let wrap = document.querySelector('.toasts');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'toasts';
      wrap.setAttribute('role', 'status');
      wrap.setAttribute('aria-live', 'polite');
      document.body.appendChild(wrap);
    }
    const el = document.createElement('div');
    el.className = kind === 'err' ? 'toast err' : 'toast';
    el.textContent = text;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 4500);
  }

  // Shows a spinner + label on the button while fn() runs. Returns fn's result.
  async function busy(button, label, fn) {
    const original = button.innerHTML;
    const wasDisabled = button.disabled;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.innerHTML = `<span class="spin" aria-hidden="true"></span><span>${esc(label)}</span>`;
    try {
      return await fn();
    } finally {
      button.innerHTML = original;
      button.disabled = wasDisabled;
      button.removeAttribute('aria-busy');
    }
  }

  // ---- Modals --------------------------------------------------------------
  // modal({title, body (html), footer (html), size: 'narrow'|'wide'|'', closable: true})
  // Returns {el, close, setClosable}. Focus is trapped; Esc / backdrop close only when closable.
  function modal(opts) {
    const prevFocus = document.activeElement;
    const scrim = document.createElement('div');
    scrim.className = 'scrim';
    const sizeCls = opts.size === 'narrow' ? 'modal narrow' : opts.size === 'wide' ? 'modal wide' : 'modal';
    const titleId = 'm' + Math.random().toString(36).slice(2, 8);
    scrim.innerHTML = `
      <div class="${sizeCls}" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
        <div class="modal-h">
          <div class="min-w-0"><h2 id="${titleId}">${esc(opts.title || '')}</h2>${opts.subtitle ? `<p class="mt-0.5 text-sm text-ink-muted">${opts.subtitle}</p>` : ''}</div>
          <button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button>
        </div>
        <div class="modal-b">${opts.body || ''}</div>
        ${opts.footer ? `<div class="modal-f">${opts.footer}</div>` : ''}
      </div>`;
    let closable = opts.closable !== false;
    let closed = false;
    const closeBtn = scrim.querySelector('[data-close]');
    closeBtn.hidden = !closable;

    function close() {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey, true);
      scrim.remove();
      document.body.style.overflow = '';
      if (prevFocus && prevFocus.focus) prevFocus.focus();
      if (opts.onClose) opts.onClose();
    }
    function onKey(e) {
      if (e.key === 'Escape' && closable) {
        e.preventDefault();
        close();
      } else if (e.key === 'Tab') {
        const f = Array.from(scrim.querySelectorAll('button, [href], input, select, textarea, iframe, [tabindex]:not([tabindex="-1"])')).filter(
          (x) => !x.disabled && !x.hidden && x.offsetParent !== null
        );
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    scrim.addEventListener('mousedown', (e) => {
      if (e.target === scrim && closable) close();
    });
    closeBtn.addEventListener('click', () => closable && close());
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(scrim);
    document.body.style.overflow = 'hidden';
    const focusTarget = scrim.querySelector('[autofocus]') || scrim.querySelector('.modal-f .btn.primary, .modal-f .btn') || closeBtn;
    setTimeout(() => focusTarget && focusTarget.focus(), 0);

    return {
      el: scrim,
      close,
      setClosable(v) {
        closable = v;
        closeBtn.hidden = !v;
      },
    };
  }

  // Resolves true (OK) or false (Cancel / Esc).
  function confirmDialog({ title, text, okLabel = 'OK', cancelLabel = 'Cancel', danger = false }) {
    return new Promise((resolve) => {
      let result = false;
      const m = modal({
        title,
        size: 'narrow',
        body: `<p class="text-sm text-ink-muted">${esc(text || '')}</p>`,
        footer: `<button type="button" class="btn" data-cancel>${esc(cancelLabel)}</button>
                 <button type="button" class="${danger ? 'btn primary' : 'btn primary'}" data-ok>${esc(okLabel)}</button>`,
        onClose: () => resolve(result),
      });
      m.el.querySelector('[data-cancel]').addEventListener('click', () => m.close());
      m.el.querySelector('[data-ok]').addEventListener('click', () => {
        result = true;
        m.close();
      });
    });
  }

  // ---- Banners and empty states (return HTML strings) ------------------------
  function banner(kind, iconName, title, text, actionsHtml) {
    const cls = kind === 'err' ? 'banner err' : kind === 'warn' ? 'banner warn' : 'banner info';
    return `<div class="${cls}" role="${kind === 'err' ? 'alert' : 'status'}">
      ${icon(iconName)}
      <div class="banner-body"><div class="banner-title">${esc(title)}</div>${text ? `<div class="mt-0.5">${esc(text)}</div>` : ''}</div>
      ${actionsHtml ? `<div class="banner-actions">${actionsHtml}</div>` : ''}
    </div>`;
  }
  const errBanner = (title, text, actions) => banner('err', 'alert', title, text, actions);
  const warnBanner = (title, text, actions) => banner('warn', 'alert', title, text, actions);
  const infoBanner = (title, text, actions) => banner('info', 'info', title, text, actions);

  function emptyBox(iconName, title, text, actionHtml) {
    return `<div class="empty">${icon(iconName)}<h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${actionHtml || ''}</div>`;
  }

  // WhatsApp-style message bubble: a PDF "document" row, then the text (already-safe HTML), then the time.
  function waBubble(fileName, textHtml) {
    const time = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    return `<div class="wa-chat"><div class="wa-bubble">
      <div class="wa-doc"><span class="wa-doc-icon">PDF</span><div class="min-w-0"><div class="truncate font-semibold">${esc(fileName)}</div><div class="text-xs text-[#667781]">Invoice from Zoho Books</div></div></div>
      <div class="wa-text">${textHtml}</div>
      <div class="wa-meta">${esc(time)} ✓✓</div>
    </div></div>`;
  }

  window.UI = {
    icon, esc, money, fmtDate, fmtTime, fmtDateTime, fmtDay, ago, toDate,
    api, toast, busy, modal, confirmDialog,
    errBanner, warnBanner, infoBanner, emptyBox, waBubble,
  };
})();
