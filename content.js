(() => {
  'use strict';
  if (window.__cbmInstalled) return;
  window.__cbmInstalled = true;
  const C = globalThis.CBMCore, N = globalThis.CBMNetwork, O = globalThis.CBMOperations;
  const selected = new Set(), records = new Map(), removed = new Set(), uncertain = new Map();
  const rootsSelector = 'nav, aside, #stage-slideover-sidebar';
  const linksSelector = 'nav a[href], aside a[href], #stage-slideover-sidebar a[href], [data-testid="history-item"] a[href], a[data-testid^="history-item"]';
  const rowHeight = 52;
  let host, shadow, el = {}, client, controller, lastReport;
  let opened = false, busy = false, lastPanel = null, lastSide = null;
  let sideOrder = [], view = [], viewIds = [], scanTimer, renderTimer, progressTimer;
  let sidebarObserver, discoveryObserver, observedRoots = [];
  let downloadURLs = [], startedAt = 0, cooldownUntil = 0;

  function cookie(name) {
    try { return decodeURIComponent(document.cookie.split('; ').find(s => s.startsWith(name + '='))?.slice(name.length + 1) || ''); }
    catch { return ''; }
  }
  function setStatus(text) { if (el.status) el.status.textContent = text; }
  function begin() {
    busy = true;
    controller = new AbortController();
    cooldownUntil = 0;
    client.limiter.configure(el.pace.value);
    render();
  }
  function end() {
    clearInterval(progressTimer);
    clearTimeout(renderTimer);
    renderTimer = null;
    client.clearToken();
    busy = false;
    controller = null;
    render();
    scan();
  }
  function addRecord(id, title, extra = {}) {
    if (removed.has(id)) return;
    const previous = records.get(id), name = title || previous?.title || 'Untitled';
    records.set(id, {...previous, id, title: name, searchTitle: name.toLocaleLowerCase(), ...extra});
  }
  function sidebarLinks() {
    const result = [];
    for (const link of document.querySelectorAll(linksSelector)) {
      try {
        const url = new URL(link.href), id = C.idFromPath(url.pathname);
        if (url.origin === location.origin && id && !removed.has(id)) result.push({link, id});
      } catch { /* ChatGPT can render incomplete links temporarily. */ }
    }
    return result;
  }
  function scan() {
    if (!opened || busy) return;
    for (const box of document.querySelectorAll('.cbm-sidebar-check')) if (removed.has(box.dataset.cbmId)) box.remove();
    const links = sidebarLinks();
    sideOrder = [...new Set(links.map(item => item.id))];
    let changed = false;
    for (const {link, id} of links) {
      const title = link.textContent.trim() || link.getAttribute('aria-label') || 'Untitled';
      if (!records.has(id) || records.get(id).title !== title) {
        addRecord(id, title, {source: records.get(id)?.source || 'sidebar'});
        changed = true;
      }
      let box = link.querySelector(':scope > .cbm-sidebar-check');
      if (box && box.dataset.cbmId !== id) { box.remove(); box = null; }
      if (!box) {
        box = document.createElement('input');
        box.type = 'checkbox';
        box.className = 'cbm-sidebar-check';
        box.dataset.cbmId = id;
        box.addEventListener('pointerdown', event => event.stopPropagation());
        box.addEventListener('click', event => {
          event.preventDefault(); event.stopPropagation();
          if (busy) return;
          choose(id, event.shiftKey, sideOrder, lastSide, !selected.has(id));
          lastSide = id;
          // preventDefault restores the browser's pre-click checkbox state.
          setTimeout(syncSide, 0);
        });
        box.addEventListener('keydown', event => {
          if (event.key !== ' ') return;
          event.preventDefault(); event.stopPropagation();
          if (!busy) { choose(id, event.shiftKey, sideOrder, lastSide, !selected.has(id)); lastSide = id; }
        });
        link.prepend(box);
      }
      if (box.getAttribute('aria-label') !== 'Select ' + title) box.setAttribute('aria-label', 'Select ' + title);
      box.checked = selected.has(id);
      box.disabled = busy;
    }
    if (changed) queueRender();
  }
  function syncSide() {
    for (const box of document.querySelectorAll('.cbm-sidebar-check')) {
      box.checked = selected.has(box.dataset.cbmId); box.disabled = busy;
    }
  }
  function scheduleScan() {
    if (scanTimer || busy) return;
    scanTimer = setTimeout(() => { scanTimer = null; scan(); }, 150);
  }
  function watchSidebar() {
    sidebarObserver = new MutationObserver(mutations => {
      if (mutations.some(m => {
        if (m.target.nodeType === 1 && m.target.matches('.cbm-sidebar-check')) return false;
        return m.type !== 'childList' || ![...m.addedNodes, ...m.removedNodes].every(node => node.nodeType === 1 && node.matches('.cbm-sidebar-check'));
      })) scheduleScan();
    });
    const attach = () => {
      const roots = [...document.querySelectorAll(rootsSelector)];
      if (roots.length === observedRoots.length && roots.every((root, index) => root === observedRoots[index])) return;
      observedRoots = roots;
      sidebarObserver.disconnect();
      for (const root of roots) sidebarObserver.observe(root, {childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['href', 'aria-label']});
      scheduleScan();
    };
    attach();
    discoveryObserver = new MutationObserver(mutations => {
      const replaced = observedRoots.some(root => !root.isConnected);
      const added = mutations.some(m => [...m.addedNodes].some(node => node.nodeType === 1 && (node.matches(rootsSelector) || node.querySelector(rootsSelector))));
      if (replaced || added) attach();
    });
    discoveryObserver.observe(document.body, {childList: true, subtree: true});
  }
  function choose(id, shift, order, previous, value) {
    for (const target of shift ? C.range(order, previous, id) : [id]) {
      if (!records.has(target)) continue;
      if (value) selected.add(target); else selected.delete(target);
    }
    render();
  }
  function timestamp(value) {
    if (!value) return 0;
    return typeof value === 'number' ? (value < 1e12 ? value * 1000 : value) : Date.parse(value) || 0;
  }
  function visible() {
    const query = el.search.value.trim().toLocaleLowerCase(), filter = el.filter.value;
    const before = el.before.value ? Date.parse(el.before.value + 'T00:00:00') : 0;
    const rows = [...records.values()].filter(row => (!query || row.searchTitle.includes(query)) &&
      (!before || timestamp(row.updated) && timestamp(row.updated) < before) &&
      (filter === 'all' || filter === 'selected' && selected.has(row.id) ||
        filter === 'archived' && row.archived === true || filter === 'active' && row.archived === false ||
        filter === 'unknown' && row.archived === undefined || filter === 'uncertain' && uncertain.has(row.id)));
    if (el.sort.value === 'title') rows.sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
    else {
      const direction = el.sort.value === 'oldest' ? 1 : -1;
      rows.sort((a, b) => direction * (timestamp(a.updated) - timestamp(b.updated)) || a.id.localeCompare(b.id));
    }
    return rows;
  }
  function queueRender() {
    if (!renderTimer) renderTimer = setTimeout(() => { renderTimer = null; render(); }, 150);
  }
  function renderWindow() {
    if (!el.rows) return;
    const focusedId = shadow.activeElement?.dataset.id;
    const start = Math.max(0, Math.floor(el.list.scrollTop / rowHeight) - 4);
    const end = Math.min(view.length, start + Math.ceil(el.list.clientHeight / rowHeight) + 10);
    el.space.style.height = Math.max(70, view.length * rowHeight) + 'px';
    el.rows.style.top = start * rowHeight + 'px';
    const fragment = document.createDocumentFragment();
    for (const record of view.slice(start, end)) {
      const row = document.createElement('label'); row.className = 'chat';
      const box = document.createElement('input'); box.type = 'checkbox'; box.dataset.id = record.id;
      box.setAttribute('aria-label', 'Select ' + record.title);
      box.checked = selected.has(record.id); box.disabled = busy;
      const text = document.createElement('span'); text.className = 'chattext';
      const title = document.createElement('span'); title.textContent = title.title = record.title;
      const metadata = document.createElement('small');
      metadata.textContent = [uncertain.has(record.id) ? 'Outcome uncertain' : record.archived === true ? 'Archived' : record.archived === false ? 'Active' : 'Status unknown',
        record.updated ? new Date(timestamp(record.updated)).toLocaleDateString() : ''].filter(Boolean).join(' · ');
      text.append(title, metadata); row.append(box, text); fragment.append(row);
    }
    if (!view.length) {
      const empty = document.createElement('div'); empty.className = 'empty';
      empty.textContent = 'No matching chats. Open your sidebar or load history.'; fragment.append(empty);
    }
    el.rows.replaceChildren(fragment);
    if (focusedId) el.rows.querySelector(`input[data-id="${focusedId}"]`)?.focus({preventScroll: true});
  }
  function render() {
    if (!el.list) return;
    view = visible(); viewIds = view.map(row => row.id);
    const visibleSet = new Set(viewIds), hidden = [...selected].filter(id => !visibleSet.has(id)).length;
    el.count.textContent = `${selected.size} selected (${hidden} hidden) · ${view.length} shown · ${records.size} found`;
    el.list.scrollTop = Math.min(el.list.scrollTop, Math.max(0, view.length * rowHeight - el.list.clientHeight));
    renderWindow();
    for (const id of ['all', 'none', 'load', 'loadArchived', 'archive', 'delete', 'export', 'close', 'search', 'filter', 'workers', 'pace', 'sort', 'before', 'verify']) {
      el[id].disabled = busy || ['archive', 'delete', 'export', 'none'].includes(id) && !selected.size || id === 'all' && !view.length || id === 'verify' && !uncertain.size;
    }
    el.stop.disabled = !busy || controller?.signal.aborted;
    el.report.disabled = busy || !lastReport;
    el.resume.disabled = busy || !lastReport || !lastReport.results.some(row => row.status !== 'completed' && records.has(row.id));
    syncSide();
  }
  function releaseDownloads() {
    downloadURLs.forEach(url => URL.revokeObjectURL(url)); downloadURLs = [];
    if (el.downloads) el.downloads.replaceChildren();
  }
  function downloadLink(blob, name, label) {
    const url = URL.createObjectURL(blob); downloadURLs.push(url);
    const link = document.createElement('a'); link.href = url; link.download = name; link.textContent = label || name;
    el.downloads.append(link); return link;
  }
  function reportErrors(report) {
    el.errors.textContent = report.results.filter(row => row.status === 'failed' || row.status === 'uncertain')
      .map(row => `${row.status}: ${row.title} (${row.id})\n${row.error || ''}`).join('\n\n');
    el.errorDetails.hidden = !el.errors.textContent;
  }
  function progress(report) {
    const count = O.counts(report), elapsed = Math.max(0.001, (Date.now() - startedAt) / 1000);
    const finished = count.completed + count.failed + count.uncertain, remaining = report.results.length - finished, rate = finished / elapsed;
    const estimate = rate ? Math.ceil(remaining / rate) + 's remaining' : 'estimating…';
    const cooling = cooldownUntil > Date.now() ? `\nRate limited: waiting ${Math.ceil((cooldownUntil - Date.now()) / 1000)}s; pacing slowed.` : '';
    const verb = report.operation === 'export' ? 'prepared for download' : report.operation === 'archive' ? 'archived' : 'deleted';
    setStatus(`${controller?.signal.aborted ? 'Stopping; waiting for sent requests. ' : ''}${count.completed}/${report.results.length} ${verb}. ${count.running} in progress.\n${Math.floor(elapsed)}s elapsed · ${rate.toFixed(1)}/s · ${estimate}${cooling}`);
  }
  function confirmRun(operation, targets) {
    const preview = targets.slice(0, 12).map(row => '• ' + row.title.replace(/[\r\n]/g, ' ')).join('\n') + (targets.length > 12 ? '\n…and ' + (targets.length - 12) + ' more' : '');
    const uncertainCount = targets.filter(row => uncertain.has(row.id)).length;
    const warning = uncertainCount ? `\n\n${uncertainCount} selected chat(s) have an uncertain previous outcome. Verify them in ChatGPT before retrying.` : '';
    if (operation === 'delete') {
      if (!confirm(`Permanently delete ${targets.length} selected chat(s), including their uploaded/generated artifacts? This cannot be undone. Hidden selected chats are included.\n\n${preview}${warning}\n\nExport first if you need a backup.`)) return false;
      if (prompt(`Type DELETE ${targets.length} to confirm permanent deletion.`) !== `DELETE ${targets.length}`) { setStatus('Deletion cancelled.'); return false; }
      return true;
    }
    return confirm(operation === 'archive' ? `Archive ${targets.length} selected chat(s)? Hidden selected chats are included.\n\n${preview}${warning}` :
      `Export ${targets.length} selected chat(s)? Markdown and JSON only; binary attachments are not included. Large exports produce multiple ZIP parts. Previous export links will be replaced.`);
  }
  async function detail(record, signal, onDispatch) {
    const data = await client.request('/conversation/' + record.id, {signal, onDispatch});
    if (!data || typeof data !== 'object') throw Error('Invalid conversation response.');
    if (data.conversation_id && data.conversation_id.toLowerCase() !== record.id) throw Error('Conversation identity mismatch.');
    if (data.has_previous_page === true || data.has_more === true) throw Error('Conversation response is paginated; use official data export for a complete copy.');
    return data;
  }
  async function run(operation, targetIds = [...selected]) {
    if (busy) return;
    const targets = targetIds.map(id => records.get(id)).filter(Boolean);
    if (!targets.length || !confirmRun(operation, targets)) return;
    begin();
    const exporter = operation === 'export' ? new globalThis.CBMExporter.ExportBatches() : null;
    if (exporter) releaseDownloads();
    startedAt = Date.now();
    const report = O.createReport(operation, targets, client.scope);
    lastReport = report;
    progress(report); progressTimer = setInterval(() => progress(report), 500);
    try {
      await N.abortable(client.session(true), controller.signal);
      report.scope = client.scope;
      await O.execute({report, concurrency: Number(el.workers.value), controller,
        onUpdate: row => { if (row.status === 'uncertain') uncertain.set(row.id, {operation, row}); queueRender(); },
        task: async (row, onDispatch, signal) => {
          if (operation === 'export') exporter.add(row, await detail(row, signal, onDispatch));
          else {
            const archive = operation === 'archive';
            await client.request(archive ? '/conversation/' + row.id : '/conversation/id/' + row.id + '?delete_generated_artifacts=true&delete_uploaded_artifacts=true', {
              method: archive ? 'PATCH' : 'DELETE', body: archive ? {is_archived: true} : undefined, signal, onDispatch
            });
            uncertain.delete(row.id); selected.delete(row.id);
            if (archive) records.get(row.id).archived = true;
            else { removed.add(row.id); records.delete(row.id); }
          }
        }
      });
      clearInterval(progressTimer);
      if (exporter) {
        const archives = exporter.finish(report), stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const links = archives.map((blob, index) => downloadLink(blob, `chat-backup-${stamp}-part-${index + 1}.zip`, `Save ZIP part ${index + 1}/${archives.length}`));
        if (links.length === 1) links[0].click();
      }
      const count = O.counts(report), verb = operation === 'export' ? 'prepared for download' : operation === 'archive' ? 'archived' : 'deleted';
      setStatus(`${report.stopped ? 'Stopped.' : 'Run ended.'} ${count.completed}/${targets.length} ${verb}. ${count.failed} failed, ${count.uncertain} uncertain, ${count['not-attempted']} not attempted.` +
        (exporter ? '\nSave every ZIP part below and check EXPORT-MANIFEST.json before deleting.' : count.completed ? '\nRefresh ChatGPT to update its sidebar.' : '') +
        (count.uncertain ? '\nVerify uncertain outcomes before retrying.' : ''));
      reportErrors(report);
    } catch (error) {
      report.endedAt ||= new Date().toISOString();
      report.stopped = controller.signal.aborted;
      report.error = error.message;
      setStatus(error.name === 'AbortError' ? 'Stopped before dispatching more requests.' : 'Run stopped: ' + error.message);
      reportErrors(report);
    } finally { end(); }
  }
  async function resume() {
    if (!lastReport || busy) return;
    // Recheck the bound account and repeat normal confirmation in run().
    await run(lastReport.operation, lastReport.results.filter(row => row.status !== 'completed').map(row => row.id));
  }
  async function verify() {
    if (busy || !uncertain.size) return;
    begin();
    const notes = [];
    try {
      await N.abortable(client.session(true), controller.signal);
      await N.pool([...uncertain.keys()], Number(el.workers.value), async id => {
        try {
          const data = await detail({id}, controller.signal);
          if (data.is_archived === true && uncertain.get(id)?.operation === 'archive') {
            const result = uncertain.get(id).row;
            const record = records.get(id); if (record) record.archived = true;
            selected.delete(id); uncertain.delete(id);
            result.status = 'completed'; result.verification = 'Archive confirmed by read request.'; delete result.error;
            notes.push(`${id}: archived, confirmed.`);
          } else notes.push(`${id}: conversation still accessible${data.is_archived === false ? ', active' : ''}. Review before retrying.`);
        } catch (error) {
          if (error.name === 'AbortError') return;
          notes.push(`${id}: ${error.status === 404 ? 'not accessible (404); verify deletion in ChatGPT.' : error.message}`);
          if (!error.status || [401, 403, 429].includes(error.status)) controller.abort();
        }
      }, controller.signal);
      setStatus(notes.join('\n') || 'Verification stopped.');
      if (lastReport) reportErrors(lastReport);
    } catch (error) { setStatus('Verification stopped: ' + error.message); }
    finally { end(); }
  }
  async function load(archived) {
    if (busy) return;
    begin();
    let offset = 0, added = 0;
    const pages = new Set();
    try {
      await N.abortable(client.session(true), controller.signal);
      while (!controller.signal.aborted) {
        setStatus(`Loading ${archived ? 'archived' : 'active'} history… ${offset} scanned`);
        const data = await client.request(`/conversations?offset=${offset}&limit=100&order=updated&is_archived=${archived}`, {signal: controller.signal});
        if (!Array.isArray(data.items)) throw Error('Unexpected history response.');
        if (!data.items.length) break;
        const signature = data.items.map(item => item.id).join(',');
        if (pages.has(signature)) throw Error('History endpoint returned a repeated page.');
        pages.add(signature);
        let valid = 0;
        for (const item of data.items) {
          if (!C.uuid.test(item.id || '')) continue;
          const id = item.id.toLowerCase();
          if (!records.has(id) && !removed.has(id)) added++;
          addRecord(id, item.title, {archived: item.is_archived ?? archived, updated: item.update_time, source: 'history'}); valid++;
        }
        offset += data.items.length; queueRender();
        if (data.total != null && offset >= data.total || data.items.length < 100 && data.total == null) break;
        if (!valid) throw Error('No valid conversation IDs in history response.');
      }
      setStatus(`${controller.signal.aborted ? 'Stopped.' : 'History loaded.'} ${added} new chats; ${offset} scanned. Project chats may need to be opened in the sidebar.`);
    } catch (error) { setStatus(`${error.name === 'AbortError' ? 'Stopped.' : 'History load stopped: ' + error.message} ${added} new chats retained.`); }
    finally { end(); }
  }
  function build() {
    host = document.createElement('div'); host.id = 'cbm-manager-host';
    host.style.cssText = 'position:fixed;top:76px;right:16px;z-index:2147483647;width:min(450px,calc(100vw - 32px));';
    shadow = host.attachShadow({mode: 'closed'});
    shadow.innerHTML = `<section class="panel" aria-label="Chat Bulk Manager">
      <header><div><h2>Chat Bulk Manager</h2><small>Local only · no ads</small></div><button id="close" title="Close manager" aria-label="Close manager">×</button></header>
      <div class="body">
        <div class="row"><button id="load">Load active history</button><button id="loadArchived">Load archived</button></div>
        <div class="row"><input type="search" id="search" placeholder="Search chat titles" aria-label="Search chat titles"><select id="filter" aria-label="Filter chats"><option value="all">All loaded</option><option value="active">Active</option><option value="archived">Archived</option><option value="unknown">Status unknown</option><option value="selected">Selected</option><option value="uncertain">Uncertain outcomes</option></select></div>
        <div class="row"><select id="sort" aria-label="Sort chats"><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="title">Title A–Z</option></select><label class="date">Updated before <input id="before" type="date" aria-label="Updated before date"></label></div>
        <details><summary>Speed settings</summary><div class="row settings"><label>Parallel requests <select id="workers"><option>1</option><option>2</option><option selected>4</option><option>6</option><option>8</option></select></label><label>Request spacing <select id="pace"><option value="1100">1100 ms</option><option value="500">500 ms</option><option value="250" selected>250 ms</option><option value="100">100 ms</option></select></label></div><small>All workers share this spacing. Rate limits slow the run automatically.</small></details>
        <div class="row"><button id="all">Select shown</button><button id="none">Clear</button></div><span id="count"></span>
        <div id="list"><div id="space"><div id="rows"></div></div></div>
        <small>Shift-click a range. Hidden selections are included in actions. Dates require loaded history.</small>
      </div>
      <footer><div class="actions"><button id="export">Export ZIP</button><button id="archive">Archive</button><button id="delete">Delete</button></div>
        <div id="status" role="status" aria-live="polite">Select chats in the list or sidebar.</div><button id="stop">Stop queued requests</button>
        <div class="row recovery"><button id="resume">Resume remaining</button><button id="verify">Verify uncertain</button><button id="report">Save run report</button></div>
        <details id="errorDetails" hidden><summary>All errors</summary><pre id="errors"></pre></details><div id="downloads"></div>
      </footer></section>`;
    const style = document.createElement('link'); style.rel = 'stylesheet'; style.href = chrome.runtime.getURL('manager.css'); shadow.prepend(style);
    for (const id of ['close', 'load', 'loadArchived', 'search', 'filter', 'sort', 'before', 'workers', 'pace', 'all', 'none', 'count', 'list', 'space', 'rows', 'export', 'archive', 'delete', 'status', 'stop', 'resume', 'verify', 'report', 'downloads', 'errors', 'errorDetails']) el[id] = shadow.getElementById(id);
    el.close.onclick = close;
    for (const id of ['search', 'filter', 'sort', 'before']) el[id].addEventListener(id === 'search' ? 'input' : 'change', () => { lastPanel = null; el.list.scrollTop = 0; render(); });
    el.all.onclick = () => { view.forEach(row => selected.add(row.id)); render(); };
    el.none.onclick = () => { selected.clear(); lastPanel = lastSide = null; render(); };
    el.list.addEventListener('scroll', renderWindow, {passive: true});
    el.rows.addEventListener('click', event => {
      const box = event.target.closest('input[data-id]');
      if (!box || busy) return;
      const id = box.dataset.id;
      choose(id, event.shiftKey, viewIds, lastPanel, box.checked); lastPanel = id;
    });
    el.load.onclick = () => load(false); el.loadArchived.onclick = () => load(true);
    for (const operation of ['archive', 'delete', 'export']) el[operation].onclick = () => run(operation);
    el.stop.onclick = () => { controller?.abort(); el.stop.disabled = true; setStatus('Stopping queued requests; waiting for requests already sent.'); };
    el.resume.onclick = resume; el.verify.onclick = verify;
    el.report.onclick = () => { if (lastReport) downloadLink(new Blob([JSON.stringify(lastReport, null, 2)], {type: 'application/json'}), 'chat-bulk-run-report.json', 'Save run report again').click(); };
    document.body.append(host); style.onload = renderWindow; render();
  }
  function close() {
    if (busy) return;
    opened = false; sidebarObserver?.disconnect(); discoveryObserver?.disconnect(); observedRoots = [];
    clearTimeout(scanTimer); clearTimeout(renderTimer); clearInterval(progressTimer); scanTimer = renderTimer = null;
    document.querySelectorAll('.cbm-sidebar-check').forEach(box => box.remove());
    releaseDownloads(); host?.remove(); host = shadow = null; el = {};
    selected.clear(); records.clear(); removed.clear(); uncertain.clear();
    client?.dispose(); client = controller = lastReport = null; lastPanel = lastSide = null;
  }
  async function open() {
    opened = true;
    client = new N.Client({cookie, onCooldown: ms => { cooldownUntil = Math.max(cooldownUntil, Date.now() + ms); }});
    build(); begin(); setStatus('Checking your ChatGPT session…');
    try {
      await N.abortable(client.session(true), controller.signal);
      setStatus('Select chats in the list or sidebar. Keep this tab open during a run.');
    } catch (error) { setStatus('Session check stopped: ' + error.message); }
    finally { end(); }
    watchSidebar();
  }
  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message?.type !== 'CBM_TOGGLE') return;
    if (opened) close(); else open(); reply({ok: true});
  });
})();
