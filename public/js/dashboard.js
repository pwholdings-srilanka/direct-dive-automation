// dashboard.js: home page. Greeting, setup steps (until Zoho + WhatsApp are connected), a KPI strip
// (waiting / sent today / delivered / failed), a 7-day chart (live sends only, with a text alternative),
// the invoices waiting to be sent (with Send), connections and recent activity.

(function () {
  'use strict';
  const { esc, icon, api, money, ago, errBanner } = window.UI;

  const h1 = document.querySelector('.page-head h1');
  const sub = document.getElementById('page-sub');
  const actions = document.getElementById('page-actions');
  const content = document.getElementById('content');

  function greet() {
    const h = new Date().getHours();
    h1.textContent = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    sub.textContent = '';
  }
  greet();

  content.innerHTML = `
    <div data-banners></div>
    <div data-setup></div>
    <div class="kpis" data-kpis aria-label="Key numbers"></div>
    <div class="grid gap-[22px] min-[1100px]:grid-cols-[minmax(0,1fr)_340px]">
      <div class="flex min-w-0 flex-col gap-[22px]">
        <section class="card" data-chart aria-label="Last 7 days"></section>
        <section class="card" data-waiting aria-label="Waiting to be sent"></section>
      </div>
      <div class="flex min-w-0 flex-col gap-[22px]">
        <section class="card" data-conn aria-label="Connections"></section>
        <section class="card" data-activity aria-label="Recent activity"></section>
      </div>
    </div>`;
  const $ = (sel) => content.querySelector(sel);
  const C = { sent: '#dfe2e6', today: '#03090d', failed: '#d10a0a', grid: '#eef0f2', label: '#9aa1a8' };
  const arrowRight = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg>';
  let data = null;

  function cardHead(title, small, right) {
    return `<div class="mb-[22px] flex flex-wrap items-start justify-between gap-x-3 gap-y-2"><div><h2 class="card-title">${esc(title)}</h2>${
      small ? `<small class="card-sub">${esc(small)}</small>` : ''
    }</div>${right || ''}</div>`;
  }

  function skeletons() {
    $('[data-kpis]').innerHTML = [1, 2, 3, 4].map(() => '<div class="kpi"><div class="sk h-3 w-24"></div><div class="sk mt-4 h-9 w-20"></div><div class="sk mt-3 h-3 w-32"></div></div>').join('');
    ['[data-chart]', '[data-waiting]', '[data-conn]', '[data-activity]'].forEach((s) => {
      $(s).innerHTML = '<div class="space-y-3"><div class="sk h-4 w-32"></div><div class="sk h-24 w-full"></div></div>';
    });
  }

  // ---- Header pills + setup ------------------------------------------------------------
  function renderHead(d) {
    const zohoOk = d.zoho.state === 'connected';
    const waOk = d.whatsapp.status === 'connected';
    const pills = [];
    if (d.send.testMode) pills.push(`<span class="pill lg test">${icon('info')}Test mode</span>`);
    if (zohoOk && waOk) pills.push(`<span class="pill lg ok">${icon('check')}All systems connected</span>`);
    else pills.push(`<span class="pill lg warn">${icon('alert')}${!zohoOk && !waOk ? '2 connections need attention' : '1 connection needs attention'}</span>`);
    actions.innerHTML = pills.join('');
  }

  function renderSetup(d) {
    const el = $('[data-setup]');
    const zoho = d.zoho.state;
    const wa = d.whatsapp.status;
    const steps = [
      {
        done: zoho === 'connected',
        icon: 'book',
        title: 'Connect Zoho Books',
        text:
          zoho === 'connected' ? `Connected to ${d.zoho.orgName || 'Zoho Books'}` : zoho === 'expired' ? 'The connection expired. Reconnect it.' : zoho === 'not_configured' ? 'Add the Zoho settings to the environment first.' : 'Reads open invoices and phone numbers.',
        btn: zoho === 'not_configured' ? ['/settings', 'Open Settings'] : ['/auth/zoho', zoho === 'expired' ? 'Reconnect' : 'Connect'],
      },
      {
        done: wa === 'connected',
        icon: 'whatsapp',
        title: 'Link WhatsApp',
        text: wa === 'connected' ? 'The office WhatsApp is linked.' : wa === 'connecting' ? 'Reconnecting by itself…' : 'Scan a QR code with the office phone.',
        btn: ['/settings#whatsapp', wa === 'connecting' ? 'Open Settings' : 'Link'],
      },
    ];
    if (d.send.testMode && !d.send.testPhone)
      steps.push({ done: false, icon: 'lock', title: 'Set a test number', text: 'Add TEST_PHONE to the environment, then restart.', btn: ['/settings', 'How'] });

    const done = steps.filter((s) => s.done).length;
    if (done === steps.length) {
      el.innerHTML = '';
      return;
    }
    const pct = Math.round((done / steps.length) * 100);
    el.innerHTML = `<section class="setup" aria-label="Finish setting up">
      <div>
        <h2>Finish setting up</h2>
        <p>Connect Zoho Books and the office WhatsApp to start sending invoices.</p>
        <div class="prog" role="progressbar" aria-valuemin="0" aria-valuemax="${steps.length}" aria-valuenow="${done}" aria-label="Setup progress"><i style="width:${pct}%"></i></div>
        <div class="prog-label">${done} of ${steps.length} done</div>
      </div>
      <div class="grid gap-3 min-[700px]:grid-cols-2">${steps
        .map(
          (s) => `<div class="step">
            <span class="step-ic">${icon(s.done ? 'check' : s.icon)}</span>
            <div class="min-w-0"><b>${esc(s.title)}</b><small>${esc(s.text)}</small></div>
            ${s.done ? '<span class="pill ok ml-auto">Done</span>' : `<a class="btn dark" href="${s.btn[0]}">${esc(s.btn[1])}</a>`}
          </div>`
        )
        .join('')}</div>
    </section>`;
  }

  // ---- KPI strip ------------------------------------------------------------------------
  function renderKpis(d) {
    const t = d.stats.today;
    const yesterday = d.stats.week.length >= 2 ? d.stats.week[d.stats.week.length - 2].sent : 0;
    const diff = t.sent - yesterday;
    const diffText = diff > 0 ? `<b>+${diff}</b> vs yesterday` : diff < 0 ? `<b class="bad">${diff}</b> vs yesterday` : 'Same as yesterday';
    const u = d.unsent;
    const waiting = u
      ? `<div class="kpi-val">${u.count}<span class="amt">${esc(money(u.total, u.currency))}</span></div>
         <div class="kpi-sub">${u.overdue} overdue · ${u.dueSoon} due this week</div>`
      : `<div class="kpi-val na">—</div><div class="kpi-sub">${d.zoho.state === 'connected' ? esc(d.unsentError || 'Could not load') : 'Connect Zoho Books'}</div>`;
    const pctDelivered = t.sent ? Math.round((t.delivered / t.sent) * 100) : 0;
    $('[data-kpis]').innerHTML = `
      <div class="kpi"><div class="kpi-top">Waiting to be sent</div>${waiting}</div>
      <div class="kpi"><div class="kpi-top">Sent today</div><div class="kpi-val">${t.sent}</div><div class="kpi-sub">${diffText}</div></div>
      <div class="kpi"><div class="kpi-top">Delivered</div><div class="kpi-val">${t.delivered}</div><div class="kpi-sub">${
        t.sent ? `${pctDelivered}% delivered · ${t.read} read` : 'Nothing sent today'
      }</div></div>
      <div class="kpi"><div class="kpi-top">Failed</div><div class="kpi-val">${t.failed}</div><div class="kpi-sub">${
        t.failed ? `<a class="hover:underline" href="/sent?status=failed&range=today"><b class="bad">${t.failed}</b> ${t.failed === 1 ? 'needs' : 'need'} a retry</a>` : 'All good today'
      }</div></div>`;
  }

  // ---- 7-day chart --------------------------------------------------------------------------
  function topRounded(x, y, w, h, r) {
    r = Math.min(r, h, w / 2);
    if (h <= 0) return '';
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }

  function renderChart(week) {
    const el = $('[data-chart]');
    lastWeek = week;
    const totalSent = week.reduce((s, d) => s + d.sent, 0);
    const totalFailed = week.reduce((s, d) => s + d.failed, 0);
    el.innerHTML =
      cardHead(
        'Last 7 days',
        `${totalSent} sent · ${totalFailed} failed · live sends only`,
        `<div class="legend" aria-hidden="true"><span><i style="background:${C.sent}"></i>Sent</span><span><i style="background:${C.failed}"></i>Failed</span></div>`
      ) + '<div class="relative" data-plot></div>';
    const plot = el.querySelector('[data-plot]');
    const W = Math.max(280, Math.min(900, plot.clientWidth || 640));
    const H = 240;
    const pad = { l: 30, r: 4, t: 8, b: 28 };
    const max = Math.max(1, ...week.map((d) => d.sent + d.failed));
    const step = max <= 4 ? 1 : Math.ceil(max / 4 / 5) * 5 || 1;
    const top = Math.max(step, Math.ceil(max / step) * step);
    const plotH = H - pad.t - pad.b;
    const y = (v) => pad.t + plotH - (v / top) * plotH;
    const slot = (W - pad.l - pad.r) / week.length;
    const bw = Math.min(20, slot * 0.5);
    const lastIdx = week.length - 1;
    const fullDay = (day) => new Date(day + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });

    let svg = '';
    for (let v = 0; v <= top; v += step) {
      svg += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" stroke="${C.grid}"/><text x="${pad.l - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="${C.label}">${v}</text>`;
    }
    week.forEach((d, i) => {
      const x = pad.l + slot * i + (slot - bw) / 2;
      const base = y(0);
      const sentH = base - y(d.sent);
      const failH = base - y(d.failed);
      const gap = d.sent && d.failed ? 2 : 0;
      const isToday = i === lastIdx;
      if (d.sent) svg += `<path d="${topRounded(x, base - sentH, bw, sentH, 4)}" fill="${isToday ? C.today : C.sent}"/>`;
      if (d.failed) svg += `<path d="${topRounded(x, base - sentH - gap - failH, bw, failH, 4)}" fill="${C.failed}"/>`;
      const label = isToday ? 'Today' : new Date(d.day + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short' });
      svg += `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle" font-size="12" fill="${isToday ? C.today : C.label}" font-weight="${isToday ? 600 : 400}">${esc(label)}</text>
        <rect x="${pad.l + slot * i}" y="${pad.t}" width="${slot}" height="${plotH}" fill="transparent" tabindex="0" data-i="${i}" aria-label="${esc(fullDay(d.day))}: ${d.sent} sent, ${d.failed} failed" class="focus:outline-none"/>`;
    });

    plot.innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="block h-auto w-full" role="img" aria-labelledby="chart-title">
        <title id="chart-title">Invoices sent and failed per day, last 7 days: ${totalSent} sent, ${totalFailed} failed.</title>${svg}</svg>
      ${
        totalSent + totalFailed === 0
          ? '<div class="pointer-events-none absolute inset-x-0 top-0 bottom-7 grid place-items-center text-center"><div class="rounded-[10px] bg-white px-4 py-2.5"><b class="block text-sm">No live sends yet</b><small class="text-[13px] text-ink-muted">Sent invoices will show up here.</small></div></div>'
          : ''
      }
      <div class="pointer-events-none absolute z-10 hidden rounded-lg bg-ink px-3 py-2 text-xs text-white" data-tip></div>
      <table class="sr-only"><caption>Invoices per day, last 7 days (live sends)</caption>
        <thead><tr><th scope="col">Day</th><th scope="col">Sent</th><th scope="col">Failed</th></tr></thead>
        <tbody>${week.map((d) => `<tr><th scope="row">${esc(fullDay(d.day))}</th><td>${d.sent}</td><td>${d.failed}</td></tr>`).join('')}</tbody></table>`;

    const tip = plot.querySelector('[data-tip]');
    const show = (rect) => {
      const d = week[Number(rect.dataset.i)];
      tip.innerHTML = `<div class="font-semibold">${esc(fullDay(d.day))}</div><div>${d.sent} sent · ${d.failed} failed</div>`;
      tip.classList.remove('hidden');
      const r = rect.getBoundingClientRect();
      const p = plot.getBoundingClientRect();
      tip.style.left = Math.min(Math.max(0, r.left - p.left + r.width / 2 - tip.offsetWidth / 2), p.width - tip.offsetWidth) + 'px';
      tip.style.top = '0px';
    };
    const hide = () => tip.classList.add('hidden');
    plot.querySelectorAll('rect[data-i]').forEach((rect) => {
      rect.addEventListener('mouseenter', () => show(rect));
      rect.addEventListener('focus', () => show(rect));
      rect.addEventListener('mouseleave', hide);
      rect.addEventListener('blur', hide);
    });
  }

  // ---- Waiting to be sent ---------------------------------------------------------------------
  function dueTag(inv) {
    if (!inv.dueDate) return '<span class="pill">No due date</span>';
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const due = new Date(inv.dueDate + 'T00:00:00');
    const days = Math.round((due - today) / 86400000);
    if (days < 0) return `<span class="pill err">${-days} ${days === -1 ? 'day' : 'days'} overdue</span>`;
    if (days === 0) return '<span class="pill warn">Due today</span>';
    if (days <= 7) return `<span class="pill warn">Due in ${days} ${days === 1 ? 'day' : 'days'}</span>`;
    return `<span class="pill">Due ${esc(due.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))}</span>`;
  }

  function renderWaiting(d) {
    const el = $('[data-waiting]');
    const u = d.unsent;
    if (!u) {
      el.innerHTML =
        cardHead('Waiting to be sent') +
        `<div class="empty-block">${icon('book')}<b>${d.zoho.state === 'connected' ? "Couldn't load invoices" : 'Connect Zoho Books'}</b>${
          d.zoho.state === 'connected' ? esc(d.unsentError || '') : 'Open invoices will be listed here.'
        }</div>`;
      return;
    }
    const head = cardHead('Waiting to be sent', `${u.count} ${u.count === 1 ? 'invoice' : 'invoices'} · ${money(u.total, u.currency)}`, `<a class="link-sm" href="/unsent">View all${arrowRight}</a>`);
    if (!u.top.length) {
      el.innerHTML = head + `<div class="empty-block">${icon('checks')}<b>All caught up</b>${u.count ? 'The remaining invoices need a mobile number in Zoho Books.' : 'Every open invoice has been sent.'}</div>`;
      return;
    }
    const waOk = d.whatsapp.status === 'connected';
    el.innerHTML =
      head +
      `<table class="tbl"><thead><tr><th>Customer</th><th>Status</th><th class="num">Amount</th><th><span class="sr-only">Send</span></th></tr></thead>
      <tbody>${u.top
        .map(
          (i, idx) => `<tr>
          <td data-label="Customer"><div><b class="block font-[550]">${esc(i.name)}</b><small class="text-[12.5px] text-faint">${esc(i.number)}</small></div></td>
          <td data-label="Status">${dueTag(i)}</td>
          <td data-label="Amount" class="num font-[550]">${esc(money(i.amount, i.currency))}</td>
          <td class="text-right"><button type="button" class="btn sm" data-send="${idx}" ${waOk ? '' : 'disabled title="Link WhatsApp in Settings first"'}>Send${icon('sent')}</button></td>
        </tr>`
        )
        .join('')}</tbody></table>`;
    el.querySelectorAll('[data-send]').forEach((b) =>
      b.addEventListener('click', () => window.Sender.send([u.top[Number(b.dataset.send)]], { onDone: () => load(false) }))
    );
  }

  // ---- Connections + activity --------------------------------------------------------------------
  function maskNumber(n) {
    const s = String(n || '');
    if (s.length < 8) return s ? '+' + s : '';
    return `+${s.slice(0, 2)} ${s.slice(2, 4)} *** ${s.slice(-4)}`;
  }

  function renderConnections(d) {
    const z = d.zoho;
    const w = d.whatsapp;
    const zText =
      z.state === 'connected'
        ? d.unsent
          ? `Synced ${ago(d.unsent.syncedAt)}`
          : z.lastCheckedAt
          ? `Checked ${ago(z.lastCheckedAt)}`
          : z.orgName || 'Connected'
        : z.state === 'expired'
        ? 'Connection expired'
        : z.state === 'not_configured'
        ? 'Not set up'
        : 'Not connected';
    const zPill = z.state === 'connected' ? '<span class="pill ok"><span class="dot"></span>Connected</span>' : z.state === 'expired' ? '<span class="pill err"><span class="dot"></span>Expired</span>' : '<span class="pill"><span class="dot"></span>Off</span>';
    const wText = w.status === 'connected' ? maskNumber(w.number) || w.name || 'Linked' : w.status === 'connecting' ? 'Reconnecting…' : 'Not linked';
    const wPill = w.status === 'connected' ? '<span class="pill ok"><span class="dot"></span>Online</span>' : w.status === 'connecting' ? '<span class="pill warn live"><span class="dot"></span>Connecting</span>' : '<span class="pill err"><span class="dot"></span>Offline</span>';
    $('[data-conn]').innerHTML =
      cardHead('Connections', '', `<a class="link-sm" href="/settings">Settings${arrowRight}</a>`) +
      `<div>
        <div class="conn"><span class="conn-ic">${icon('book')}</span><div class="min-w-0"><b>Zoho Books</b><small>${esc(zText)}</small></div>${zPill}</div>
        <div class="conn"><span class="conn-ic">${icon('whatsapp')}</span><div class="min-w-0"><b>WhatsApp</b><small>${esc(wText)}</small></div>${wPill}</div>
      </div>`;
  }

  function renderActivity(list) {
    const el = $('[data-activity]');
    if (!list.length) {
      el.innerHTML = cardHead('Recent activity') + `<div class="empty-block">${icon('clock')}<b>No activity yet</b>Sends and delivery ticks show up here.</div>`;
      return;
    }
    const look = {
      delivered: ['checks', 'text-[#16a34a]', 'delivered'],
      read: ['eye', 'text-[#1d4ed8]', 'read'],
      failed: ['x', 'text-brand-primary', 'failed'],
      sent: ['sent', 'text-ink-muted', 'sent'],
    };
    el.innerHTML =
      cardHead('Recent activity') +
      `<div>${list
        .map((a) => {
          const [ic, cls, verb] = look[a.status] || look.sent;
          const detail = a.status === 'failed' && a.error ? a.error : a.name;
          return `<div class="act">${icon(ic, cls)}<div class="min-w-0">${esc(a.number)} ${verb}${a.testMode ? ' <span class="pill test ml-1">Test</span>' : ''}<small>${esc(detail)} · ${esc(ago(a.at))}</small></div></div>`;
        })
        .join('')}</div>`;
  }

  // ---- Load --------------------------------------------------------------------------------------
  let lastWeek = null;
  let lastWidth = window.innerWidth;
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (!lastWeek || window.innerWidth === lastWidth) return;
    lastWidth = window.innerWidth;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => renderChart(lastWeek), 150);
  });

  let first = true;
  async function load(refresh) {
    if (first) skeletons();
    const r = await api('/api/dashboard' + (refresh ? '?refresh=1' : ''));
    first = false;
    if (!r.ok) {
      $('[data-banners]').innerHTML = errBanner("Couldn't load the dashboard", r.data.error || 'Try again.');
      return;
    }
    data = r.data;
    $('[data-banners]').innerHTML = data.unsentError ? errBanner("Couldn't load invoices from Zoho Books", data.unsentError, '<a class="btn sm" href="/settings">Open Settings</a>') : '';
    greet();
    renderHead(data);
    renderSetup(data);
    renderKpis(data);
    renderChart(data.stats.week);
    renderWaiting(data);
    renderConnections(data);
    renderActivity(data.activity || []);
    if (data.unsent) {
      const nav = document.querySelector('app-navbar');
      if (nav) nav.setAttribute('unsent', String(data.unsent.count));
    }
  }

  load(false);
  window.Sender.resumeIfRunning(() => load(false));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !document.querySelector('.scrim')) load(false);
  });
})();
