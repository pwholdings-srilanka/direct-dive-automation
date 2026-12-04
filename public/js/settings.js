// settings.js: Settings page. Zoho Books card (connect / check / disconnect / PDF templates),
// WhatsApp card (QR linking live over SSE, status, disconnect), message template card and send-mode info.

(function () {
  'use strict';
  const { esc, icon, api, toast, busy, confirmDialog, fmtDateTime, ago, errBanner, warnBanner, infoBanner } = window.UI;

  document.getElementById('page-sub').textContent = 'Connect Zoho Books, link WhatsApp and edit the message that goes with each invoice.';
  document.getElementById('content').innerHTML = `
    <div id="flash"></div>
    <div class="grid gap-5 min-[1000px]:grid-cols-2">
      <section class="card" id="zoho-card" aria-label="Zoho Books"></section>
      <section class="card scroll-mt-28" id="whatsapp" aria-label="WhatsApp"></section>
      <section class="card min-[1000px]:col-span-2" id="template-card" aria-label="Message template"></section>
      <section class="card min-[1000px]:col-span-2" id="sending-card" aria-label="Sending"></section>
    </div>`;

  const flash = document.getElementById('flash');

  // ---- ?zoho=connected|error&msg= (read once, then clean the URL) ----------------
  const params = new URLSearchParams(location.search);
  if (params.get('zoho') === 'connected') toast('Zoho Books connected.');
  if (params.get('zoho') === 'error') flash.innerHTML = errBanner("Couldn't connect Zoho Books", params.get('msg') || 'Something went wrong. Try again.');
  if (params.has('zoho')) history.replaceState(null, '', location.pathname + location.hash);

  function cardHead(iconName, title, pillHtml) {
    return `<div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-3">${icon(iconName, 'size-5 text-ink-muted')}<h2 class="card-title">${esc(title)}</h2></div>
      ${pillHtml || ''}</div>`;
  }

  function dl(rows) {
    return `<dl class="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">${rows
      .filter(Boolean)
      .map(([k, v]) => `<dt class="text-ink-muted">${esc(k)}</dt><dd class="font-medium break-words">${v}</dd>`)
      .join('')}</dl>`;
  }

  // ---- Zoho Books -----------------------------------------------------------------------
  const zohoCard = document.getElementById('zoho-card');

  async function loadZoho() {
    const r = await api('/api/zoho/status');
    if (!r.ok) {
      zohoCard.innerHTML = cardHead('book', 'Zoho Books') + errBanner("Couldn't load the Zoho status", r.data.error || 'Try reloading the page.');
      return;
    }
    renderZoho(r.data);
  }

  function renderZoho(s) {
    const pills = {
      not_configured: '<span class="pill warn"><span class="dot"></span>Not set up</span>',
      disconnected: '<span class="pill"><span class="dot"></span>Not connected</span>',
      connected: '<span class="pill ok"><span class="dot"></span>Connected</span>',
      expired: '<span class="pill err"><span class="dot"></span>Expired</span>',
    };
    let body = '';
    if (s.state === 'not_configured') {
      body = `<div class="mt-4">${warnBanner('Zoho Books settings are missing', 'Add these to the environment variables (.env, or cPanel), then restart the portal.')}
        <ul class="list-disc space-y-1 pl-5 text-sm">${s.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>`;
    } else if (s.state === 'disconnected') {
      body = `<p class="mt-3 text-sm text-ink-muted">Connect once to read open invoices and customer phone numbers. You'll approve access on Zoho's website and come back here.</p>
        <div class="mt-5"><a class="btn primary" href="/auth/zoho">${icon('link')}<span>Connect Zoho Books</span></a></div>`;
    } else {
      const expired = s.state === 'expired';
      body = `${expired ? `<div class="mt-4">${warnBanner('The Zoho Books connection has expired', 'Zoho no longer accepts the saved sign-in (for example, access was revoked). Reconnect to continue.')}</div>` : ''}
        ${dl([
          ['Organization', esc(s.orgName || '—')],
          ['Connected since', esc(fmtDateTime(s.connectedAt))],
          ['Last checked', s.lastCheckedAt ? `${esc(ago(s.lastCheckedAt))}` : '—'],
        ])}
        ${s.lastError && !expired ? `<div class="mt-4">${warnBanner('Last check had a problem', s.lastError)}</div>` : ''}
        <div class="mt-5 flex flex-wrap gap-2">
          ${expired ? `<a class="btn primary" href="/auth/zoho">${icon('refresh')}<span>Reconnect</span></a>` : `<button type="button" class="btn" data-check>${icon('refresh')}<span>Check now</span></button>`}
          <button type="button" class="btn danger" data-disconnect>Disconnect</button>
        </div>
        <div class="mt-6 border-t border-hair pt-4" data-templates><div class="sk h-5 w-48"></div></div>`;
    }
    zohoCard.innerHTML = cardHead('book', 'Zoho Books', pills[s.state]) + body;

    const checkBtn = zohoCard.querySelector('[data-check]');
    if (checkBtn)
      checkBtn.addEventListener('click', () =>
        busy(checkBtn, 'Checking…', async () => {
          const r = await api('/api/zoho/check', { method: 'POST' });
          if (r.ok) {
            renderZoho(r.data);
            toast(r.data.lastError ? 'Zoho Books check found a problem.' : 'Zoho Books is working.');
          } else toast(r.data.error || 'Check failed.', 'err');
        })
      );
    const discBtn = zohoCard.querySelector('[data-disconnect]');
    if (discBtn)
      discBtn.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Disconnect Zoho Books?',
          text: "The portal will stop reading invoices until someone connects again. Sent history is kept.",
          okLabel: 'Disconnect',
          danger: true,
        });
        if (!ok) return;
        const r = await api('/api/zoho/disconnect', { method: 'POST' });
        if (r.ok) {
          renderZoho(r.data);
          toast('Zoho Books disconnected.');
        } else toast(r.data.error || "Couldn't disconnect.", 'err');
      });
    const tplBox = zohoCard.querySelector('[data-templates]');
    if (tplBox && s.state === 'connected') loadTemplates(tplBox);
    else if (tplBox) tplBox.remove();
  }

  async function loadTemplates(box) {
    const r = await api('/api/zoho/templates');
    if (!r.ok) {
      box.innerHTML = `<p class="text-sm text-ink-muted">Couldn't check the PDF templates.</p>`;
      return;
    }
    const d = r.data;
    const title = '<div class="mb-2 text-sm font-semibold">Invoice PDF template</div>';
    if (d.error) {
      box.innerHTML = title + `<p class="text-sm text-err">${esc(d.error)}</p>`;
      return;
    }
    if (!d.checks.length) {
      box.innerHTML = title + `<p class="text-sm text-ink-muted">No template is set, so each invoice uses its own template in Zoho. Set ZOHO_PDF_TEMPLATE_DEFAULT to choose one.${d.templates.length ? ` Available: ${esc(d.templates.join(', '))}.` : ''}</p>`;
      return;
    }
    box.innerHTML =
      title +
      `<ul class="space-y-2 text-sm">${d.checks
        .map(
          (c) => `<li class="flex flex-wrap items-start gap-2">
            ${c.matched ? `<span class="pill ok">${icon('check')}Found</span>` : `<span class="pill err">${icon('x')}Not found</span>`}
            <span><span class="text-ink-muted">${esc(c.label)}:</span> <strong>${esc(c.name)}</strong>${c.error ? `<span class="block text-err">${esc(c.error)}</span>` : ''}</span>
          </li>`
        )
        .join('')}</ul>`;
  }

  // ---- WhatsApp ----------------------------------------------------------------------------
  const waCard = document.getElementById('whatsapp');
  let waState = null;
  let countdown = null;

  const steps = `<ol class="mt-3 list-decimal space-y-1 pl-5 text-sm text-ink-muted">
      <li>Open <strong class="text-ink">WhatsApp</strong> on the office phone.</li>
      <li>Tap <strong class="text-ink">Settings</strong> (or ⋮) → <strong class="text-ink">Linked devices</strong>.</li>
      <li>Tap <strong class="text-ink">Link a device</strong> and scan the code shown here.</li>
    </ol>`;

  function waPill(s) {
    if (s.status === 'connected') return '<span class="pill ok"><span class="dot"></span>Connected</span>';
    if (s.status === 'connecting' || s.phase === 'qr') return '<span class="pill warn live"><span class="dot"></span>' + (s.phase === 'qr' ? 'Waiting for scan' : 'Connecting') + '</span>';
    return '<span class="pill"><span class="dot"></span>Not linked</span>';
  }

  function renderWa(s) {
    waState = s;
    clearInterval(countdown);
    let body = '';
    const linkBtn = (label) => `<button type="button" class="btn wa" data-link>${icon('whatsapp')}<span>${esc(label)}</span></button>`;

    if (s.phase === 'connected') {
      body = `${dl([
        ['Connected as', `${esc(s.name || 'WhatsApp')}${s.number ? ` <span class="text-ink-muted">(+${esc(s.number)})</span>` : ''}`],
        ['Linked since', esc(fmtDateTime(s.linkedAt) || '—')],
        ['Connected since', esc(fmtDateTime(s.connectedSince) || '—')],
      ])}
        <div class="mt-5"><button type="button" class="btn danger" data-wa-disconnect>Disconnect</button></div>`;
    } else if (s.phase === 'qr' && s.qrSvg) {
      body = `${steps}
        <div class="mt-4 flex flex-col items-center gap-3">
          <div class="w-[240px] max-w-full rounded-2xl border border-hair bg-white p-4" role="img" aria-label="WhatsApp QR code to scan with the office phone">${s.qrSvg}</div>
          <p class="text-sm text-ink-muted" data-countdown aria-live="off"></p>
        </div>`;
    } else if (s.phase === 'qr_expired') {
      body = `<p class="mt-3 text-sm text-ink-muted">The QR code expired before it was scanned.</p>
        <div class="mt-5">${linkBtn('Get a new code')}</div>`;
    } else if (s.phase === 'starting' || s.phase === 'connecting') {
      body = `<p class="mt-4 flex items-center gap-2 text-sm text-ink-muted"><span class="spin"></span>${s.linked ? 'Reconnecting to WhatsApp… it retries by itself.' : 'Starting WhatsApp…'}</p>
        ${s.linked ? `${dl([['Account', `${esc(s.name || '—')}${s.number ? ` (+${esc(s.number)})` : ''}`]])}
        <div class="mt-5 flex flex-wrap gap-2"><button type="button" class="btn" data-link>${icon('refresh')}<span>Try now</span></button><button type="button" class="btn danger" data-wa-disconnect>Disconnect</button></div>` : ''}`;
    } else if (s.phase === 'logged_out') {
      body = `<div class="mt-4">${errBanner('WhatsApp was unlinked', s.lastError || 'Scan a new QR code to link again.')}</div>${steps}<div class="mt-5">${linkBtn('Link WhatsApp')}</div>`;
    } else {
      body = `${s.lastError ? `<div class="mt-4">${warnBanner('WhatsApp is not connected', s.lastError)}</div>` : ''}
        <p class="mt-3 text-sm text-ink-muted">Link the office WhatsApp once, the same way as WhatsApp Web. Messages are sent from that number.</p>
        ${steps}<div class="mt-5">${linkBtn(s.linked ? 'Reconnect' : 'Link WhatsApp')}</div>`;
    }

    waCard.innerHTML = cardHead('whatsapp', 'WhatsApp', waPill(s)) + `<div aria-live="polite">${body}</div>`;

    const cd = waCard.querySelector('[data-countdown]');
    if (cd && s.qrExpiresAt) {
      const tick = () => {
        const left = Math.max(0, Math.round((Date.parse(s.qrExpiresAt) - Date.now()) / 1000));
        cd.textContent = left > 0 ? `Code refreshes in ${left} s` : 'Getting a new code…';
      };
      tick();
      countdown = setInterval(tick, 1000);
    }
    const link = waCard.querySelector('[data-link]');
    if (link)
      link.addEventListener('click', () =>
        busy(link, 'Starting…', async () => {
          const r = await api('/api/whatsapp/link', { method: 'POST' });
          if (!r.ok) toast(r.data.error || "Couldn't start linking.", 'err');
          else renderWa(r.data);
        })
      );
    const disc = waCard.querySelector('[data-wa-disconnect]');
    if (disc)
      disc.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Disconnect WhatsApp?',
          text: "You'll need to scan a new QR code to send again.",
          okLabel: 'Disconnect',
          danger: true,
        });
        if (!ok) return;
        const r = await api('/api/whatsapp/disconnect', { method: 'POST' });
        if (r.ok) {
          renderWa(r.data);
          toast('WhatsApp disconnected.');
        } else toast(r.data.error || "Couldn't disconnect.", 'err');
      });
  }

  function watchWhatsApp() {
    waCard.innerHTML = cardHead('whatsapp', 'WhatsApp') + '<div class="mt-4 space-y-2"><div class="sk h-5 w-2/3"></div><div class="sk h-5 w-1/2"></div></div>';
    const es = new EventSource('/api/whatsapp/events');
    es.onmessage = (e) => {
      try {
        renderWa(JSON.parse(e.data));
      } catch {
        /* ignore bad frame */
      }
    };
    es.onerror = async () => {
      // EventSource retries by itself; meanwhile show the latest known status.
      if (!waState) {
        const r = await api('/api/whatsapp/status');
        if (r.ok) renderWa(r.data);
      }
    };
  }

  // ---- Sending (read-only info) -----------------------------------------------------------------
  async function loadSending() {
    const el = document.getElementById('sending-card');
    const r = await api('/api/send/config');
    if (!r.ok) {
      el.innerHTML = cardHead('send', 'Sending') + errBanner("Couldn't load the send settings", r.data.error || '');
      return;
    }
    const c = r.data;
    const pill = c.testMode ? '<span class="pill warn"><span class="dot"></span>Test mode</span>' : '<span class="pill ok"><span class="dot"></span>Live</span>';
    el.innerHTML =
      cardHead('send', 'Sending', pill) +
      (c.testMode
        ? `<div class="mt-4">${
            c.testPhone
              ? infoBanner('Test mode is on', `Every message goes to your test number ${c.testPhone} instead of the customer, and test sends never mark an invoice as sent.`)
              : errBanner('Test mode is on, but TEST_PHONE is not set', 'Add TEST_PHONE to the environment variables and restart the portal. Sending is blocked until then.')
          }</div>`
        : `<div class="mt-4">${warnBanner('Live mode', 'Messages go to the real customers.')}</div>`) +
      dl([
        ['Mode', c.testMode ? 'Test (SEND_MODE is not "live")' : 'Live (SEND_MODE=live)'],
        ['Pause between messages', `${esc(c.delayMin)}–${esc(c.delayMax)} seconds, at random`],
      ]) +
      `<p class="mt-4 text-sm text-ink-muted">These come from the environment variables (SEND_MODE, TEST_PHONE, SEND_DELAY_MIN, SEND_DELAY_MAX). Change them there and restart the portal.</p>`;
  }

  loadZoho();
  watchWhatsApp();
  window.TemplateEditor.mount(document.getElementById('template-card'));
  loadSending();
  if (location.hash === '#whatsapp') setTimeout(() => waCard.scrollIntoView({ block: 'start' }), 300);
})();
