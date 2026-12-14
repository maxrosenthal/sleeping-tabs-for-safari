(function () {
  'use strict';
  const api = globalThis.ext;
  const $ = (id) => document.getElementById(id);
  let tab = null;
  let status = null;

  const send = (msg) => api.runtime.sendMessage(msg);

  function timeString(ts) {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  async function refresh() {
    [tab] = await api.tabs.query({ active: true, currentWindow: true });
    status = await send({ type: 'status', tabId: tab && tab.id, windowId: tab && tab.windowId });
    if (!status) return;

    const pill = $('status');
    pill.classList.toggle('paused', status.paused);
    if (status.pausedUntilRelaunch) pill.textContent = 'Paused until relaunch';
    else if (status.pausedUntil) pill.textContent = 'Paused until ' + timeString(status.pausedUntil);
    else if (!status.idleMinutes) pill.textContent = 'Automatic sleep off';
    else pill.textContent = 'After ' + status.idleMinutes + ' min';

    const t = status.tab || {};
    const suspendBtn = $('suspend-tab');
    suspendBtn.textContent = t.suspended ? 'Wake this tab' : 'Put this tab to sleep';
    suspendBtn.disabled = !t.suspended && !t.http;

    $('suspend-others').disabled = status.window.total <= 1;
    $('wake-window').disabled = status.window.suspended === 0;

    const siteToggle = $('site-toggle');
    siteToggle.checked = !!t.allowlisted;
    siteToggle.disabled = !t.host;
    $('site-row').classList.toggle('disabled', !t.host);
    $('site-host').textContent = t.host ? t.host.replace(/^www\./, '') : 'this site';

    $('pause-hour').parentElement.hidden = status.paused;
    $('resume').hidden = !status.paused;

    // The last sleeping tab closed in the past hour, for "oops, closed the wrong tab".
    const last = (status.closed || [])[0];
    const recent = last && Date.now() - last.closedAt < 3600 * 1000;
    $('closed').hidden = !recent;
    if (recent) {
      const title = last.title || last.url;
      $('reopen-closed').textContent = 'Reopen: ' + (title.length > 34 ? title.slice(0, 33) + '...' : title);
      $('reopen-closed').title = 'Reopen the last closed sleeping tab (Option+Shift+T)';
    }

    const lost = status.lost || [];
    $('lost').hidden = lost.length === 0;
    $('lost-text').textContent = lost.length === 1
      ? '1 sleeping tab was closed with its window or could not be restored after a relaunch.'
      : lost.length + ' sleeping tabs were closed with their window or could not be restored after a relaunch.';

    $('counts').textContent = status.window.suspended + ' of ' + status.window.total + ' tabs asleep';
  }

  async function act(msg, close) {
    document.body.style.cursor = 'progress';
    try {
      await send(msg);
    } finally {
      document.body.style.cursor = '';
    }
    if (close) window.close();
    else refresh();
  }

  $('suspend-tab').addEventListener('click', () =>
    act({ type: status.tab.suspended ? 'wake' : 'suspend', tabId: tab.id }, true));
  $('suspend-others').addEventListener('click', () => act({ type: 'suspend-others', windowId: tab.windowId }));
  $('wake-window').addEventListener('click', () => act({ type: 'wake-window', windowId: tab.windowId }, true));
  $('site-toggle').addEventListener('change', () => act({ type: 'toggle-site', url: tab.url }));
  $('pause-hour').addEventListener('click', () => act({ type: 'pause', mode: 'hour' }));
  $('pause-relaunch').addEventListener('click', () => act({ type: 'pause', mode: 'relaunch' }));
  $('resume').addEventListener('click', () => act({ type: 'pause', mode: 'off' }));
  $('reopen-closed').addEventListener('click', () => act({ type: 'reopen-closed' }, true));
  $('reopen-lost').addEventListener('click', () => act({ type: 'reopen-lost' }));
  $('dismiss-lost').addEventListener('click', () => act({ type: 'dismiss-lost' }));
  $('open-settings').addEventListener('click', (e) => {
    e.preventDefault();
    api.runtime.openOptionsPage();
    window.close();
  });

  refresh();
})();
