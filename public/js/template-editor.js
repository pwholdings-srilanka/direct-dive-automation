// template-editor.js: Settings card for the WhatsApp message template.
// window.TemplateEditor.mount(element): textarea with counter and placeholder chips, live WhatsApp-style
// preview with a real invoice's values, Save / Use default text, and a warning before leaving unsaved.

(function () {
  'use strict';
  const { esc, icon, api, toast, busy, fmtDateTime } = window.UI;

  // Error string or null (same rules as the server).
  function validate(text, variables, maxLength) {
    if (!text.trim()) return 'The message cannot be empty.';
    if (text.length > maxLength) return `The message is too long (${text.length} / ${maxLength} characters).`;
    const unknown = [];
    for (const m of text.matchAll(/\{(\w+)\}/g)) {
      if (!(m[1] in variables) && !unknown.includes(m[1])) unknown.push(m[1]);
    }
    if (unknown.length === 1) return `Unknown field: {${unknown[0]}}.`;
    if (unknown.length > 1) return `Unknown fields: ${unknown.map((u) => `{${u}}`).join(', ')}.`;
    return null;
  }

  // Escaped HTML with placeholders filled from `values`, or shown as highlighted chips.
  function previewHtml(text, variables, values) {
    return esc(text).replace(/\{(\w+)\}/g, (whole, key) => {
      if (!(key in variables)) return whole;
      if (values && values[key] != null && values[key] !== '') return esc(values[key]);
      return `<span class="wa-var">{${esc(key)}}</span>`;
    });
  }

  function chipsHtml(variables) {
    return Object.entries(variables)
      .map(
        ([key, desc]) =>
          `<button type="button" class="btn sm" data-insert="${esc(key)}" title="${esc(desc)}" aria-label="Insert ${esc(desc)}">{${esc(key)}}</button>`
      )
      .join('');
  }

  async function mount(el) {
    el.innerHTML = `<div class="flex items-center gap-3">${icon('edit', 'size-5 text-ink-muted')}<h2 class="card-title">Message template</h2></div>
      <div class="mt-4 space-y-3"><div class="sk h-40 w-full"></div><div class="sk h-6 w-1/2"></div></div>`;

    const [tplRes, exRes] = await Promise.all([api('/api/template'), api('/api/template/example')]);
    if (!tplRes.ok) {
      el.innerHTML = UI.errBanner("Couldn't load the message template", tplRes.data.error || 'Try reloading the page.');
      return;
    }
    const t = tplRes.data;
    const example = exRes.ok ? exRes.data.example : null;
    const reason = exRes.ok ? exRes.data.reason : 'Could not load an example invoice.';
    let saved = t.text;
    let savedInfo = { updatedAt: t.updatedAt, isDefault: t.isDefault };

    el.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">${icon('edit', 'size-5 text-ink-muted')}<h2 class="card-title">Message template</h2></div>
        <span class="text-sm text-ink-muted" data-saved-info></span>
      </div>
      <p class="mt-1 text-sm text-ink-muted">This text goes with every invoice PDF as the WhatsApp caption. Click a field to insert it where the cursor is.</p>
      <div class="mt-5 grid gap-6 min-[900px]:grid-cols-2">
        <div>
          <label class="label" for="tpl-text">Message</label>
          <textarea id="tpl-text" class="tpl" rows="9" maxlength="${t.maxLength + 200}" aria-describedby="tpl-count tpl-err"></textarea>
          <div class="mt-1.5 flex items-center justify-between gap-3 text-xs">
            <span id="tpl-err" class="font-medium text-err" role="alert"></span>
            <span id="tpl-count" class="ml-auto tabular-nums text-ink-muted"></span>
          </div>
          <div class="mt-3"><div class="mb-1.5 text-xs font-semibold text-ink-muted uppercase">Insert a field</div>
            <div class="flex flex-wrap gap-2">${chipsHtml(t.variables)}</div></div>
          <div class="mt-5 flex flex-wrap gap-2">
            <button type="button" class="btn primary" data-save>${icon('check')}<span>Save template</span></button>
            <button type="button" class="btn" data-default>Use default text</button>
          </div>
        </div>
        <div>
          <div class="label">Preview</div>
          <p class="mb-2 text-sm text-ink-muted">${
            example ? `Using invoice <strong class="text-ink">${esc(example.invoiceNumber)}</strong> as an example.` : esc(reason || 'No example invoice.')
          }</p>
          <div data-preview aria-live="polite"></div>
        </div>
      </div>`;

    const ta = el.querySelector('#tpl-text');
    const count = el.querySelector('#tpl-count');
    const errEl = el.querySelector('#tpl-err');
    const saveBtn = el.querySelector('[data-save]');
    const preview = el.querySelector('[data-preview]');
    const info = el.querySelector('[data-saved-info]');
    ta.value = saved;

    function showInfo() {
      info.textContent = savedInfo.isDefault ? 'Using the default text' : savedInfo.updatedAt ? `Last saved ${fmtDateTime(savedInfo.updatedAt)}` : '';
    }

    function update() {
      const text = ta.value;
      const err = validate(text, t.variables, t.maxLength);
      count.textContent = `${text.length} / ${t.maxLength}`;
      count.classList.toggle('text-err', text.length > t.maxLength);
      count.classList.toggle('font-semibold', text.length > t.maxLength);
      errEl.textContent = err || '';
      ta.setAttribute('aria-invalid', err ? 'true' : 'false');
      saveBtn.disabled = Boolean(err) || text === saved;
      const fileName = example ? `${example.invoiceNumber}.pdf` : 'INV-000123.pdf';
      preview.innerHTML = UI.waBubble(fileName, previewHtml(text, t.variables, example && example.values));
    }

    ta.addEventListener('input', update);
    el.querySelectorAll('[data-insert]').forEach((b) =>
      b.addEventListener('click', () => {
        const token = `{${b.dataset.insert}}`;
        ta.focus();
        ta.setRangeText(token, ta.selectionStart, ta.selectionEnd, 'end');
        update();
      })
    );
    el.querySelector('[data-default]').addEventListener('click', () => {
      ta.value = t.defaultText;
      update();
      ta.focus();
    });
    saveBtn.addEventListener('click', () =>
      busy(saveBtn, 'Saving…', async () => {
        const r = await api('/api/template', { method: 'PUT', body: { text: ta.value } });
        if (!r.ok) {
          errEl.textContent = r.data.error || "Couldn't save. Try again.";
          return;
        }
        saved = r.data.text;
        ta.value = saved;
        savedInfo = { updatedAt: r.data.updatedAt, isDefault: r.data.isDefault };
        showInfo();
        toast('Message template saved.');
      }).then(update)
    );

    window.addEventListener('beforeunload', (e) => {
      if (ta.value !== saved) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    showInfo();
    update();
  }

  window.TemplateEditor = { mount, validate, previewHtml, chipsHtml };
})();
