(function () {
  'use strict';
  const api = globalThis.ext;
  const C = globalThis.SleepingTabsCore;
  const $ = (id) => document.getElementById(id);
  const local = api.storage.local;

  const CHECKS = ['skipPinned', 'skipAudible', 'skipDirtyForms', 'suspendUninspectable',
    'youtubeSavePosition', 'youtubeThumbnails', 'pagePreviews', 'dimFavicon', 'wakeOnFocus', 'restoreReopened'];

  let savedTimer = null;
  function flashSaved() {
    $('saved').hidden = false;
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => { $('saved').hidden = true; }, 1200);
  }

  async function loadSettings() {
    return C.normalizeSettings((await local.get('settings')).settings);
  }

  async function save(patch) {
    const current = await loadSettings();
    await local.set({ settings: C.normalizeSettings({ ...current, ...patch }) });
    flashSaved();
  }

  function fill(s) {
    const sel = $('idleMinutes');
    if (![...sel.options].some((o) => Number(o.value) === s.idleMinutes)) {
      const o = document.createElement('option');
      o.value = String(s.idleMinutes);
      o.textContent = s.idleMinutes + ' minutes';
      sel.appendChild(o);
    }
    sel.value = String(s.idleMinutes);
    for (const k of CHECKS) $(k).checked = !!s[k];
    if (document.activeElement !== $('allowlist')) $('allowlist').value = s.allowlist.join('\n');
    if (document.activeElement !== $('titlePrefix')) $('titlePrefix').value = s.titlePrefix;
  }

  function fmtTime(ts) {
    return ts ? new Date(ts).toLocaleString() : 'never';
  }

  async function renderStatus() {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    const st = await api.runtime.sendMessage({ type: 'status', tabId: tab && tab.id, windowId: tab && tab.windowId });
    if (!st) return;

    const list = $('lost-list');
    list.textContent = '';
    for (const e of st.lost) {
      const li = document.createElement('li');
      const t = document.createElement('span');
      t.className = 't';
      t.textContent = e.title || e.url;
      t.title = e.url;
      const reopen = document.createElement('button');
      reopen.textContent = 'Reopen';
      reopen.addEventListener('click', async () => {
        await api.runtime.sendMessage({ type: 'reopen-lost', keys: [e.key] });
        renderStatus();
      });
      li.append(t, reopen);
      list.appendChild(li);
    }
    $('lost-empty').hidden = st.lost.length > 0;

    const closedList = $('closed-list');
    closedList.textContent = '';
    for (const e of st.closed || []) {
      const li = document.createElement('li');
      const t = document.createElement('span');
      t.className = 't';
      t.textContent = e.title || e.url;
      t.title = e.url;
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = new Date(e.closedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const reopen = document.createElement('button');
      reopen.textContent = 'Reopen';
      reopen.addEventListener('click', async () => {
        await api.runtime.sendMessage({ type: 'reopen-closed', keys: [e.key] });
        renderStatus();
      });
      li.append(t, when, reopen);
      closedList.appendChild(li);
    }
    $('closed-empty').hidden = (st.closed || []).length > 0;
    $('lost-actions').hidden = st.lost.length === 0;

    const m = st.meta || {};
    const l = m.lastLaunch || {};
    const s = l.survey || {};
    const rows = [
      ['Current base URL', st.base],
      ['Previous base URL', l.previousBase || m.previousBase || 'none recorded'],
      ['Base changed at last start', l.previousBase ? String(l.previousBase !== l.base) : 'unknown'],
      ['Last start', fmtTime(l.at) + (l.reason ? ' (' + l.reason + ')' : '')],
      ['Tabs seen at start', l.tabs ?? '-'],
      ['Placeholders on current base', s.currentOrigin ?? '-'],
      ['Placeholders on an old base', s.foreignOrigin ?? '-'],
      ['Placeholders without query', s.payloadless ?? '-'],
      ['Tabs with hidden URL', s.unknownUrl ?? '-'],
      ['Rewritten to current base', l.rewritten ?? '-'],
      ['Restored from registry', l.restored ?? '-'],
      ['Marked lost', l.lost ?? '-'],
      ['Last empty tab seen', m.lastBlankTab
        ? fmtTime(m.lastBlankTab.at) + ', position ' + (m.lastBlankTab.index + 1) + ' of ' + m.lastBlankTab.tabs +
          (m.lastBlankTab.matched ? ', restored "' + m.lastBlankTab.matched + '"' : ', not restored')
        : 'none'],
    ];
    const dl = $('diag');
    dl.textContent = '';
    for (const [k, v] of rows) {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = String(v);
      dl.append(dt, dd);
    }
  }

  async function renderShortcuts() {
    const ul = $('shortcuts');
    try {
      const cmds = await api.commands.getAll();
      for (const c of cmds) {
        if (!c.description) continue;
        const li = document.createElement('li');
        li.textContent = c.description + ': ' + (c.shortcut || 'not set');
        ul.appendChild(li);
      }
    } catch (e) {
      ul.textContent = 'Shortcut list not available in this browser.';
    }
  }

  $('idleMinutes').addEventListener('change', (e) => save({ idleMinutes: Number(e.target.value) }));
  for (const k of CHECKS) $(k).addEventListener('change', (e) => save({ [k]: e.target.checked }));
  $('allowlist').addEventListener('change', (e) => {
    const list = e.target.value.split(/[\s,]+/).map(C.normalizeDomain).filter(Boolean);
    save({ allowlist: list });
    e.target.value = Array.from(new Set(list)).join('\n');
  });
  $('titlePrefix').addEventListener('change', (e) => save({ titlePrefix: e.target.value.trim() }));
  $('reopen-all').addEventListener('click', async () => {
    await api.runtime.sendMessage({ type: 'reopen-lost' });
    renderStatus();
  });
  $('dismiss-all').addEventListener('click', async () => {
    await api.runtime.sendMessage({ type: 'dismiss-lost' });
    renderStatus();
  });
  api.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.settings) fill(C.normalizeSettings(changes.settings.newValue));
    if (changes.registry || changes.meta) renderStatus();
  });

  loadSettings().then(fill);
  renderStatus();
  renderShortcuts();
})();
