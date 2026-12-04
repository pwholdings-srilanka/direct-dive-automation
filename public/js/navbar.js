// navbar.js: <app-navbar active="dashboard|unsent|sent|settings" wa-status="online|offline" unsent="N">
// Floating, sticky top navigation shared by every logged-in page. Renders into light DOM (Tailwind classes apply).
//   wa-status: "online" (or "connected") shows the green dot + Log out; anything else shows the red dot + Reconnect.
//   unsent:    count for the red badge on "Unsent invoices" (hidden when 0 or missing).
// Both attributes re-render when changed; later steps set them from live data.
// Breakpoints: < 1280 px hides the WhatsApp label and "Invoice Portal" tag (they do not fit offline below that); < 1100 px tightens link gap; < 960 px switches to a menu button.
// Keep full Tailwind class names in this file (never build them from pieces).

(function () {
  'use strict';

  const LINKS = [
    { key: 'dashboard', href: '/', label: 'Dashboard' },
    { key: 'unsent', href: '/unsent', label: 'Unsent invoices' },
    { key: 'sent', href: '/sent', label: 'Sent invoices' },
    { key: 'settings', href: '/settings', label: 'Settings' },
  ];

  // Where "Reconnect" goes: the WhatsApp card in Settings (QR linking lives there).
  const RECONNECT_HREF = '/settings#whatsapp';

  const ICON = {
    out: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
    refresh: 'M21 12a9 9 0 1 1-2.64-6.36L21 8M21 3v5h-5',
    menu: 'M4 7h16M4 12h16M4 17h16',
    x: 'M18 6 6 18M6 6l12 12',
  };

  function svg(name, cls) {
    return `<svg class="${cls}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${ICON[name]}"/></svg>`;
  }

  function badge(count) {
    if (!(count > 0)) return '';
    const text = count > 999 ? '999+' : String(count);
    return `<span class="ml-[7px] inline-flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#fdecec] px-[5px] text-[11px] leading-none font-[650] text-brand-primary" aria-label="${text} unsent">${text}</span>`;
  }

  class AppNavbar extends HTMLElement {
    static get observedAttributes() {
      return ['active', 'wa-status', 'unsent'];
    }

    constructor() {
      super();
      this.open = false;
      this.onKey = this.onKey.bind(this);
      this.onDocClick = this.onDocClick.bind(this);
    }

    connectedCallback() {
      this.classList.add('sticky', 'top-4', 'z-30', 'mt-4', 'block', 'px-0');
      this.render();
      document.addEventListener('keydown', this.onKey);
      document.addEventListener('click', this.onDocClick);
      // Live data: WhatsApp status + cached unsent count, every 10 s.
      this.poll();
      this.timer = setInterval(() => {
        if (document.visibilityState === 'visible') this.poll();
      }, 10000);
    }

    disconnectedCallback() {
      document.removeEventListener('keydown', this.onKey);
      document.removeEventListener('click', this.onDocClick);
      clearInterval(this.timer);
    }

    // Only touch attributes when the value changes (each change re-renders).
    setIfChanged(name, value) {
      if (value != null && this.getAttribute(name) !== String(value)) this.setAttribute(name, String(value));
    }

    async poll() {
      try {
        const opts = { credentials: 'same-origin', headers: { Accept: 'application/json' } };
        const [w, u] = await Promise.all([fetch('/api/whatsapp/status', opts), fetch('/api/invoices/unsent-count', opts)]);
        if (w.status === 401) {
          window.location.href = '/login';
          return;
        }
        if (w.ok) this.setIfChanged('wa-status', (await w.json()).status);
        if (u.ok) {
          const c = (await u.json()).count;
          if (typeof c === 'number') this.setIfChanged('unsent', c);
        }
      } catch {
        // offline: keep the last known state
      }
    }

    attributeChangedCallback() {
      if (this.isConnected) this.render();
    }

    onKey(e) {
      if (e.key === 'Escape' && this.open) {
        this.setOpen(false);
        this.querySelector('[data-menu-btn]').focus();
      }
    }

    onDocClick(e) {
      if (this.open && !this.contains(e.target)) this.setOpen(false);
    }

    setOpen(open) {
      this.open = open;
      const btn = this.querySelector('[data-menu-btn]');
      const panel = this.querySelector('[data-panel]');
      btn.setAttribute('aria-expanded', String(open));
      btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      btn.innerHTML = svg(open ? 'x' : 'menu', 'size-5');
      panel.classList.toggle('hidden', !open);
      panel.classList.toggle('flex', open);
    }

    render() {
      const active = this.getAttribute('active') || '';
      const wa = this.getAttribute('wa-status');
      const connecting = wa === 'connecting';
      // While reconnecting by itself, treat it like online (no Reconnect button needed).
      const online = wa === 'online' || wa === 'connected' || connecting;
      const unsent = parseInt(this.getAttribute('unsent'), 10);

      // Desktop links (centre column)
      const links = LINKS.map((l) => {
        const isActive = l.key === active;
        const cls = isActive
          ? 'font-[550] text-ink after:absolute after:inset-x-0 after:-bottom-1.5 after:h-[1.5px] after:rounded-full after:bg-ink'
          : 'font-[450] text-ink-muted hover:text-ink';
        return `<a href="${l.href}" class="relative inline-flex items-center py-1 text-[14px] whitespace-nowrap transition-colors ${cls}"${isActive ? ' aria-current="page"' : ''}>${l.label}${l.key === 'unsent' ? badge(unsent) : ''}</a>`;
      }).join('');

      // Compact menu links (< 820 px)
      const menuLinks = LINKS.map((l) => {
        const isActive = l.key === active;
        const cls = isActive ? 'bg-[#f2f3f5] font-semibold text-ink' : 'font-medium text-ink-muted hover:bg-[#f2f3f5] hover:text-ink';
        return `<a href="${l.href}" class="flex min-h-11 items-center rounded-xl px-4 text-[15px] ${cls}"${isActive ? ' aria-current="page"' : ''}>${l.label}${l.key === 'unsent' ? badge(unsent) : ''}</a>`;
      }).join('');

      const status = connecting
        ? `<span class="size-2 shrink-0 animate-pulse rounded-full bg-[#d97706] shadow-[0_0_0_3px_#fef3c7]"></span><span class="max-[1280px]:sr-only">WhatsApp connecting…</span>`
        : online
        ? `<span class="size-2 shrink-0 rounded-full bg-[#16a34a] shadow-[0_0_0_3px_#dcfce7]"></span><span class="max-[1280px]:sr-only">WhatsApp connected</span>`
        : `<span class="size-2 shrink-0 rounded-full bg-[#d10a0a] shadow-[0_0_0_3px_#fbdcdc]"></span><span class="max-[1280px]:sr-only">WhatsApp offline</span>`;

      const mainBtnCls =
        'inline-flex h-9 cursor-pointer items-center justify-center gap-[9px] rounded-[10px] bg-brand-primary px-4 text-[13.5px] font-semibold whitespace-nowrap text-white transition-colors hover:bg-[#b30808] max-[960px]:w-9 max-[960px]:px-0';

      const actions = online
        ? `<form method="post" action="/logout" class="contents">
             <button type="submit" class="${mainBtnCls}"><span class="max-[960px]:sr-only">Log out</span>${svg('out', 'size-[17px] shrink-0')}</button>
           </form>`
        : `<a href="${RECONNECT_HREF}" class="${mainBtnCls}"><span class="max-[960px]:sr-only">Reconnect</span>${svg('refresh', 'size-[17px] shrink-0')}</a>
           <form method="post" action="/logout" class="contents">
             <button type="submit" class="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border border-[#ececef] bg-white text-ink-muted transition-colors hover:bg-[#f6f7f8] hover:text-ink" aria-label="Log out" title="Log out">${svg('out', 'size-[18px]')}</button>
           </form>`;

      this.innerHTML = `
        <nav class="relative mx-auto grid h-16 w-full grid-cols-[1fr_auto] items-center gap-x-8 rounded-none border-y border-[#ececef] bg-white/94 shadow-[0_1px_0_rgba(3,9,13,.02),0_8px_24px_-14px_rgba(3,9,13,.14)] pr-2.5 pl-5 backdrop-blur-md min-[960px]:grid-cols-[1fr_auto_1fr] min-[960px]:pl-[30px]" aria-label="Main">
          <a href="/" class="flex items-center gap-3 justify-self-start">
            <img src="/img/logo.svg" alt="Direct Drive Automotive" class="h-[27px] w-auto max-w-none shrink-0" width="98" height="27">
            <span class="hidden border-l border-[#e4e6ea] pl-3 text-[11.5px] font-medium tracking-[.12em] whitespace-nowrap text-faint uppercase min-[1280px]:inline">Invoice Portal</span>
          </a>

          <div class="hidden items-center gap-6 min-[960px]:flex min-[1100px]:gap-[34px]">${links}</div>

          <div class="flex items-center justify-self-end gap-3">
            <span class="flex items-center gap-2 text-[12.5px] font-medium whitespace-nowrap text-ink-muted" role="status">${status}</span>
            ${actions}
            <button type="button" data-menu-btn class="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border border-[#ececef] bg-white text-ink min-[960px]:hidden" aria-controls="nav-menu" aria-expanded="false" aria-label="Open menu">${svg('menu', 'size-5')}</button>
          </div>

          <div id="nav-menu" data-panel class="absolute inset-x-0 top-[calc(100%+8px)] hidden flex-col gap-1 rounded-2xl border border-[#ececef] bg-white p-2 shadow-[0_8px_24px_-14px_rgba(3,9,13,.14)] min-[960px]:hidden">${menuLinks}</div>
        </nav>`;

      this.querySelector('[data-menu-btn]').addEventListener('click', () => this.setOpen(!this.open));
      if (this.open) this.setOpen(true);
    }
  }

  customElements.define('app-navbar', AppNavbar);
})();
