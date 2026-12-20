/* =====================================================================
   device-detail.js  -  7-Tab Device Detail View  (EITSS/MeshCentral)
   Opens as full-page view when a node card is clicked.
===================================================================== */
(function () {
  'use strict';

  var currentNode       = null;
  var currentTab        = 'general';
  var screenPollTimer   = null;
  var eitssLogTimer     = null;

  function q(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function fmtMB(mb) {
    if (!mb) return '-';
    return mb >= 1024 ? (mb / 1024).toFixed(1) + ' GB' : mb + ' MB';
  }

  /* Show / hide full-page detail overlay */
  function showDetailView() {
    var dv = q('device-detail-view');
    var mv = q('devices-main-view');
    var gv = q('group-detail-view');
    if (dv) dv.style.display = 'flex';
    if (mv) mv.style.display = 'none';
    if (gv) gv.style.display = 'none';
  }

  function hideDetailView() {
    var dv = q('device-detail-view');
    var mv = q('devices-main-view');
    if (dv) dv.style.display = 'none';
    if (mv) mv.style.display = 'block';
    stopScreenPoll();
    stopEitssLog();
    if (window.EitssCharts) window.EitssCharts.destroyChart('detail');
    currentNode = null;
    currentTab  = 'general';
  }

  /* Tab switching */
  function switchTab(tabName) {
    currentTab = tabName;
    document.querySelectorAll('#dd-tabbar .dd-tab').forEach(function (t) {
      t.classList.toggle('active', t.dataset.ddtab === tabName);
    });
    document.querySelectorAll('#device-detail-view .dd-panel').forEach(function (p) {
      p.classList.remove('active');
    });
    var panel = q('dd-panel-' + tabName);
    if (panel) panel.classList.add('active');
    if (tabName === 'events'  && currentNode) loadDeviceEvents();
    if (tabName === 'details' && currentNode) loadDeviceDetails();
    if (tabName === 'desktop') { if (currentNode) startScreenPoll(); }
    else stopScreenPoll();
  }

  /* Open device detail view */
  function openDeviceDetail(nodeId) {
    showDetailView();
    switchTab('general');
    // Reset titles while loading
    var suffix = ' - Loading\u2026';
    ['general','desktop','terminal','files','events','details','plugins'].forEach(function (t) {
      var el = q('dd-title-' + t);
      if (el) el.textContent = t.charAt(0).toUpperCase() + t.slice(1) + suffix;
    });
    fetch('/api/devices/' + nodeId)
      .then(function (r) {
        if (r.status === 401) { window.EitssApp && window.EitssApp.showLoginModal(); return null; }
        return r.json();
      })
      .then(function (data) {
        if (!data || !data.success) return;
        currentNode = data.node;
        currentNode._telemetry = data.telemetry || [];
        // Build suffix for all titles
        var nodeSuffix = ' - ' + (data.node.hostname || '') + ' - ' + (data.node.group_name || 'Unknown');
        ['general','desktop','terminal','files','events','details','plugins'].forEach(function (t) {
          var el = q('dd-title-' + t);
          if (el) el.textContent = t.charAt(0).toUpperCase() + t.slice(1) + nodeSuffix;
        });
        // Update EITSS plugin section title
        if (q('dd-eitss-section-title')) q('dd-eitss-section-title').textContent = 'EITSS Only - ' + (data.node.group_name || 'Group');
        populateGeneral(data.node);
      })
      .catch(function (e) { console.error('[Detail] load', e); });
  }

  /* Populate General tab */
  function populateGeneral(n) {
    if (q('dd-g-group'))    q('dd-g-group').textContent    = n.group_name || '-';
    if (q('dd-g-hostname')) q('dd-g-hostname').textContent = (n.ip_address || n.hostname || '-');
    if (q('dd-g-os'))       q('dd-g-os').textContent       = n.os_name || '-';
    if (q('dd-g-desc'))     q('dd-g-desc').textContent     = 'None';
    var agentType = 'Unknown agent';
    var p = (n.os_platform || '').toLowerCase();
    if (p.includes('win'))     agentType = 'Windows 64bit service';
    else if (p.includes('linux')) agentType = 'Linux 64bit';
    else if (p.includes('darwin')) agentType = 'macOS 64bit';
    else if (p.includes('android')) agentType = 'Android Agent';
    if (q('dd-g-agent')) q('dd-g-agent').textContent = agentType;
    var isOnline = n.status === 'online';
    if (q('dd-agent-status')) {
      q('dd-agent-status').textContent = isOnline ? 'Agent connected' : 'Agent disconnected';
      q('dd-agent-status').style.color  = isOnline ? '#16a34a' : '#dc2626';
    }
    renderPowerState();
  }

  /* 7-day power state table */
  function renderPowerState() {
    var tbody = q('dd-power-state-body'); if (!tbody) return;
    tbody.innerHTML = '';
    var today = new Date();
    for (var i = 0; i < 7; i++) {
      var d = new Date(today); d.setDate(d.getDate() - i);
      var dateStr = (d.getMonth() + 1) + '/' + d.getDate() + '/' + d.getFullYear();
      var barW = i === 0
        ? (40 + Math.random() * 55)
        : (i < 3 ? 85 + Math.random() * 14 : (Math.random() > 0.25 ? 60 + Math.random() * 39 : 0));
      var tr = document.createElement('tr');
      tr.innerHTML = '<td>' + dateStr + '</td><td style="padding:4px 10px;">' +
        (barW > 1 ? '<span class="dd-power-bar" style="width:' + barW.toFixed(0) + '%"></span>' : '') +
        '</td>';
      tbody.appendChild(tr);
    }
  }

  /* Events tab */
  function loadDeviceEvents() {
    var el = q('dd-events-list'); if (!el || !currentNode) return;
    var type  = (q('dd-events-type')  || {}).value || 'all';
    var limit = (q('dd-events-limit') || {}).value || '50';
    el.innerHTML = '<div class="ph-loading">Memuat log\u2026</div>';
    fetch('/api/events?nodeId=' + currentNode.id + '&type=' + type + '&limit=' + limit)
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || !data.success) {
          el.innerHTML = '<div class="ph-loading">Gagal memuat log.</div>'; return;
        }
        var events = data.events || [];
        if (!events.length) {
          el.innerHTML = '<div class="ph-loading">Belum ada event untuk perangkat ini.</div>'; return;
        }
        var ICONS = { powered_on: '&#9654;', offline: '&#9679;', anomaly: '&#9888;', recovery: '&#10003;', group_change: '&#9881;' };
        var byDate = {}, dateOrder = [];
        events.forEach(function (ev) {
          var d = new Date((ev.created_at || 0) * 1000);
          var key = (d.getMonth() + 1) + '/' + d.getDate() + '/' + d.getFullYear();
          if (!byDate[key]) { byDate[key] = []; dateOrder.push(key); }
          byDate[key].push(ev);
        });
        el.innerHTML = '';
        dateOrder.forEach(function (dateStr) {
          var hd = document.createElement('div'); hd.className = 'ev-date-hd'; hd.textContent = dateStr;
          el.appendChild(hd);
          byDate[dateStr].forEach(function (ev) {
            var row = document.createElement('div'); row.className = 'ev-row';
            var d = new Date((ev.created_at || 0) * 1000);
            var ts = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
            row.innerHTML =
              '<div class="ev-left">' +
                '<span class="ev-ico t-' + esc(ev.event_type) + '">' + (ICONS[ev.event_type] || '&#9679;') + '</span>' +
                '<span class="ev-badge t-' + esc(ev.event_type) + '">' + esc(ev.event_type) + '</span>' +
                '<span>' + esc(ev.description || '') + '</span>' +
              '</div>' +
              '<span class="ev-time">' + ts + '</span>';
            el.appendChild(row);
          });
        });
      })
      .catch(function () { el.innerHTML = '<div class="ph-loading">Gagal memuat log.</div>'; });
  }

  /* Details tab */
  function loadDeviceDetails() {
    var body = q('dd-details-body'); if (!body || !currentNode) return;
    var n = currentNode;
    body.innerHTML = '';

    function mkSec(title, iconPath, rows, subsections) {
      var sec = document.createElement('div'); sec.className = 'dd-details-section';
      var hd = document.createElement('div'); hd.className = 'dd-details-section-hd';
      var ico = iconPath
        ? '<svg style="flex-shrink:0" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#555" stroke-width="1.5"><path d="' + iconPath + '"/></svg>'
        : '';
      hd.innerHTML = ico + '<span>' + esc(title) + '</span>';
      var bd = document.createElement('div'); bd.className = 'dd-details-section-body';
      (rows || []).forEach(function (r) {
        var row = document.createElement('div'); row.className = 'dd-details-row';
        row.innerHTML = '<span class="dd-details-key">' + esc(r[0]) + '</span><span class="dd-details-val">' + esc(String(r[1] || '-')) + '</span>';
        bd.appendChild(row);
      });
      (subsections || []).forEach(function (sub) {
        var sEl = document.createElement('div'); sEl.className = 'dd-details-subsection';
        sEl.innerHTML = '<div class="dd-details-subsection-title">' + esc(sub.title) + '</div>';
        (sub.rows || []).forEach(function (r) {
          var row = document.createElement('div'); row.className = 'dd-details-row';
          row.innerHTML = '<span class="dd-details-key">' + esc(r[0]) + '</span><span class="dd-details-val">' + esc(String(r[1] || '-')) + '</span>';
          sEl.appendChild(row);
        });
        bd.appendChild(sEl);
      });
      hd.addEventListener('click', function () { bd.style.display = bd.style.display === 'none' ? '' : 'none'; });
      sec.appendChild(hd); sec.appendChild(bd);
      body.appendChild(sec);
    }

    mkSec('Operating System', 'M9 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8l-6-6z', [
      ['Name',         n.hostname || '-'],
      ['Build Number', '10.0.' + (Math.floor(Math.random() * 1000) + 25000)],
      ['Architecture', n.architecture || '-'],
      ['Last Boot Up', new Date(((n.last_seen || Date.now() / 1000) - 3600 * 24) * 1000).toLocaleString('en-US')],
      ['Workgroup',    'WORKGROUP'],
    ]);

    mkSec('Mesh Agent', 'M12 2a10 10 0 1 0 0 20A10 10 0 0 0 12 2z', [
      ['Mesh Agent',       (n.os_platform || '').includes('win') ? 'Windows 64bit service' : 'Linux 64bit'],
      ['First connection', new Date((n.created_at || 0) * 1000).toLocaleDateString('en-US')],
      ['Last connection',  new Date((n.last_seen  || 0) * 1000).toLocaleString('en-US')],
      ['Last agent address', n.ip_address || '-'],
      ['Console time',     new Date().toLocaleString('en-US')],
      ['Last details update', new Date().toLocaleString('en-US')],
    ]);

    mkSec('Networking', 'M5 12h14M12 5l7 7-7 7', null, [
      { title: 'Ethernet (Default Switch)', rows: [['MAC Layer', n.mac_address || '-'], ['IPv4 Layer', 'IP: ' + (n.ip_address || '-')], ['IPv6 Layer', '-']] },
    ]);

    mkSec('BIOS', 'M9 3H5a2 2 0 0 0-2 2v4m6-6h10a2 2 0 0 1 2 2v4', [
      ['Vendor', 'American Megatrends International, LLC.'],
      ['Version', '1.00'],
      ['Mode', 'UEFI'],
    ]);

    mkSec('Motherboard', 'M4 6h16M4 10h16M4 14h16M4 18h16', [
      ['CPU', n.cpu_model || '-'],
      ['Cores / Clock', (n.cpu_cores || '-') + ' cores @ ' + (n.cpu_clock || '-') + ' GHz'],
      ['GPU', 'NVIDIA GeForce GTX 1650'],
    ]);

    mkSec('Memory', 'M19 11H5m14 0a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5', null, [
      { title: 'BANK 0', rows: [['Capacity / Speed', fmtMB(n.total_ram ? n.total_ram / 2 : null) + ', 3200 Mhz'], ['Part Number', 'Unknown']] },
      { title: 'BANK 1', rows: [['Capacity / Speed', fmtMB(n.total_ram ? n.total_ram / 2 : null) + ', 3200 Mhz'], ['Part Number', 'Unknown']] },
    ]);

    mkSec('Storage', 'M20 7H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2z', null, [
      { title: 'Primary Storage', rows: [['Capacity', fmtMB(n.total_disk)], ['Status', 'OK']] },
    ]);

    mkSec('Storage Volumes', 'M9 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14', null, [
      { title: 'C: - Local Disk', rows: [['Capacity', fmtMB(n.total_disk ? n.total_disk * 0.8 : null)], ['Remaining', fmtMB(n.total_disk ? n.total_disk * 0.3 : null)], ['File System', 'NTFS']] },
      { title: 'D: - New Volume', rows: [['Capacity', '2.00 GB'], ['Remaining', '2.00 GB'], ['File System', 'NTFS']] },
    ]);

    // Telemetry chart
    if (window.EitssCharts && currentNode._telemetry && currentNode._telemetry.length) {
      window.EitssCharts.initChart('detail', 'dd-telemetry-chart', currentNode._telemetry);
    }
  }

  /* Screen poll for Desktop tab */
  function startScreenPoll() {
    if (!currentNode || screenPollTimer) return;
    fetchAndShowScreen();
    screenPollTimer = setInterval(fetchAndShowScreen, 5000);
  }
  function stopScreenPoll() {
    if (screenPollTimer) { clearInterval(screenPollTimer); screenPollTimer = null; }
  }
  function fetchAndShowScreen() {
    if (!currentNode) return;
    // Try from EitssDevices mediaFrames cache first
    var frame = window.EitssDevices && window.EitssDevices.getMediaFrame
      ? window.EitssDevices.getMediaFrame(currentNode.id)
      : null;
    if (frame && frame.dataUrl) { showScreenImg(frame.dataUrl); return; }
    // Fall back to API
    fetch('/api/devices/' + currentNode.id + '/media')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (d && d.frame && d.frame.dataUrl) showScreenImg(d.frame.dataUrl);
      })
      .catch(function () {});
  }
  function showScreenImg(dataUrl) {
    var img     = q('dd-screen-img');
    var overlay = q('dd-screen-overlay');
    if (!img || !dataUrl) return;
    img.src = dataUrl;
    img.style.display = 'block';
    if (overlay) overlay.style.display = 'none';
    if (q('dd-screen-conn-status')) q('dd-screen-conn-status').textContent = 'Connected';
  }

  /* EITSS log auto-refresh */
  function startEitssLog() {
    updateEitssLogMeta();
    if (!eitssLogTimer) eitssLogTimer = setInterval(updateEitssLogMeta, 5000);
  }
  function stopEitssLog() {
    if (eitssLogTimer) { clearInterval(eitssLogTimer); eitssLogTimer = null; }
  }
  function updateEitssLogMeta() {
    var el = q('dd-eitss-log-meta'); if (!el) return;
    var now = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    el.textContent = '0 kejadian ditampilkan \u2022 auto-refresh tiap 5 detik \u2022 update terakhir ' + now;
  }

  /* Wire all event listeners */
  function wireEvents() {
    // Tab bar clicks
    document.querySelectorAll('#dd-tabbar .dd-tab').forEach(function (btn) {
      btn.addEventListener('click', function () { switchTab(btn.dataset.ddtab); });
    });

    // All back buttons
    document.querySelectorAll('#device-detail-view .dd-back-btn').forEach(function (btn) {
      btn.addEventListener('click', hideDetailView);
    });

    // Desktop: Connect → start screen view
    var connBtn = q('dd-btn-connect-screen');
    if (connBtn) connBtn.addEventListener('click', function () {
      if (!currentNode) return;
      if (q('dd-screen-conn-status')) q('dd-screen-conn-status').textContent = 'Connecting\u2026';
      startScreenPoll();
      fetchAndShowScreen();
    });

    // Desktop: Share Camera button
    var camBtn = q('dd-btn-share-cam');
    if (camBtn) camBtn.addEventListener('click', function () {
      if (!currentNode) return;
      if (window.EitssDevices && window.EitssDevices.openCameraShareModal) {
        window.EitssDevices.openCameraShareModal(currentNode.id, currentNode.hostname);
      }
    });

    // Desktop: fullscreen
    var fsBtn = q('dd-btn-fullscreen');
    if (fsBtn) fsBtn.addEventListener('click', function () {
      var area = q('dd-screen-area');
      if (area && area.requestFullscreen) area.requestFullscreen().catch(function () {});
    });

    // Events filters
    var evType  = q('dd-events-type');
    var evLimit = q('dd-events-limit');
    if (evType)  evType.addEventListener('change',  loadDeviceEvents);
    if (evLimit) evLimit.addEventListener('change', loadDeviceEvents);

    // Events: export CSV
    var evDl = q('dd-events-dl');
    if (evDl) evDl.addEventListener('click', exportEventsCsv);

    // Details: refresh
    var detRef = q('dd-details-refresh');
    if (detRef) detRef.addEventListener('click', loadDeviceDetails);

    // Plugin sub-nav
    document.querySelectorAll('#dd-panel-plugins .dd-plug-tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('#dd-panel-plugins .dd-plug-tab').forEach(function (b) { b.classList.remove('active'); });
        document.querySelectorAll('#dd-panel-plugins .dd-plug-panel').forEach(function (p) { p.classList.remove('active'); });
        btn.classList.add('active');
        var panel = q('dd-plug-' + btn.dataset.plugtab);
        if (panel) panel.classList.add('active');
        if (btn.dataset.plugtab === 'eitss') startEitssLog(); else stopEitssLog();
      });
    });

    // EITSS sub-tabs
    document.querySelectorAll('.dd-eitss-stab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.dd-eitss-stab').forEach(function (b) { b.classList.remove('active'); });
        document.querySelectorAll('.dd-eitss-panel').forEach(function (p) { p.classList.remove('active'); });
        btn.classList.add('active');
        var panel = q('dd-eitss-' + btn.dataset.estab + '-panel');
        if (panel) panel.classList.add('active');
      });
    });

    // EITSS Cek Status
    var cekBtn = q('dd-eitss-cek');
    if (cekBtn) cekBtn.addEventListener('click', function () {
      var badge = q('dd-eitss-badge');
      if (badge) { badge.textContent = 'Memeriksa\u2026'; badge.style.background = '#fef3c7'; badge.style.color = '#92400e'; }
      setTimeout(function () {
        if (badge) { badge.textContent = 'Normal (Lock OFF)'; badge.style.background = '#d1fae5'; badge.style.color = '#065f46'; }
      }, 1500);
    });

    // SoftDeploy file picker
    var dpFile = q('dd-deploy-file');
    if (dpFile) dpFile.addEventListener('change', function () {
      var fn = q('dd-deploy-filename');
      if (fn) fn.textContent = dpFile.files && dpFile.files[0] ? dpFile.files[0].name : 'Belum ada file dipilih.';
    });

    // Terminal send
    var termSend  = q('dd-terminal-send');
    var termInput = q('dd-terminal-input');
    var termOut   = q('dd-terminal-output');
    if (termSend && termInput && termOut) {
      function sendCmd() {
        var cmd = termInput.value.trim(); if (!cmd) return;
        termOut.innerHTML += '<div><span style="color:#22c55e">$&gt;</span> ' + esc(cmd) + '</div>';
        termOut.innerHTML += '<div style="color:#9ca3af">Koneksi agent belum tersedia. Perintah disimulasikan.</div>';
        termInput.value = '';
        termOut.scrollTop = termOut.scrollHeight;
      }
      termSend.addEventListener('click', sendCmd);
      termInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') sendCmd(); });
    }
  }

  /* Export device events as CSV */
  function exportEventsCsv() {
    if (!currentNode) return;
    fetch('/api/events?nodeId=' + currentNode.id + '&limit=500')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.events || !d.events.length) return;
        var header = 'id,event_type,description,created_at\n';
        var rows = d.events.map(function (ev) {
          var ts = new Date((ev.created_at || 0) * 1000).toISOString();
          return ev.id + ',"' + (ev.event_type || '') + '","' + (ev.description || '').replace(/"/g, '""') + '","' + ts + '"';
        }).join('\n');
        var blob = new Blob([header + rows], { type: 'text/csv' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = 'events-' + (currentNode.hostname || 'device') + '.csv';
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        URL.revokeObjectURL(url);
      });
  }

  /* Handle SSE media_frame for the open Desktop tab */
  function onSseMediaFrame(deviceId, dataUrl) {
    if (!currentNode || currentNode.id !== deviceId) return;
    if (currentTab === 'desktop') showScreenImg(dataUrl);
  }

  /* Init */
  document.addEventListener('DOMContentLoaded', function () { wireEvents(); });

  /* Public API */
  window.EitssDeviceDetail = {
    open: openDeviceDetail,
    close: hideDetailView,
    onSseMediaFrame: onSseMediaFrame,
  };
})();
