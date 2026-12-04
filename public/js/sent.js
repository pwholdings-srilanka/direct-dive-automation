// sent.js: Sent invoices page. History of every message sent or attempted, with search, status chips
// (?status=), a date range, delivery ticks, per-row Resend and "Resend all failed". Refreshes every 20 s.

(function () {
  'use strict';
  const { esc, icon, api, money, fmtDay, fmtTime, emptyBox, errBanner } = window.UI;

  const STATUSES = [
    { key: 'all', label: 'All' },
    { key: 'delivered', label: 'Delivered' },
    { key: 'failed', label: 'Failed' },
  ];
  const RANGES = [
    { key: 'today', label: 'Today' },
    { key: '7d', label: 'Last 7 days' },
    { key: 'month', label: 'This month' },
    { key: 'all', label: 'All time' },
  ];

  const params = new URLSearchParams(location.search);
  let status = STATUSES.some((s) => s.key === params.get('status')) ? params.get('status') : 'all';
  let range = RANGES.some((r) => r.key === params.get('range')) ? params.get('range') : '7d';
  let search = '';
  let last = null;
  let loading = false;

  document.getElementById('page-sub').textContent = 'Every invoice sent or attempted on WhatsApp, with delivery ticks.';
  const actions = document.getElementById('page-actions');
  const content = document.getElementById('content');

  content.innerHTML = `
    <div data-msg></div>
    <div class="card p-0! overflow-hidden">
      <div class="flex flex-wrap items-center gap-3 border-b border-hair px-5 py-4 min-[600px]:px-[30px]">
        <div class="flex flex-wrap gap-2" data-chips role="group" aria-label="Filter by status"></div>
        <div class="ml-auto flex w-full flex-wrap gap-2 min-[860px]:w-auto">
          <div class="relative min-w-0 flex-1 min-[860px]:w-64">
            <span class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-muted">${icon('search', 'size-4')}</span>
            <input type="search" class="input pl-9" placeholder="Search name, invoice # or phone" aria-label="Search sent invoices" data-search>
          </div>
          <select class="input w-auto" aria-label="Date range" data-range>${RANGES.map(
            (r) => `<option value="${r.key}" ${r.key === range ? 'selected' : ''}>${esc(r.label)}</option>`
          ).join('')}</select>
        </div>
      </div>
      <div data-table><div class="space-y-3 p-4">${'<div class="sk h-10 w-full"></div>'.repeat(5)}</div></div>
    </div>`;

  const chipsEl = content.querySelector('[data-chips]');
  const tableEl = content.querySelector('[data-table]');
  const msg = content.querySelector('[data-msg]');

  let t = null;
  content.querySelector('[data-search]').addEventListener('input', (e) => {
    clearTimeout(t);
    t = setTimeout(() => {
      search = e.target.value.trim().slice(0, 100);
      load();
    }, 300);
  });
  content.querySelector('[data-range]').addEventListener('change', (e) => {
    range = e.target.value;
    syncUrl();
    load();
  });

  function syncUrl() {
    const p = new URLSearchParams();
    if (status !== 'all') p.set('status', status);
    if (range !== '7d') p.set('range', range);
    history.replaceState(null, '', location.pathname + (p.toString() ? '?' + p : ''));
  }

  function renderChips(counts) {
    chipsEl.innerHTML = STATUSES.map(
      (s) =>
        `<button type="button" class="chip" data-status="${s.key}" aria-pressed="${s.key === status}">${esc(s.label)}<span class="count">${counts ? counts[s.key] : 0}</span></button>`
    ).join('');
    chipsEl.querySelectorAll('[data-status]').forEach((b) =>
      b.addEventListener('click', () => {
        status = b.dataset.status;
        syncUrl();
        load();
      })
    );
  }

  const toItem = (r) => ({ id: r.invoiceId, number: r.number, name: r.name, phone: r.phone, amount: r.amount, currency: r.currency });

  function resend(list) {
    window.Sender.send(list, { resend: true, onDone: load });
  }

  function renderActions(failed) {
    actions.innerHTML = failed.length
      ? `<button type="button" class="btn primary" data-resend-failed>${icon('refresh')}<span>Resend all failed (${failed.length})</span></button>`
      : '';
    const b = actions.querySelector('[data-resend-failed]');
    if (b) b.addEventListener('click', () => resend(failed.slice(0, 100).map(toItem)));
  }

  function renderTable(d) {
    if (!d.org) {
      tableEl.innerHTML = emptyBox(
        'book',
        'Connect Zoho Books',
        'Sent invoices are shown for the connected Zoho Books organization only.',
        '<a class="btn primary" href="/settings">Open Settings</a>'
      );
      return;
    }
    if (!d.rows.length) {
      const anything = d.counts.all > 0 || search || range !== 'all' || status !== 'all';
      tableEl.innerHTML =
        !anything || (d.counts.all === 0 && !search && range === 'all')
          ? emptyBox('sent', 'Nothing sent yet', 'Invoices you send from the Unsent page will be listed here, with their delivery status.', '<a class="btn primary" href="/unsent">Go to unsent invoices</a>')
          : emptyBox('search', 'No matches', 'Try a different search, status or date range.');
      return;
    }
    tableEl.innerHTML = `<div class="overflow-x-auto px-5 pt-5 pb-2 min-[600px]:px-[30px]"><table class="tbl">
      <thead><tr><th>When</th><th>Customer</th><th>Invoice</th><th>Phone</th><th class="num">Amount</th><th>Status</th><th class="w-28"><span class="sr-only">Action</span></th></tr></thead>
      <tbody>${d.rows
        .map(
          (r, idx) => `<tr>
          <td data-label="When" class="whitespace-nowrap">${esc(fmtDay(r.createdAt))}, ${esc(fmtTime(r.createdAt))}${r.testMode ? ' <span class="text-xs text-warn">· test</span>' : ''}</td>
          <td data-label="Customer">${esc(r.name)}</td>
          <td data-label="Invoice" class="font-semibold">${esc(r.number)}</td>
          <td data-label="Phone" class="tabular-nums">${esc(r.phone || '')}</td>
          <td data-label="Amount" class="num">${esc(money(r.amount, r.currency))}</td>
          <td data-label="Status"><div class="flex flex-col items-end gap-1 min-[720px]:items-start">${window.Sender.statusPill(r.status)}${
            r.error ? `<span class="max-w-72 text-xs text-err">${esc(r.error)}</span>` : ''
          }</div></td>
          <td><button type="button" class="${r.status === 'failed' ? 'btn primary sm' : 'btn sm'}" data-resend="${idx}">${r.status === 'failed' ? icon('refresh') : ''}<span>Resend</span></button></td>
        </tr>`
        )
        .join('')}</tbody></table></div>
      ${d.total > d.rows.length ? `<p class="border-t border-hair p-4 text-sm text-ink-muted">Showing the newest ${d.rows.length} of ${d.total}. Narrow the search or date range to see others.</p>` : ''}`;
    tableEl.querySelectorAll('[data-resend]').forEach((b) =>
      b.addEventListener('click', () => resend([toItem(d.rows[Number(b.dataset.resend)])]))
    );
  }

  async function load() {
    if (loading) return;
    loading = true;
    const q = new URLSearchParams({ range, status, search });
    const r = await api('/api/sent?' + q);
    loading = false;
    if (!r.ok) {
      msg.innerHTML = errBanner("Couldn't load the sent history", r.data.error || 'Try again.');
      return;
    }
    msg.innerHTML = '';
    last = r.data;
    renderChips(last.counts);
    renderActions(last.failedToResend || []);
    renderTable(last);
  }

  renderChips(null);
  load();
  setInterval(() => {
    if (document.visibilityState === 'visible' && !document.querySelector('.scrim')) load();
  }, 20000);
  window.Sender.resumeIfRunning(load);
})();
