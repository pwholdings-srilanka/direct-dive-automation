// send.js: window.Sender. The confirm window (message editor + live WhatsApp preview + recipients)
// and the live progress window (SSE) for a send job.
//   Sender.send(list, {resend, onDone, text})   list: [{id, number, name, phone, amount, currency}]
//   Sender.resumeIfRunning(onDone)              reopens the progress window if a job is running

(function () {
  'use strict';
  const { esc, icon, api, toast, busy, money, modal, errBanner, infoBanner } = window.UI;
  const TE = window.TemplateEditor || null;

  function totals(list) {
    const by = {};
    for (const i of list) by[i.currency || ''] = (by[i.currency || ''] || 0) + (Number(i.amount) || 0);
    return Object.entries(by)
      .map(([c, v]) => money(v, c))
      .join(' + ');
  }

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  // ---- Status pills -------------------------------------------------------------------
  function statusPill(status) {
    switch (status) {
      case 'queued':
        return '<span class="pill">Queued</span>';
      case 'sending':
        return '<span class="pill warn"><span class="spin size-3 border-[1.5px]"></span>Sending…</span>';
      case 'sent':
        return `<span class="pill ok">${icon('check')}Sent</span>`;
      case 'delivered':
        return `<span class="pill ok">${icon('checks')}Delivered</span>`;
      case 'read':
        return `<span class="pill info">${icon('checks')}Read</span>`;
      case 'failed':
        return `<span class="pill err">${icon('x')}Failed</span>`;
      default:
        return `<span class="pill">${esc(status)}</span>`;
    }
  }

  // ---- Confirm window ------------------------------------------------------------------------
  async function send(list, opts = {}) {
    if (!list || !list.length) return;
    const [cfgRes, tplRes, pdfRes] = await Promise.all([api('/api/send/config'), api('/api/template'), api('/api/zoho/templates')]);
    if (!cfgRes.ok) {
      toast(cfgRes.data.error || "Couldn't load the send settings.", 'err');
      return;
    }
    const cfg = cfgRes.data;
    if (cfg.activeJob) {
      toast('A send is already running. Showing its progress.');
      openProgress(cfg.activeJob, opts);
      return;
    }
    const variables = tplRes.ok ? tplRes.data.variables : {};
    const maxLength = tplRes.ok ? tplRes.data.maxLength : 1000;
    const original = opts.text != null ? opts.text : tplRes.ok ? tplRes.data.text : '';
    const n = list.length;
    const first = list[0];
    const noTestPhone = cfg.testMode && !cfg.testPhone;

    // PDF template choices (from Zoho). "Automatic" = configured default/rules, or the invoice's own.
    const pdf = pdfRes.ok ? pdfRes.data : null;
    const pdfList = pdf && Array.isArray(pdf.list) ? pdf.list : [];
    const autoLabel = pdf && pdf.configured && pdf.configured.default
      ? `Automatic: ${pdf.configured.default}${pdf.configured.rules && pdf.configured.rules.length ? ' (+ prefix rules)' : ''}`
      : "Automatic: each invoice's own template";
    const chosen = opts.pdfTemplateId && pdfList.some((t) => t.id === opts.pdfTemplateId) ? opts.pdfTemplateId : '';
    const pdfSelect = pdfList.length
      ? `<select id="send-pdf" class="input" aria-describedby="send-pdf-hint">
          <option value="">${esc(autoLabel)}</option>
          ${pdfList.map((t) => `<option value="${esc(t.id)}" ${t.id === chosen ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
        </select>`
      : `<select id="send-pdf" class="input" disabled aria-describedby="send-pdf-hint"><option value="">${esc(autoLabel)}</option></select>`;
    const pdfHint = pdfList.length
      ? 'Used for every invoice in this send. The invoice in Zoho Books is switched to this template.'
      : (pdf && pdf.error) || "Couldn't load the templates from Zoho Books, so the automatic choice is used.";

    const recipients = list
      .map(
        (i) => `<li class="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 py-2">
          <span class="min-w-0"><span class="font-medium">${esc(i.name)}</span> <span class="text-ink-muted">· ${esc(i.number)}</span></span>
          <span class="flex items-center gap-4 text-ink-muted"><span>${esc(i.phone || '')}</span><span class="font-semibold text-ink tabular-nums">${esc(money(i.amount, i.currency))}</span></span>
        </li>`
      )
      .join('');

    const m = modal({
      title: `Send ${plural(n, 'invoice', 'invoices')} on WhatsApp?`,
      subtitle: `Total ${esc(totals(list))}`,
      size: 'wide',
      body: `
        <div data-msg></div>
        ${
          cfg.testMode
            ? noTestPhone
              ? errBanner('Test mode is on, but TEST_PHONE is not set', 'Add TEST_PHONE to the environment variables and restart the portal.')
              : infoBanner('Test mode is on', `Every message goes to your test number ${cfg.testPhone}, not to the customers. Test sends don't mark invoices as sent.`)
            : ''
        }
        <div class="grid gap-6 min-[860px]:grid-cols-2">
          <div>
            <div class="mb-1.5 flex items-center justify-between gap-2"><label class="label mb-0" for="send-text">Message template</label>
              <button type="button" class="btn ghost sm" data-undo hidden>Undo changes</button></div>
            <textarea id="send-text" class="tpl" rows="8" aria-describedby="send-count send-err"></textarea>
            <div class="mt-1.5 flex items-center justify-between gap-3 text-xs">
              <span id="send-err" class="font-medium text-err" role="alert"></span>
              <span id="send-count" class="ml-auto tabular-nums text-ink-muted"></span>
            </div>
            <div class="mt-2 flex flex-wrap gap-1.5" data-chips>${TE ? TE.chipsHtml(variables) : ''}</div>
            <label class="mt-4 flex items-start gap-2.5 text-sm">
              <input type="checkbox" class="mt-0.5 size-4 accent-brand-primary" data-save-default>
              <span><span class="font-medium">Also save as the default message</span><span class="block text-ink-muted">Otherwise changes are used for this send only.</span></span>
            </label>
            <p class="mt-2 text-sm text-ink-muted" data-readonly hidden>Editing needs the updated server. Restart the portal.</p>
          </div>
          <div>
            <div class="label">Preview for ${esc(first.name)}</div>
            <div data-preview aria-live="polite"><div class="sk h-48 w-full rounded-2xl"></div></div>
            <div class="mt-5">
              <label class="label" for="send-pdf">Invoice PDF template</label>
              ${pdfSelect}
              <p id="send-pdf-hint" class="mt-1.5 text-xs text-ink-muted">${esc(pdfHint)}</p>
            </div>
          </div>
        </div>
        <div class="mt-6">
          <div class="label">Recipients (${n})</div>
          <ul class="max-h-56 divide-y divide-hair overflow-auto rounded-xl border border-hair px-4 text-sm">${recipients}</ul>
        </div>`,
      footer: `<p class="mr-auto text-xs text-ink-muted">Sent one at a time, ${esc(cfg.delayMin)}–${esc(cfg.delayMax)} seconds apart, to keep your WhatsApp number safe.</p>
        <button type="button" class="btn" data-cancel>Cancel</button>
        <button type="button" class="btn primary" data-send ${noTestPhone ? 'disabled' : ''}>${icon('whatsapp')}<span>Send ${plural(n, 'invoice', 'invoices')}</span></button>`,
    });

    const el = m.el;
    const ta = el.querySelector('#send-text');
    const errEl = el.querySelector('#send-err');
    const count = el.querySelector('#send-count');
    const undo = el.querySelector('[data-undo]');
    const sendBtn = el.querySelector('[data-send]');
    const previewEl = el.querySelector('[data-preview]');
    const msg = el.querySelector('[data-msg]');
    const saveDefault = el.querySelector('[data-save-default]');
    ta.value = original;

    let seq = 0;
    let timer = null;
    let invalid = false;

    function localCheck() {
      const text = ta.value;
      const err = TE ? TE.validate(text, variables, maxLength) : null;
      count.textContent = `${text.length} / ${maxLength}`;
      count.classList.toggle('text-err', text.length > maxLength);
      undo.hidden = text === original;
      invalid = Boolean(err);
      errEl.textContent = err || '';
      ta.setAttribute('aria-invalid', err ? 'true' : 'false');
      sendBtn.disabled = invalid || noTestPhone;
      return !err;
    }

    async function loadPreview() {
      const mine = ++seq;
      const text = ta.value;
      const r = await api('/api/send/preview', { method: 'POST', body: { invoiceId: first.id, text } });
      if (mine !== seq) return; // an older response arrived late
      if (!r.ok) {
        if (r.status === 400) {
          errEl.textContent = r.data.error || 'This message is not valid.';
          invalid = true;
          sendBtn.disabled = true;
        } else {
          previewEl.innerHTML = `<p class="rounded-xl bg-soft p-4 text-sm text-ink-muted">${esc(r.data.error || "Couldn't load the preview.")}</p>`;
        }
        return;
      }
      if (!('template' in r.data)) {
        // Old server: show the template read-only.
        ta.readOnly = true;
        el.querySelector('[data-readonly]').hidden = false;
        el.querySelector('[data-chips]').hidden = true;
      }
      previewEl.innerHTML = UI.waBubble(r.data.fileName || `${first.number}.pdf`, esc(r.data.text || ''));
    }

    ta.addEventListener('input', () => {
      clearTimeout(timer);
      if (localCheck()) timer = setTimeout(loadPreview, 300);
    });
    el.querySelectorAll('[data-insert]').forEach((b) =>
      b.addEventListener('click', () => {
        if (ta.readOnly) return;
        ta.focus();
        ta.setRangeText(`{${b.dataset.insert}}`, ta.selectionStart, ta.selectionEnd, 'end');
        ta.dispatchEvent(new Event('input'));
      })
    );
    undo.addEventListener('click', () => {
      ta.value = original;
      ta.dispatchEvent(new Event('input'));
    });
    el.querySelector('[data-cancel]').addEventListener('click', () => m.close());

    sendBtn.addEventListener('click', () =>
      busy(sendBtn, 'Starting…', async () => {
        msg.innerHTML = '';
        if (!localCheck()) return;
        const text = ta.value;
        const changed = text !== (tplRes.ok ? tplRes.data.text : original);
        if (saveDefault.checked && changed) {
          const s = await api('/api/template', { method: 'PUT', body: { text } });
          if (!s.ok) {
            msg.innerHTML = errBanner("Couldn't save the default message", s.data.error || 'Try again.');
            return;
          }
        }
        const body = { invoiceIds: list.map((i) => i.id), resend: Boolean(opts.resend) };
        if (changed && !saveDefault.checked) body.text = text;
        const pdfTemplateId = el.querySelector('#send-pdf').value;
        if (pdfTemplateId) body.pdfTemplateId = pdfTemplateId;
        const r = await api('/api/send', { method: 'POST', body });
        if (!r.ok) {
          msg.innerHTML = errBanner("Couldn't start sending", r.data.error || 'Try again.');
          return;
        }
        const sk = r.data.skipped || {};
        const skippedMsg = [
          sk.alreadySent ? `${sk.alreadySent} already sent` : '',
          sk.noPhone ? `${sk.noPhone} without a mobile number` : '',
          sk.notFound ? `${sk.notFound} no longer open in Zoho` : '',
        ].filter(Boolean);
        if (skippedMsg.length) toast(`Skipped ${skippedMsg.join(', ')}.`);
        m.close();
        openProgress(r.data.jobId, { ...opts, text: changed ? text : null, pdfTemplateId: pdfTemplateId || null });
      })
    );

    localCheck();
    loadPreview();
    setTimeout(() => ta.focus(), 50);
  }

  // ---- Progress window ---------------------------------------------------------------------------
  function openProgress(jobId, opts = {}) {
    let snap = null;
    let es = null;
    let closedByUser = false;

    const m = modal({
      title: 'Sending…',
      size: '',
      closable: false,
      body: `<p class="text-sm font-medium" data-line aria-live="polite">Starting…</p>
        <div class="mt-3 h-2 overflow-hidden rounded-full bg-soft" role="progressbar" aria-valuemin="0" data-bar-wrap>
          <div class="h-full rounded-full bg-ok transition-[width] duration-300" style="width:0%" data-bar></div></div>
        <div data-test class="mt-3"></div>
        <ul class="mt-4 divide-y divide-hair rounded-xl border border-hair px-4 text-sm" data-items></ul>`,
      footer: `<div class="flex flex-wrap justify-end gap-2" data-foot></div>`,
      onClose: () => {
        closedByUser = true;
        if (es) es.close();
        if (opts.onDone) opts.onDone();
      },
    });
    const el = m.el;
    const titleEl = el.querySelector('.modal-h h2');

    function render(s) {
      snap = s;
      const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
      el.querySelector('[data-bar]').style.width = pct + '%';
      const wrap = el.querySelector('[data-bar-wrap]');
      wrap.setAttribute('aria-valuemax', String(s.total));
      wrap.setAttribute('aria-valuenow', String(s.done));
      el.querySelector('[data-test]').innerHTML = s.testMode
        ? '<span class="pill warn">Test mode: messages go to your test number</span>'
        : '';

      const line = el.querySelector('[data-line]');
      if (s.running) {
        const current = Math.min(s.done + 1, s.total);
        titleEl.textContent = s.stopping ? 'Stopping after the current message…' : `Sending ${current} of ${s.total}…`;
        line.textContent = `${s.ok} sent · ${s.failed} failed · ${s.total - s.done} to go`;
      } else {
        titleEl.textContent = s.stopped
          ? `Stopped: ${plural(s.ok, 'invoice', 'invoices')} sent`
          : s.failed
          ? `Done: ${s.ok} sent, ${s.failed} failed`
          : `Done: ${plural(s.ok, 'invoice', 'invoices')} sent`;
        line.textContent = s.stopped ? 'The rest were not sent and stay on the Unsent page.' : 'Delivery ticks keep updating while this window is open.';
      }

      el.querySelector('[data-items]').innerHTML = s.items
        .map(
          (i) => `<li class="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2.5">
            <div class="min-w-0"><div><span class="font-medium">${esc(i.name)}</span> <span class="text-ink-muted">· ${esc(i.number)}</span></div>
              <div class="text-xs text-ink-muted">${esc(i.phone || '')} · ${esc(money(i.amount, i.currency))}</div>
              ${i.error ? `<div class="mt-0.5 text-xs text-err">${esc(i.error)}</div>` : ''}</div>
            ${statusPill(i.status)}
          </li>`
        )
        .join('');

      const foot = el.querySelector('[data-foot]');
      if (s.running) {
        m.setClosable(false);
        foot.innerHTML = `<button type="button" class="btn" data-stop ${s.stopping ? 'disabled' : ''}>${s.stopping ? 'Stopping…' : 'Stop after current'}</button>`;
        const stopBtn = foot.querySelector('[data-stop]');
        if (stopBtn && !s.stopping)
          stopBtn.addEventListener('click', async () => {
            stopBtn.disabled = true;
            stopBtn.textContent = 'Stopping…';
            const r = await api(`/api/send/${jobId}/stop`, { method: 'POST' });
            if (r.ok) render(r.data);
          });
      } else {
        m.setClosable(true);
        const failed = s.items.filter((i) => i.status === 'failed');
        foot.innerHTML = `
          ${failed.length ? `<button type="button" class="btn" data-retry>${icon('refresh')}<span>Retry ${failed.length} failed</span></button>` : ''}
          <a class="btn" href="/sent">View sent invoices</a>
          <button type="button" class="btn primary" data-done>Done</button>`;
        foot.querySelector('[data-done]').addEventListener('click', () => m.close());
        const retry = foot.querySelector('[data-retry]');
        if (retry)
          retry.addEventListener('click', () => {
            const again = failed.map((i) => ({ id: i.invoiceId, number: i.number, name: i.name, phone: i.phone, amount: i.amount, currency: i.currency }));
            const onDone = opts.onDone;
            opts.onDone = null; // the retry window will call it
            m.close();
            send(again, { resend: true, onDone, text: opts.text, pdfTemplateId: opts.pdfTemplateId });
          });
      }
    }

    async function fetchOnce() {
      const r = await api(`/api/send/${jobId}`);
      if (r.ok) render(r.data);
      return r.ok ? r.data : null;
    }

    function connect() {
      if (closedByUser) return;
      es = new EventSource(`/api/send/${jobId}/events`);
      es.onmessage = (e) => {
        try {
          render(JSON.parse(e.data));
        } catch {
          /* ignore */
        }
      };
      es.onerror = async () => {
        es.close();
        const s = await fetchOnce();
        if (!closedByUser && (!s || s.running)) setTimeout(connect, 3000);
        else if (!closedByUser && s && !s.running) setTimeout(connect, 15000); // keep ticks updating
      };
    }
    connect();
    return m;
  }

  async function resumeIfRunning(onDone) {
    const r = await api('/api/send/config');
    if (r.ok && r.data.activeJob) openProgress(r.data.activeJob, { onDone });
  }

  window.Sender = { send, resumeIfRunning, openProgress, statusPill };
})();
