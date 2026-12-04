// unsent.js: Unsent invoices page. Lists open Zoho invoices not yet sent, with filters (?filter=), search,
// selection of ready rows, PDF preview, and Send (opens the Sender confirm window).

(function () {
  'use strict';
  const { esc, icon, api, toast, busy, money, fmtDate, ago, modal, errBanner, warnBanner, infoBanner, emptyBox } = window.UI;

  const FILTERS = [
    { key: 'all', label: 'All' },
    { key: 'ready', label: 'Ready to send' },
    { key: 'overdue', label: 'Overdue' },
    { key: 'missing', label: 'Missing phone' },
  ];
  const isReady = (i) => Boolean(i.phone) && !i.phoneProblem;
  const matchers = {
    all: () => true,
    ready: isReady,
    overdue: (i) => i.overdue,
    missing: (i) => !isReady(i),
  };

  const params = new URLSearchParams(location.search);
  let filter = FILTERS.some((f) => f.key === params.get('filter')) ? params.get('filter') : 'all';
  let search = '';
  let data = null; // {syncedAt, currency, invoices}
  let waConnected = false;
  let cfg = null;
  const selected = new Set();

  const sub = document.getElementById('page-sub');
  const actions = document.getElementById('page-actions');
  const content = document.getElementById('content');

  actions.innerHTML = `<button type="button" class="btn" data-sync>${icon('refresh')}<span>Sync from Zoho</span></button>`;
  const syncBtn = actions.querySelector('[data-sync]');
  syncBtn.addEventListener('click', () => busy(syncBtn, 'Syncing…', () => load(true)));

  content.innerHTML = `
    <div data-banners></div>
    <div class="card p-0! overflow-hidden">
      <div class="flex flex-wrap items-center gap-3 border-b border-hair px-5 py-4 min-[600px]:px-[30px]">
        <div class="flex flex-wrap gap-2" data-chips role="group" aria-label="Filter invoices"></div>
        <div class="relative ml-auto w-full min-[720px]:w-72">
          <span class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-muted">${icon('search', 'size-4')}</span>
          <input type="search" class="input pl-9" placeholder="Search name, invoice # or phone" aria-label="Search invoices" data-search>
        </div>
        <button type="button" class="chip min-[720px]:hidden" data-select-ready>Select all ready</button>
      </div>
      <div data-table></div>
    </div>
    <div class="selbar" data-selbar hidden><div>
      <span class="text-sm font-semibold" data-sel-text aria-live="polite"></span>
      <button type="button" class="btn ghost sm" data-clear>Clear</button>
      <span class="ml-auto" data-send-wrap><button type="button" class="btn wa" data-send>${icon('whatsapp')}<span></span></button></span>
    </div></div>`;

  const banners = content.querySelector('[data-banners]');
  const chips = content.querySelector('[data-chips]');
  const tableEl = content.querySelector('[data-table]');
  const selbar = content.querySelector('[data-selbar]');
  const searchInput = content.querySelector('[data-search]');

  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      search = searchInput.value.trim().toLowerCase();
      renderTable();
    }, 150);
  });
  content.querySelector('[data-clear]').addEventListener('click', () => {
    selected.clear();
    renderTable();
  });
  content.querySelector('[data-select-ready]').addEventListener('click', () => {
    visible().filter(isReady).forEach((i) => selected.add(i.id));
    renderTable();
  });
  content.querySelector('[data-send]').addEventListener('click', () => {
    const list = data.invoices.filter((i) => selected.has(i.id) && isReady(i));
    if (!list.length) return;
    if (list.length > 100) {
      toast('You can send at most 100 invoices at once. Select fewer.', 'err');
      return;
    }
    window.Sender.send(list, {
      onDone: () => {
        selected.clear();
        load(false);
      },
    });
  });

  function visible() {
    if (!data) return [];
    const digits = search.replace(/\D/g, '');
    return data.invoices.filter(matchers[filter]).filter((i) => {
      if (!search) return true;
      return (
        String(i.name || '').toLowerCase().includes(search) ||
        String(i.number || '').toLowerCase().includes(search) ||
        (digits.length >= 3 && String(i.phone || '').replace(/\D/g, '').includes(digits))
      );
    });
  }

  function renderChips() {
    chips.innerHTML = FILTERS.map((f) => {
      const n = data ? data.invoices.filter(matchers[f.key]).length : 0;
      return `<button type="button" class="chip" data-filter="${f.key}" aria-pressed="${f.key === filter}">${esc(f.label)}<span class="count">${n}</span></button>`;
    }).join('');
    chips.querySelectorAll('[data-filter]').forEach((b) =>
      b.addEventListener('click', () => {
        filter = b.dataset.filter;
        const p = new URLSearchParams(location.search);
        if (filter === 'all') p.delete('filter');
        else p.set('filter', filter);
        history.replaceState(null, '', location.pathname + (p.toString() ? '?' + p : ''));
        renderChips();
        renderTable();
      })
    );
  }

  function phoneCell(i) {
    if (isReady(i)) return `<span class="tabular-nums">${esc(i.phone)}</span>`;
    const labels = { missing: 'No mobile number', landline: 'Landline only', invalid: 'Invalid number' };
    const extra = i.phoneProblem === 'landline' ? ` <span class="text-ink-muted">${esc(i.phone)}</span>` : i.phoneRaw ? ` <span class="text-ink-muted">“${esc(i.phoneRaw)}”</span>` : '';
    return `<span class="inline-flex flex-wrap items-center gap-1.5"><span class="pill warn">${icon('alert')}${esc(labels[i.phoneProblem] || 'No phone')}</span>${extra}</span>`;
  }

  function renderTable() {
    const rows = visible();
    if (!data) return;
    if (!data.invoices.length) {
      tableEl.innerHTML = emptyBox('checks', 'All caught up', 'Every open invoice has been sent.');
      updateSelbar();
      return;
    }
    if (!rows.length) {
      tableEl.innerHTML = emptyBox('search', 'No invoices match', 'Try a different filter or search.');
      updateSelbar();
      return;
    }
    const ready = rows.filter(isReady);
    const allSel = ready.length > 0 && ready.every((i) => selected.has(i.id));
    tableEl.innerHTML = `<div class="overflow-x-auto px-5 pt-5 pb-2 min-[600px]:px-[30px]"><table class="tbl">
      <thead><tr>
        <th class="w-10"><input type="checkbox" class="size-4 accent-brand-primary" data-all aria-label="Select all ready invoices shown" ${allSel ? 'checked' : ''} ${ready.length ? '' : 'disabled'}></th>
        <th>Invoice</th><th>Customer</th><th>WhatsApp number</th><th class="num">Balance due</th><th>Due</th><th class="w-12"><span class="sr-only">Preview</span></th>
      </tr></thead>
      <tbody>${rows
        .map((i) => {
          const can = isReady(i);
          return `<tr>
            <td class="cell-check"><input type="checkbox" class="size-4 accent-brand-primary" data-id="${esc(i.id)}" ${selected.has(i.id) ? 'checked' : ''} ${can ? '' : 'disabled title="Add a mobile number in Zoho Books first"'} aria-label="Select invoice ${esc(i.number)}"></td>
            <td data-label="Invoice"><span class="font-semibold">${esc(i.number)}</span>${i.partiallyPaid ? ' <span class="pill info ml-1">Part paid</span>' : ''}</td>
            <td data-label="Customer">${esc(i.name)}</td>
            <td data-label="Phone">${phoneCell(i)}</td>
            <td data-label="Balance" class="num font-semibold">${esc(money(i.amount, i.currency))}</td>
            <td data-label="Due" class="whitespace-nowrap">${esc(fmtDate(i.dueDate) || '—')}${i.overdue ? ' <span class="pill err ml-1">Overdue</span>' : ''}</td>
            <td><button type="button" class="icon-btn" data-pdf="${esc(i.id)}" data-num="${esc(i.number)}" aria-label="Preview PDF of ${esc(i.number)}" title="Preview PDF">${icon('eye')}</button></td>
          </tr>`;
        })
        .join('')}</tbody></table></div>`;

    tableEl.querySelector('[data-all]').addEventListener('change', (e) => {
      ready.forEach((i) => (e.target.checked ? selected.add(i.id) : selected.delete(i.id)));
      renderTable();
    });
    tableEl.querySelectorAll('[data-id]').forEach((cb) =>
      cb.addEventListener('change', () => {
        if (cb.checked) selected.add(cb.dataset.id);
        else selected.delete(cb.dataset.id);
        const all = tableEl.querySelector('[data-all]');
        all.checked = ready.length > 0 && ready.every((i) => selected.has(i.id));
        updateSelbar();
      })
    );
    tableEl.querySelectorAll('[data-pdf]').forEach((b) => b.addEventListener('click', () => openPdf(b.dataset.pdf, b.dataset.num)));
    updateSelbar();
  }

  function updateSelbar() {
    const list = data ? data.invoices.filter((i) => selected.has(i.id)) : [];
    selbar.hidden = list.length === 0;
    if (!list.length) return;
    const by = {};
    list.forEach((i) => (by[i.currency] = (by[i.currency] || 0) + i.amount));
    const total = Object.entries(by).map(([c, v]) => money(v, c)).join(' + ');
    content.querySelector('[data-sel-text]').textContent = `${list.length} selected · ${total}`;
    const btn = content.querySelector('[data-send]');
    btn.querySelector('span').textContent = `Send ${list.length} on WhatsApp`;
    btn.disabled = !waConnected;
    content.querySelector('[data-send-wrap]').title = waConnected ? '' : 'Link WhatsApp in Settings first';
  }

  async function openPdf(id, number) {
    let url = null;
    const m = modal({
      title: `Invoice ${number}`,
      size: 'wide',
      body: `<div data-pdf-body class="flex h-[70vh] items-center justify-center text-sm text-ink-muted"><span class="spin mr-2"></span>Loading the PDF from Zoho…</div>`,
      onClose: () => url && URL.revokeObjectURL(url),
    });
    const box = m.el.querySelector('[data-pdf-body]');
    try {
      const res = await fetch(`/api/invoices/${encodeURIComponent(id)}/pdf`, { credentials: 'same-origin' });
      if (res.status === 401) return (location.href = '/login');
      if (!res.ok) {
        const text = await res.text();
        box.innerHTML = errBanner("Couldn't load the PDF", text.slice(0, 400) || 'Try again.');
        return;
      }
      url = URL.createObjectURL(await res.blob());
      box.innerHTML = `<iframe src="${url}" title="Invoice ${esc(number)} PDF" class="h-full w-full rounded-xl border border-hair"></iframe>`;
    } catch {
      box.innerHTML = errBanner("Couldn't load the PDF", "Can't reach the portal server.");
    }
  }

  function renderBanners(zohoErr) {
    let html = '';
    if (zohoErr) {
      const title = zohoErr.code === 'expired' ? 'The Zoho Books connection has expired' : zohoErr.code === 'not_connected' ? "Zoho Books isn't connected" : "Couldn't load invoices from Zoho Books";
      const text =
        zohoErr.code === 'expired' ? 'Reconnect it in Settings to load open invoices.' : zohoErr.code === 'not_connected' ? 'Connect it in Settings to load open invoices.' : zohoErr.error;
      html += errBanner(title, text, `<a class="btn sm" href="/settings">Open Settings</a>`);
    }
    if (!waConnected) html += warnBanner("WhatsApp isn't connected", 'You can look through invoices, but sending needs the office WhatsApp linked.', `<a class="btn sm" href="/settings#whatsapp">Link WhatsApp</a>`);
    if (data) {
      const bad = data.invoices.filter((i) => !isReady(i)).length;
      if (bad)
        html += warnBanner(
          `${bad} ${bad === 1 ? "invoice can't" : "invoices can't"} be sent`,
          'Add a mobile number to these customers in Zoho Books, then sync again.',
          `<button type="button" class="btn sm" data-show-missing>Show them</button>`
        );
    }
    if (cfg && cfg.testMode) html += infoBanner('Test mode is on', `Messages go to your test number${cfg.testPhone ? ' ' + cfg.testPhone : ''}, not to customers.`);
    banners.innerHTML = html;
    const show = banners.querySelector('[data-show-missing]');
    if (show) show.addEventListener('click', () => chips.querySelector('[data-filter="missing"]').click());
  }

  function skeleton() {
    tableEl.innerHTML = `<div class="space-y-3 p-4">${'<div class="sk h-10 w-full"></div>'.repeat(6)}</div>`;
  }

  async function load(refresh) {
    if (!data) skeleton();
    const [inv, wa, c] = await Promise.all([
      api('/api/invoices/unsent' + (refresh ? '?refresh=1' : '')),
      api('/api/whatsapp/status'),
      api('/api/send/config'),
    ]);
    waConnected = wa.ok && wa.data.status === 'connected';
    cfg = c.ok ? c.data : null;
    if (!inv.ok) {
      data = null;
      renderBanners(inv.data);
      sub.textContent = 'Open invoices from Zoho Books that haven’t been sent on WhatsApp yet.';
      chips.innerHTML = '';
      tableEl.innerHTML = emptyBox('book', 'No invoices to show', inv.status === 0 ? inv.data.error : 'Connect Zoho Books in Settings to see open invoices.', '<a class="btn primary" href="/settings">Open Settings</a>');
      selbar.hidden = true;
      return;
    }
    data = inv.data;
    for (const id of [...selected]) if (!data.invoices.some((i) => i.id === id && isReady(i))) selected.delete(id);
    sub.textContent = `${data.invoices.length} open ${data.invoices.length === 1 ? 'invoice' : 'invoices'} not sent yet · synced ${ago(data.syncedAt)}`;
    const nav = document.querySelector('app-navbar');
    if (nav) nav.setAttribute('unsent', String(data.invoices.length));
    renderBanners(null);
    renderChips();
    renderTable();
    if (refresh) toast('Synced from Zoho Books.');
  }

  load(false);
  window.Sender.resumeIfRunning(() => load(false));
})();
