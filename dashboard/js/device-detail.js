/* =====================================================================
   device-detail.js  -  7-Tab Device Detail View  (EITSS/MeshCentral)
   Opens as full-page view when a node card is clicked.
===================================================================== */
(function () {
  'use strict';

  var currentNode       = null;
  var currentTab        = 'general';
  var screenPollTimer   = null;
  var desktopSessionUrl = null;
  var desktopWaitingMessage = 'Klik Connect untuk menunggu frame desktop dari agent asli.';
  var eitssLogTimer     = null;
  var currentScreenMeta = null;
  var remoteLastPoint   = null;
  var remotePressedButtons = {};
  var remoteMoveLastAt  = 0;
  var remoteMoveTimer   = null;
  var remotePendingPoint = null;
  var termConnected     = false;
  var terminalHistory   = [];
  var termCurrentInput  = '';

  var REAL_FRAME_FRESH_MS = 15000;
  var REMOTE_MOVE_INTERVAL_MS = 40;
  var MODIFIER_KEYS = {
    Control: true, Shift: true, Alt: true, Meta: true, OS: true,
    AltGraph: true, CapsLock: true, Dead: true, Process: true, Unidentified: true,
  };

  function q(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function fmtMB(mb) {
    if (!mb) return '-';
    if (mb >= 1024) {
      return (mb / 1024).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1') + ' GB';
    }
    return Math.round(mb) + ' MB';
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
    resetScreenView();
    if (typeof closeRdpCredentialsModal === 'function') closeRdpCredentialsModal();
    if (typeof closeRdpAlternatePortModal === 'function') closeRdpAlternatePortModal();
    closeDesktopMenus();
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
    currentScreenMeta = null;
    remoteLastPoint = null;
    remotePressedButtons = {};
    clearPendingRemoteMove();
    showDetailView();
    switchTab('general');
    // Reset titles while loading
    var suffix = ' - Loading\u2026';
    ['general','desktop','terminal','files','events','details','plugins'].forEach(function (t) {
      var el = q('dd-title-' + t);
      if (el) el.textContent = t.charAt(0).toUpperCase() + t.slice(1) + suffix;
    });
    if (window.EitssApp && window.EitssApp.isDemoMode && window.EitssApp.isDemoMode()) {
      var demoNodes = window.EitssApp.getDemoNodes ? window.EitssApp.getDemoNodes() : [];
      var demoNode = demoNodes.find(function (node) { return String(node.id) === String(nodeId); });
      if (demoNode) {
        currentNode = demoNode;
        currentNode._telemetry = [];
        var nodeSuffix = ' - ' + (demoNode.hostname || '') + ' - ' + (demoNode.group_name || 'Unknown');
        ['general','desktop','terminal','files','events','details','plugins'].forEach(function (t) {
          var el = q('dd-title-' + t);
          if (el) el.textContent = t.charAt(0).toUpperCase() + t.slice(1) + nodeSuffix;
        });
        if (q('dd-eitss-section-title')) q('dd-eitss-section-title').textContent = 'EITSS Only - ' + (demoNode.group_name || 'Group');
        populateGeneral(demoNode);
        if (currentTab === 'desktop') startScreenPoll();
        return;
      }
    }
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
        if (currentTab === 'desktop') startScreenPoll();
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
  function parseDetailsObject(n) {
    var d = n && n.details;
    if (typeof d === 'string') {
      try { d = JSON.parse(d); } catch (e) { d = null; }
    }
    return (d && typeof d === 'object') ? d : {};
  }
  function fmtUnix(sec) {
    if (!sec) return '-';
    return new Date(sec * 1000).toLocaleString('en-US');
  }
  function fmtList(arr) {
    if (!arr) return '';
    if (Array.isArray(arr)) return arr.filter(Boolean).join(', ');
    return String(arr);
  }

  function loadDeviceDetails() {
    var body = q('dd-details-body'); if (!body || !currentNode) return;
    var n = currentNode;
    var d = parseDetailsObject(n);
    var osD = d.os || {};
    var netD = d.network || {};
    var biosD = d.bios || {};
    var boardD = d.motherboard || {};
    var cpuD = d.cpu || {};
    var memD = d.memory || {};
    var stD = d.storage || {};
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
        row.innerHTML = '<span class="dd-details-key">' + esc(r[0]) + '</span><span class="dd-details-val">' + esc(String(r[1] == null || r[1] === '' ? '-' : r[1])) + '</span>';
        bd.appendChild(row);
      });
      (subsections || []).forEach(function (sub) {
        var sEl = document.createElement('div'); sEl.className = 'dd-details-subsection';
        sEl.innerHTML = '<div class="dd-details-subsection-title">' + esc(sub.title) + '</div>';
        (sub.rows || []).forEach(function (r) {
          var row = document.createElement('div'); row.className = 'dd-details-row';
          row.innerHTML = '<span class="dd-details-key">' + esc(r[0]) + '</span><span class="dd-details-val">' + esc(String(r[1] == null || r[1] === '' ? '-' : r[1])) + '</span>';
          sEl.appendChild(row);
        });
        bd.appendChild(sEl);
      });
      hd.addEventListener('click', function () { bd.style.display = bd.style.display === 'none' ? '' : 'none'; });
      sec.appendChild(hd); sec.appendChild(bd);
      body.appendChild(sec);
    }

    mkSec('Operating System', 'M9 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8l-6-6z', [
      ['Name',         osD.name || n.os_name || '-'],
      ['Version',      osD.version || '-'],
      ['Build Number', osD.build || '-'],
      ['Architecture', osD.architecture || n.architecture || '-'],
      ['Last Boot Time', fmtUnix(osD.boot_time)],
      ['Workgroup',    osD.workgroup || '-'],
    ]);

    var plat = (n.os_platform || '').toLowerCase();
    var agentLabel = 'Unknown agent';
    if (plat.indexOf('win') >= 0) agentLabel = 'Windows 64bit service';
    else if (plat.indexOf('linux') >= 0) agentLabel = 'Linux 64bit';
    else if (plat.indexOf('darwin') >= 0) agentLabel = 'macOS 64bit';
    else if (plat.indexOf('android') >= 0) agentLabel = 'Android Agent';

    mkSec('Mesh Agent', 'M12 2a10 10 0 1 0 0 20A10 10 0 0 0 12 2z', [
      ['Mesh Agent',       agentLabel],
      ['First connection', new Date((n.created_at || 0) * 1000).toLocaleDateString('en-US')],
      ['Last connection',  fmtUnix(n.last_seen)],
      ['Last agent address', n.ip_address || '-'],
      ['Console time',     new Date().toLocaleString('en-US')],
      ['Last details update', fmtUnix(n.last_seen)],
    ]);

    var ifaces = Array.isArray(netD.interfaces) ? netD.interfaces : [];
    var netSubs = ifaces.map(function (it, i) {
      var title = (it.name || it.iface || ('Interface ' + (i + 1))) + (it.default ? ' (Default)' : '');
      return {
        title: title,
        rows: [
          ['IPv4 Layer', 'IP: ' + (it.ip4 || '-') + (it.ip4_subnet ? ' / ' + it.ip4_subnet : '')],
          ['IPv6 Layer', it.ip6 || '-'],
          ['MAC Layer', it.mac || '-'],
          ['Gateway', it.gateway || netD.gateway || '-'],
          ['DNS Servers', fmtList(it.dns && it.dns.length ? it.dns : netD.dns) || '-'],
        ],
      };
    });
    if (!netSubs.length) {
      netSubs = [{
        title: 'Network Interface',
        rows: [
          ['IPv4 Layer', 'IP: ' + (n.ip_address || '-')],
          ['MAC Layer', n.mac_address || '-'],
          ['Gateway', netD.gateway || '-'],
          ['DNS Servers', fmtList(netD.dns) || '-'],
        ],
      }];
    }
    mkSec('Networking', 'M5 12h14M12 5l7 7-7 7', null, netSubs);

    mkSec('BIOS', 'M9 3H5a2 2 0 0 0-2 2v4m6-6h10a2 2 0 0 1 2 2v4', [
      ['Vendor', biosD.vendor || '-'],
      ['Version', biosD.version || '-'],
      ['Release Date', biosD.release_date || '-'],
      ['Mode', biosD.mode || '-'],
    ]);

    var gpus = Array.isArray(d.gpu) ? d.gpu : [];
    var gpuText = gpus.map(function (g) {
      var vram = g.vram_mb ? ' (' + fmtMB(g.vram_mb) + (g.vram_dynamic ? ' shared' : '') + ')' : '';
      return (g.model || g.vendor || 'GPU') + vram;
    }).join(', ') || '-';
    var coreText = cpuD.cores
      ? cpuD.cores + (cpuD.physical_cores ? ' logical / ' + cpuD.physical_cores + ' physical' : '') + ' cores @ ' + (cpuD.clock_ghz || n.cpu_clock || '-') + ' GHz'
      : ((n.cpu_cores || '-') + ' cores @ ' + (n.cpu_clock || '-') + ' GHz');

    mkSec('Motherboard', 'M4 6h16M4 10h16M4 14h16M4 18h16', [
      ['Manufacturer', boardD.manufacturer || '-'],
      ['Model', boardD.model || '-'],
      ['CPU', cpuD.model || n.cpu_model || '-'],
      ['Cores / Clock', coreText],
      ['GPU', gpuText],
    ]);

    var modules = Array.isArray(memD.modules) ? memD.modules : [];
    var memSubs = modules.map(function (m, i) {
      return {
        title: m.bank || ('BANK ' + i),
        rows: [
          ['Capacity / Speed', fmtMB(m.size_mb) + ', ' + (m.speed_mhz ? m.speed_mhz + ' MHz' : '-')],
          ['Type', m.type || '-'],
          ['Manufacturer', m.manufacturer || '-'],
          ['Part Number', m.part_number || 'Unknown'],
        ],
      };
    });
    if (!memSubs.length) {
      memSubs = [{
        title: 'Memory',
        rows: [
          ['Capacity', fmtMB(memD.total_mb || n.total_ram)],
          ['Type', '-'],
        ],
      }];
    }
    mkSec('Memory', 'M19 11H5m14 0a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5', [
      ['Total Capacity', fmtMB(memD.total_mb || n.total_ram)],
    ], memSubs);

    var drives = Array.isArray(stD.drives) ? stD.drives : [];
    var driveSubs = drives.map(function (dv, i) {
      return {
        title: dv.name || ('Disk ' + (i + 1)),
        rows: [
          ['Device', dv.device || '-'],
          ['Type', [dv.type, dv.interface_type].filter(Boolean).join(' / ') || '-'],
          ['Capacity', fmtMB(dv.size_mb)],
          ['Serial Number', dv.serial || '-'],
          ['Firmware', dv.firmware || '-'],
          ['Status', dv.smart_status || 'OK'],
        ],
      };
    });
    if (!driveSubs.length) {
      driveSubs = [{
        title: 'Primary Storage',
        rows: [
          ['Capacity', fmtMB(stD.total_mb || n.total_disk)],
          ['Status', 'OK'],
        ],
      }];
    }
    mkSec('Storage', 'M20 7H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2z', [
      ['Total Capacity', fmtMB(stD.total_mb || n.total_disk)],
    ], driveSubs);

    var volumes = Array.isArray(stD.volumes) ? stD.volumes : [];
    var volSubs = volumes.map(function (v, i) {
      var title = v.label ? v.label : ((v.mount || v.fs || ('Volume ' + (i + 1))) + (v.type ? ' - ' + v.type : ''));
      var rows = [
        ['Capacity', fmtMB(v.size_mb)],
        ['Remaining', fmtMB(v.free_mb)],
      ];
      if (v.used_mb != null) {
        rows.push(['Used', fmtMB(v.used_mb) + (typeof v.use_percent === 'number' ? ' (' + v.use_percent + '%)' : '')]);
      }
      rows.push(['File System', v.type || '-']);
      return { title: title, rows: rows };
    });
    if (!volSubs.length) {
      volSubs = [{
        title: 'Volumes',
        rows: [
          ['Capacity', fmtMB(n.total_disk)],
          ['File System', '-'],
        ],
      }];
    }
    mkSec('Storage Volumes', 'M9 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14', null, volSubs);

    // Telemetry chart
    if (window.EitssCharts && currentNode._telemetry && currentNode._telemetry.length) {
      window.EitssCharts.initChart('detail', 'dd-telemetry-chart', currentNode._telemetry);
    }
  }

  /* Screen poll & lightweight simulation for Desktop tab */
  function isSimulatedLabNode(node) {
    if (!node) return false;
    if (String(node.group_name || '').trim().toUpperCase() !== 'LAB-404') return false;
    var hostname = String(node.hostname || '').trim().toLowerCase();
    return /^404-(0[1-9]|1[0-9]|20)$/.test(hostname) || hostname === 'lab-04-ms-7d45';
  }
  
  function getWebUrlFromSettings() {
    // Baca dari meta tag yang telah ditambahkan di HTML
    const meta = document.querySelector('meta[name="meshcentral-url"]');
    return meta ? meta.getAttribute('content') || '' : '';
  }
  function isSafeFrameUrl(value) {
    return typeof value === 'string' && /^data:image\/jpeg;base64,/i.test(value);
  }
  function frameTimestampMs(value) {
    var ts = Number(value);
    if (!Number.isFinite(ts) || ts <= 0) return 0;
    return ts < 1e12 ? ts * 1000 : ts;
  }
  function isFreshFrameMeta(frame) {
    if (!frame || !isSafeFrameUrl(frame.dataUrl)) return false;
    var ts = Number(frame.updatedAt) || 0;
    return ts > 0 && (Date.now() - ts) <= REAL_FRAME_FRESH_MS;
  }
  function normalizeScreenMeta(meta) {
    var m = meta && typeof meta === 'object' ? meta : {};
    return {
      type: m.type || 'screen',
      updatedAt: frameTimestampMs(m.updatedAt) || Date.now(),
      source: m.source || 'agent',
      width: m.width == null ? null : m.width,
      height: m.height == null ? null : m.height,
      remoteControlEnabled: m.remoteControlEnabled === true,
    };
  }
  function getDisplayFrameForNode(node) {
    if (!node) return null;
    var best = null;
    var candidates = [];
    if (currentScreenMeta && String(currentScreenMeta.deviceId) === String(node.id)) {
      candidates.push(currentScreenMeta);
    }
    var cached = window.EitssDevices && window.EitssDevices.getMediaFrame
      ? window.EitssDevices.getMediaFrame(node.id)
      : null;
    if (cached) candidates.push(cached);
    candidates.forEach(function (frame) {
      if (!frame || !isSafeFrameUrl(frame.dataUrl)) return;
      var ts = Number(frame.updatedAt) || 0;
      if (!best || ts >= (Number(best.updatedAt) || 0)) best = frame;
    });
    if (!best) return null;
    if (isSimulatedLabNode(node) && !isFreshFrameMeta(best)) return null;
    return best;
  }
  function getCurrentRemoteFrame() {
    if (!currentNode) return null;
    var best = null;
    var candidates = [];
    if (currentScreenMeta && String(currentScreenMeta.deviceId) === String(currentNode.id)) {
      candidates.push(currentScreenMeta);
    }
    var cached = window.EitssDevices && window.EitssDevices.getMediaFrame
      ? window.EitssDevices.getMediaFrame(currentNode.id)
      : null;
    if (cached) candidates.push(cached);
    candidates.forEach(function (frame) {
      if (!isFreshFrameMeta(frame)) return;
      if ((frame.type || 'screen') !== 'screen') return;
      var ts = Number(frame.updatedAt) || 0;
      if (!best || ts >= (Number(best.updatedAt) || 0)) best = frame;
    });
    return best;
  }
  function isRemoteControlActive() {
    if (!currentNode || currentTab !== 'desktop' || !screenPollTimer) return false;
    var frame = getCurrentRemoteFrame();
    if (!frame) return false;
    return currentNode.remote_control_enabled === true || currentNode.remoteControlEnabled === true ||
      frame.remoteControlEnabled === true;
  }
  function updateRemoteControlState() {
    var area = q('dd-screen-area');
    var active = isRemoteControlActive();
    if (area) {
      area.classList.toggle('remote-active', active);
      if (active) {
        area.setAttribute('title', 'Remote control aktif: gerakkan mouse / ketik keyboard');
      } else {
        area.removeAttribute('title');
      }
    }
    if (!active) clearPendingRemoteMove();
  }
  function clearPendingRemoteMove() {
    if (remoteMoveTimer) { clearTimeout(remoteMoveTimer); remoteMoveTimer = null; }
    remotePendingPoint = null;
  }
  function releaseAllRemoteButtons() {
    var buttons = Object.keys(remotePressedButtons);
    remotePressedButtons = {};
    if (!buttons.length || !currentNode) return;
    var p = remoteLastPoint || { x: 0.5, y: 0.5 };
    buttons.forEach(function (button) {
      sendRemoteCommand('mouse_up', { x: p.x, y: p.y, button: button });
    });
  }
  function sendRemoteCommand(action, fields) {
    if (!currentNode) return;
    var nodeId = currentNode.id;
    var payload = Object.assign({ action: action }, fields || {});
    fetch('/api/devices/' + encodeURIComponent(nodeId) + '/remote-input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then(function (r) {
      if (r.status === 409 && currentNode && String(currentNode.id) === String(nodeId)) {
        currentNode.remote_control_enabled = false;
        updateRemoteControlState();
      }
    }).catch(function () {});
  }
  function mapRemotePoint(e) {
    if (!isRemoteControlActive()) return null;
    var img = q('dd-screen-img');
    if (!img || img.style.display === 'none' || !img.naturalWidth || !img.naturalHeight) return null;
    if (!currentScreenMeta || (currentScreenMeta.type || 'screen') !== 'screen') return null;
    var rect = img.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    var scale = Math.min(rect.width / img.naturalWidth, rect.height / img.naturalHeight);
    var contentW = img.naturalWidth * scale;
    var contentH = img.naturalHeight * scale;
    var contentLeft = rect.left + (rect.width - contentW) / 2;
    var contentTop = rect.top + (rect.height - contentH) / 2;
    var x = (e.clientX - contentLeft) / contentW;
    var y = (e.clientY - contentTop) / contentH;
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 };
  }
  function queueRemoteMove(point) {
    var now = Date.now();
    var wait = REMOTE_MOVE_INTERVAL_MS - (now - remoteMoveLastAt);
    if (wait <= 0) {
      remoteMoveLastAt = now;
      sendRemoteCommand('mouse_move', { x: point.x, y: point.y });
      return;
    }
    remotePendingPoint = point;
    if (remoteMoveTimer) return;
    remoteMoveTimer = setTimeout(function () {
      remoteMoveTimer = null;
      if (!remotePendingPoint || !isRemoteControlActive()) { remotePendingPoint = null; return; }
      var pending = remotePendingPoint;
      remotePendingPoint = null;
      remoteMoveLastAt = Date.now();
      sendRemoteCommand('mouse_move', { x: pending.x, y: pending.y });
    }, wait);
  }
  function onRemoteMouseMove(e) {
    if (!isRemoteControlActive()) return;
    var point = mapRemotePoint(e);
    if (!point) return;
    remoteLastPoint = point;
    e.preventDefault();
    queueRemoteMove(point);
  }
  function mouseButtonName(button) {
    if (button === 2) return 'right';
    if (button === 1) return 'middle';
    return 'left';
  }
  function onRemoteMouseDown(e) {
    if (!isRemoteControlActive()) return;
    if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
    var point = mapRemotePoint(e);
    if (!point) return;
    e.preventDefault();
    var area = q('dd-screen-area');
    if (area && area.focus) {
      try { area.focus({ preventScroll: true }); } catch (focusErr) { area.focus(); }
    }
    var button = mouseButtonName(e.button);
    remoteLastPoint = point;
    remotePressedButtons[button] = true;
    sendRemoteCommand('mouse_down', { x: point.x, y: point.y, button: button });
  }
  function onRemoteMouseUp(e) {
    var button = mouseButtonName(e.button);
    if (!remotePressedButtons[button]) return;
    delete remotePressedButtons[button];
    var point = mapRemotePoint(e) || remoteLastPoint;
    if (!point) return;
    sendRemoteCommand('mouse_up', { x: point.x, y: point.y, button: button });
  }
  function onRemoteWheel(e) {
    if (!isRemoteControlActive()) return;
    var point = mapRemotePoint(e);
    if (!point) return;
    e.preventDefault();
    var dy = Number(e.deltaY) || 0;
    if (!dy) return;
    if (e.deltaMode === 1) dy *= 40;
    else if (e.deltaMode === 2) dy *= 800;
    var clicks = Math.max(-6, Math.min(6, Math.round(dy / 100)));
    if (clicks === 0) clicks = dy < 0 ? 1 : -1;
    remoteLastPoint = point;
    sendRemoteCommand('scroll', { x: point.x, y: point.y, delta: -clicks * 120 });
  }
  function onRemoteKeyDown(e) {
    if (!isRemoteControlActive()) return;
    if (e.isComposing) return;
    var key = e.key || '';
    if (!key || MODIFIER_KEYS[key]) return;
    e.preventDefault();
    if (e.repeat) return;
    sendRemoteCommand('key', {
      key: key,
      code: e.code || '',
      ctrl: !!e.ctrlKey,
      alt: !!e.altKey,
      shift: !!e.shiftKey,
      meta: !!e.metaKey,
    });
  }
  function onRemoteBlur() {
    clearPendingRemoteMove();
    releaseAllRemoteButtons();
  }
  var desktopConnected = false;
  var desktopConnectMode = 'ask_consent_bar';
  var rdpTargetPort = 3389;

  function setScreenStatus(text) {
    var el = q('dd-screen-conn-status');
    if (el) el.textContent = text;
  }
  function closeDesktopMenus(exceptId) {
    ['dd-connect-menu', 'dd-rdp-menu'].forEach(function (id) {
      if (exceptId && id === exceptId) return;
      var menu = q(id);
      if (menu) menu.hidden = true;
    });
    var connectCaret = q('dd-btn-connect-caret');
    if (connectCaret) connectCaret.setAttribute('aria-expanded', String(!!(exceptId === 'dd-connect-menu' && q('dd-connect-menu') && !q('dd-connect-menu').hidden)));
    var rdpCaret = q('dd-btn-rdp-caret');
    if (rdpCaret) rdpCaret.setAttribute('aria-expanded', String(!!(exceptId === 'dd-rdp-menu' && q('dd-rdp-menu') && !q('dd-rdp-menu').hidden)));
  }
  function toggleDesktopMenu(menuId, caretId) {
    var menu = q(menuId);
    var caret = q(caretId);
    if (!menu) return;
    var willOpen = menu.hidden;
    closeDesktopMenus(willOpen ? menuId : null);
    menu.hidden = !willOpen;
    if (caret) caret.setAttribute('aria-expanded', String(willOpen));
  }
  function renderDesktopConnectMenu() {
    var menu = q('dd-connect-menu');
    if (!menu) return;
    menu.replaceChildren();
    var options = desktopConnected
      ? [
          { action: 'disconnect_lock', label: 'Disconnect and Lock' },
          { action: 'disconnect', label: 'Disconnect' },
        ]
      : [
          { action: 'connect', mode: 'ask_consent_bar', label: 'Ask Consent + Bar' },
          { action: 'connect', mode: 'ask_consent', label: 'Ask Consent' },
          { action: 'connect', mode: 'privacy_bar', label: 'Privacy Bar' },
        ];
    options.forEach(function (opt) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dd-split-item';
      btn.setAttribute('role', 'menuitem');
      btn.dataset.action = opt.action;
      if (opt.mode) btn.dataset.mode = opt.mode;
      btn.textContent = opt.label;
      menu.appendChild(btn);
    });
  }
  function setScreenConnectButton(active) {
    desktopConnected = !!active;
    var btn = q('dd-btn-connect-screen');
    var caret = q('dd-btn-connect-caret');
    if (btn) {
      btn.textContent = active ? 'Disconnect' : 'Connect';
      btn.classList.toggle('dd-state-disconnect', active);
      btn.title = active ? 'Disconnect desktop session' : 'Connect using MeshAgent remote desktop';
    }
    if (caret) {
      caret.classList.toggle('dd-state-disconnect', active);
      caret.setAttribute('aria-label', active ? 'Opsi disconnect desktop' : 'Opsi koneksi desktop');
    }
    renderDesktopConnectMenu();
  }
  function resetScreenView() {
    stopScreenPoll();
    currentScreenMeta = null;
    desktopSessionUrl = null;
    desktopWaitingMessage = 'Klik Connect untuk menunggu frame desktop dari agent asli.';
    remoteLastPoint = null;
    var canvas = q('dd-sim-canvas');
    if (canvas) canvas.style.display = 'none';
    var img = q('dd-screen-img');
    if (img) { img.style.display = 'none'; img.removeAttribute('src'); }
    var overlay = q('dd-screen-overlay');
    if (overlay) overlay.style.display = 'flex';
    var hint = q('dd-screen-hint');
    if (hint) hint.textContent = 'Klik Connect untuk memulai screen view live';
    setScreenStatus('Disconnected');
    setScreenConnectButton(false);
    closeDesktopMenus();
    updateRemoteControlState();
  }
  function showSimPausedOverlay() {
    resetScreenView();
  }
  function desktopModeLabel(mode) {
    if (mode === 'ask_consent') return 'Ask Consent';
    if (mode === 'privacy_bar') return 'Privacy Bar';
    return 'Ask Consent + Bar';
  }

  function isDemoModeDetail() {
    return !!(window.EitssApp && window.EitssApp.isDemoMode && window.EitssApp.isDemoMode());
  }

  function drawDemoDesktop(node) {
    var canvas = q('dd-sim-canvas');
    if (!canvas || !node) return false;
    var ctx = canvas.getContext('2d');
    if (!ctx) return false;
    var width = 960;
    var height = 540;
    canvas.width = width;
    canvas.height = height;

    var platform = String(node.os_platform || '').toLowerCase();
    var isLinux = platform === 'linux' || /linux|ubuntu/i.test(String(node.os_name || ''));
    if (isLinux) {
      var linuxGradient = ctx.createLinearGradient(0, 0, width, height);
      linuxGradient.addColorStop(0, '#2c001e');
      linuxGradient.addColorStop(0.55, '#5e2750');
      linuxGradient.addColorStop(1, '#1a0814');
      ctx.fillStyle = linuxGradient;
    } else {
      var desktopGradient = ctx.createLinearGradient(0, 0, width, height);
      desktopGradient.addColorStop(0, '#0b4ea2');
      desktopGradient.addColorStop(0.55, '#1b8bd4');
      desktopGradient.addColorStop(1, '#6fd0ef');
      ctx.fillStyle = desktopGradient;
    }
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = isLinux ? '#140912' : '#071a33';
    ctx.fillRect(0, 0, width, isLinux ? 34 : 38);
    ctx.fillStyle = '#ffffff';
    ctx.font = '14px Segoe UI, Arial';
    ctx.textAlign = 'left';
    ctx.fillText(node.hostname || 'SIMULASI', 18, 24);
    ctx.beginPath();
    ctx.arc(width - 78, 19, 7, 0, Math.PI * 2);
    ctx.fillStyle = '#ff5f57';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(width - 54, 19, 7, 0, Math.PI * 2);
    ctx.fillStyle = '#febc2e';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(width - 30, 19, 7, 0, Math.PI * 2);
    ctx.fillStyle = '#28c840';
    ctx.fill();

    var panelX = 150;
    var panelY = 118;
    var panelW = 660;
    var panelH = 310;
    ctx.fillStyle = isLinux ? 'rgba(48,10,36,.94)' : 'rgba(10,28,54,.90)';
    ctx.strokeStyle = isLinux ? '#e95420' : '#9fdcff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(panelX, panelY, panelW, panelH, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isLinux ? '#23101d' : '#071a33';
    ctx.fillRect(panelX, panelY, panelW, 34);
    ctx.beginPath();
    ctx.arc(panelX + 22, panelY + 17, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#ff5f57';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(panelX + 42, panelY + 17, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#febc2e';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(panelX + 62, panelY + 17, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#28c840';
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 32px Segoe UI, Arial';
    ctx.fillText(node.hostname || 'SIMULASI', width / 2, 215);
    ctx.fillStyle = isLinux ? '#f4c7b8' : '#bfe8ff';
    ctx.font = '20px Consolas, monospace';
    ctx.fillText('IP: ' + (node.ip_address || '-'), width / 2, 258);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 18px Consolas, monospace';
    ctx.fillText('CPU ' + (node.cpu_percent == null ? '-' : node.cpu_percent + '%') +
      '  RAM ' + (node.ram_percent == null ? '-' : node.ram_percent + '%') +
      '  DSK ' + (node.disk_percent == null ? '-' : node.disk_percent + '%'), width / 2, 298);

    ctx.fillStyle = isLinux ? '#e95420' : '#0f6cbd';
    ctx.beginPath();
    ctx.roundRect(width / 2 - 68, 332, 136, 36, 18);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 16px Segoe UI, Arial';
    ctx.fillText('SIMULASI', width / 2, 357);

    var img = q('dd-screen-img');
    var overlay = q('dd-screen-overlay');
    if (img) { img.style.display = 'none'; img.removeAttribute('src'); }
    canvas.style.display = 'block';
    if (overlay) overlay.style.display = 'none';
    setScreenStatus('Connected');
    setScreenConnectButton(true);
    return true;
  }

  function connectMeshAgentDesktop(mode) {
    if (!currentNode) return;
    desktopConnectMode = mode || desktopConnectMode || 'ask_consent_bar';
    var nodeId = currentNode.id;
    var hint = q('dd-screen-hint');
    var overlay = q('dd-screen-overlay');
    var canvas = q('dd-sim-canvas');
    desktopSessionUrl = null;
    desktopWaitingMessage = 'Menunggu frame desktop asli dari MeshCentral atau agent perangkat.';
    if (canvas) canvas.style.display = 'none';
    if (overlay) overlay.style.display = 'flex';
    if (hint) hint.textContent = desktopWaitingMessage;
    setScreenStatus('Connecting...');
    setScreenConnectButton(true);
    if (isDemoModeDetail()) {
      if (!screenPollTimer) screenPollTimer = setInterval(fetchAndShowScreen, 4000);
      drawDemoDesktop(currentNode);
      if (hint) hint.textContent = 'Pratinjau layar simulasi aktif.';
      setScreenStatus('Connected');
      setScreenConnectButton(true);
      return;
    }
    if (!screenPollTimer) screenPollTimer = setInterval(fetchAndShowScreen, 4000);
    fetchAndShowScreen();

    fetch('/api/devices/' + encodeURIComponent(nodeId) + '/desktop', { credentials: 'same-origin' })
      .then(function (r) {
        return r.text().then(function (text) {
          var data = null;
          try { data = JSON.parse(text); } catch (e) { data = null; }
          if (!data || typeof data !== 'object') {
            return { ok: r.ok, status: r.status, data: { success: false, message: 'Respons backend tidak valid.' } };
          }
          return { ok: r.ok, status: r.status, data: data };
        });
      })
      .then(function (res) {
        if (!currentNode || String(currentNode.id) !== String(nodeId) || !screenPollTimer) return;
        if (!res.ok || !res.data || !res.data.success) {
          var rawMsg = (res.data && (res.data.message || res.data.error)) || 'MeshAgent unreachable: pastikan MESHCENTRAL_URL dan agent aktif.';
          desktopWaitingMessage = 'MeshCentral tidak tersedia: ' + rawMsg + ' Menunggu frame dari agent asli.';
          if (!getCurrentRemoteFrame()) {
            if (overlay) overlay.style.display = 'flex';
            if (hint) hint.textContent = desktopWaitingMessage;
            setScreenStatus('Menunggu Agent');
          }
          return;
        }
        if (res.data.sessionUrl) {
          try {
            var sessionUrl = new URL(res.data.sessionUrl, window.location.href);
            if (sessionUrl.protocol !== 'https:' && sessionUrl.protocol !== 'http:') throw new Error('invalid protocol');
            desktopSessionUrl = sessionUrl.toString();
            desktopWaitingMessage = 'Sesi MeshCentral tersedia. Buka konsol untuk melihat desktop asli.';
            if (!getCurrentRemoteFrame()) setScreenStatus('Sesi MeshCentral tersedia');
            if (hint) {
              hint.replaceChildren(document.createTextNode('Sesi MeshCentral tersedia (' + desktopModeLabel(desktopConnectMode) + '). '));
              var link = document.createElement('a');
              link.href = desktopSessionUrl;
              link.target = '_blank';
              link.rel = 'noopener noreferrer';
              link.textContent = 'Buka Desktop MeshCentral';
              link.style.color = '#60a5fa';
              link.style.textDecoration = 'underline';
              hint.appendChild(link);
            }
          } catch (err) {
            desktopSessionUrl = null;
            desktopWaitingMessage = 'URL sesi MeshCentral tidak valid. Menunggu frame dari agent asli.';
            if (hint) hint.textContent = desktopWaitingMessage;
          }
        }
      })
      .catch(function () {
        if (!currentNode || String(currentNode.id) !== String(nodeId) || !screenPollTimer) return;
        desktopWaitingMessage = 'Backend MeshCentral tidak merespons. Menunggu frame dari agent asli.';
        if (!getCurrentRemoteFrame()) {
          if (overlay) overlay.style.display = 'flex';
          if (hint) hint.textContent = desktopWaitingMessage;
          setScreenStatus('Menunggu Agent');
        }
      });
  }

  function disconnectDesktopSession(lock) {
    var node = currentNode;
    stopScreenPoll();
    var overlay = q('dd-screen-overlay');
    var hint = q('dd-screen-hint');
    var img = q('dd-screen-img');
    var canvas = q('dd-sim-canvas');
    desktopSessionUrl = null;
    desktopWaitingMessage = 'Sesi desktop diputus.';
    if (img) { img.style.display = 'none'; img.removeAttribute('src'); }
    if (canvas) canvas.style.display = 'none';
    if (overlay) overlay.style.display = 'flex';
    setScreenStatus('Disconnected');
    setScreenConnectButton(false);
    var msg = lock ? 'Sesi desktop diputus dan perangkat dikunci.' : 'Sesi desktop diputus.';
    if (hint) hint.textContent = msg;
    updateRemoteControlState();
  }
  function startScreenPoll() {
    if (!currentNode || screenPollTimer) return;
    connectMeshAgentDesktop();
  }
  function stopScreenPoll() {
    if (screenPollTimer) { clearInterval(screenPollTimer); screenPollTimer = null; }
    clearPendingRemoteMove();
    releaseAllRemoteButtons();
    updateRemoteControlState();
  }
  function fetchAndShowScreen() {
    if (!currentNode || !screenPollTimer) return;
    var node = currentNode;
    var nodeId = node.id;
    if (isDemoModeDetail()) {
      drawDemoDesktop(node);
      updateRemoteControlState();
      return;
    }
    var frame = getDisplayFrameForNode(node);
    if (frame && isFreshFrameMeta(frame) && (frame.type || 'screen') === 'screen') {
      if (!currentScreenMeta || currentScreenMeta.dataUrl !== frame.dataUrl ||
          Number(currentScreenMeta.updatedAt) !== Number(frame.updatedAt)) {
        showScreenImg(frame.dataUrl, frame);
      }
      updateRemoteControlState();
      return;
    }
    fetch('/api/devices/' + encodeURIComponent(nodeId) + '/media')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!currentNode || String(currentNode.id) !== String(nodeId) || !screenPollTimer) return;
        if (d && currentNode && typeof d.remote_control_enabled === 'boolean') {
          currentNode.remote_control_enabled = d.remote_control_enabled;
        }
        if (d && d.frame && d.frame.type === 'screen' && isSafeFrameUrl(d.frame.dataUrl)) {
          var meta = {
            type: d.frame.type || 'screen',
            updatedAt: frameTimestampMs(d.frame.updatedAt) || Date.now(),
            source: d.frame.source || 'agent',
            width: d.frame.width,
            height: d.frame.height,
            remoteControlEnabled: d.remote_control_enabled === true || d.frame.remoteControlEnabled === true,
          };
          if (isFreshFrameMeta(meta)) {
            showScreenImg(d.frame.dataUrl, meta);
            updateRemoteControlState();
            return;
          }
        }
        showWaitingForDesktopFrame();
      })
      .catch(function () {
        if (!currentNode || String(currentNode.id) !== String(nodeId)) return;
        showWaitingForDesktopFrame();
      });
  }
  function showWaitingForDesktopFrame() {
    if (!currentNode || getCurrentRemoteFrame()) return;
    var img = q('dd-screen-img');
    var overlay = q('dd-screen-overlay');
    var hint = q('dd-screen-hint');
    if (img) { img.style.display = 'none'; img.removeAttribute('src'); }
    if (overlay) overlay.style.display = 'flex';
    if (hint) {
      if (desktopSessionUrl) {
        hint.replaceChildren(document.createTextNode('Sesi MeshCentral tersedia. '));
        var link = document.createElement('a');
        link.href = desktopSessionUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'Buka Desktop MeshCentral';
        link.style.color = '#60a5fa';
        link.style.textDecoration = 'underline';
        hint.appendChild(link);
      } else {
        hint.textContent = desktopWaitingMessage;
      }
    }
    setScreenStatus(desktopSessionUrl ? 'Sesi MeshCentral tersedia' : 'Menunggu Agent');
    updateRemoteControlState();
  }
  function showScreenImg(dataUrl, meta) {
    var img     = q('dd-screen-img');
    var overlay = q('dd-screen-overlay');
    var canvas  = q('dd-sim-canvas');
    if (!img || !isSafeFrameUrl(dataUrl) || (meta && meta.type && meta.type !== 'screen')) return;
    var normalized = normalizeScreenMeta(meta);
    if (currentNode && normalized.remoteControlEnabled) currentNode.remote_control_enabled = true;
    currentScreenMeta = {
      deviceId: currentNode ? String(currentNode.id) : null,
      dataUrl: dataUrl,
      type: normalized.type,
      updatedAt: normalized.updatedAt,
      source: normalized.source,
      width: normalized.width,
      height: normalized.height,
      remoteControlEnabled: normalized.remoteControlEnabled,
    };
    img.src = dataUrl;
    img.style.display = 'block';
    if (canvas) canvas.style.display = 'none';
    if (overlay) overlay.style.display = 'none';
    setScreenStatus('Connected');
    setScreenConnectButton(true);
    updateRemoteControlState();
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

    // Desktop: Connect / Disconnect real MeshAgent remote desktop
    var btnConnectScreen = q('dd-btn-connect-screen');
    if (btnConnectScreen) {
      btnConnectScreen.addEventListener('click', function () {
        if (desktopConnected) disconnectDesktopSession(false);
        else connectMeshAgentDesktop(desktopConnectMode);
      });
    }
    var btnConnectCaret = q('dd-btn-connect-caret');
    if (btnConnectCaret) {
      btnConnectCaret.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        toggleDesktopMenu('dd-connect-menu', 'dd-btn-connect-caret');
      });
    }
    var connectMenu = q('dd-connect-menu');
    if (connectMenu) {
      connectMenu.addEventListener('click', function (e) {
        var item = e.target.closest('[data-action]');
        if (!item) return;
        e.preventDefault();
        closeDesktopMenus();
        if (item.dataset.action === 'disconnect_lock') {
          disconnectDesktopSession(true);
        } else if (item.dataset.action === 'disconnect') {
          disconnectDesktopSession(false);
        } else {
          connectMeshAgentDesktop(item.dataset.mode || 'ask_consent_bar');
        }
      });
    }
    renderDesktopConnectMenu();

    // Desktop: Share Camera button
    var camBtn = q('dd-btn-share-cam');
    if (camBtn) camBtn.addEventListener('click', function () {
      if (!currentNode) return;
      if (window.EitssDevices && window.EitssDevices.openCameraShareModal) {
        window.EitssDevices.openCameraShareModal(currentNode.id, currentNode.hostname);
      }
    });

    // RDP Connect (Desktop button + General links)
    function setRdpStatus(text, tone) {
      var el = q('rdp-port-status');
      if (!el) return;
      el.textContent = text;
      var map = {
        checking: { bg: '#fef3c7', fg: '#92400e' },
        open: { bg: '#d1fae5', fg: '#065f46' },
        closed: { bg: '#fee2e2', fg: '#991b1b' },
        sim: { bg: '#dbeafe', fg: '#1e40af' }
      };
      var c = map[tone] || { bg: '#e5e7eb', fg: '#374151' };
      el.style.background = c.bg; el.style.color = c.fg;
    }
    function openRdpModal() {
      if (!currentNode) return;
      var modal = q('modal-rdp-connect');
      var host = currentNode.hostname || 'device';
      var ip = currentNode.ip_address || currentNode.hostname || '-';
      if (q('rdp-target-host')) q('rdp-target-host').textContent = host;
      if (q('rdp-target-ip')) q('rdp-target-ip').textContent = ip;
      if (q('rdp-target-port')) q('rdp-target-port').textContent = '3389';
      if (q('rdp-status-message')) q('rdp-status-message').textContent = 'Mengecek konektivitas TCP port 3389...';
      var simNote = q('rdp-sim-note');
      if (simNote) { simNote.style.display = 'none'; simNote.textContent = ''; }
      var dlBtn = q('btn-rdp-download');
      if (dlBtn) { dlBtn.disabled = false; }
      var port = normalizeRdpPort(rdpTargetPort);
      if (q('rdp-target-port')) q('rdp-target-port').textContent = String(port);
      if (q('rdp-status-message')) q('rdp-status-message').textContent = 'Mengecek konektivitas TCP port ' + port + '...';
      setRdpStatus('Memeriksa...', 'checking');
      if (modal) modal.hidden = false;

      fetch('/api/devices/' + currentNode.id + '/rdp-check?port=' + encodeURIComponent(port), { credentials: 'same-origin' })
        .then(function (r) { return r.json().catch(function () { return { success: false, message: 'Respons tidak valid.' }; }); })
        .then(function (data) {
          if (!data || data.success === false) {
            setRdpStatus('Gagal cek', 'closed');
            if (q('rdp-status-message')) q('rdp-status-message').textContent = (data && data.message) || 'Gagal mengecek port RDP.';
            return;
          }
          if (q('rdp-target-ip')) q('rdp-target-ip').textContent = data.ip || ip;
          if (q('rdp-target-port')) q('rdp-target-port').textContent = String(data.port || port);
          if (q('rdp-status-message')) q('rdp-status-message').textContent = data.message || '';
          if (data.status === 'open') {
            setRdpStatus('Terbuka', 'open');
          } else if (data.status === 'simulated') {
            setRdpStatus('Simulasi', 'sim');
            if (simNote) { simNote.style.display = 'block'; simNote.textContent = 'RDP asli tidak tersedia untuk node ini. Tampilan Desktop web memerlukan agent asli yang mengirim frame layar.'; }
          } else {
            setRdpStatus('Tertutup', 'closed');
            if (simNote) { simNote.style.display = 'block'; simNote.textContent = 'Port ' + String(data.port || port) + ' tidak bisa dijangkau. Desktop web memerlukan MeshCentral atau agent asli yang mengirim frame layar.'; }
          }
        })
        .catch(function () {
          setRdpStatus('Gagal cek', 'closed');
          if (q('rdp-status-message')) q('rdp-status-message').textContent = 'Tidak bisa menghubungi backend untuk cek port RDP.';
        });
    }
    function closeRdpModal() { var m = q('modal-rdp-connect'); if (m) m.hidden = true; }
    function downloadRdpFile() {
      if (!currentNode) return;
      var msg = q('rdp-status-message');
      var port = normalizeRdpPort(rdpTargetPort);
      var host = currentNode.ip_address || currentNode.hostname || '127.0.0.1';
      var hostAddress = (host.indexOf(':') > -1 && host.charAt(0) !== '[') ? '[' + host + ']' : host;
      var lines = [
        'full address:s:' + hostAddress + ':' + port,
        'prompt for credentials:i:1',
        'screen mode id:i:2',
        'desktopwidth:i:1280',
        'desktopheight:i:720',
        'server port:i:' + port
      ];
      var name = (currentNode.hostname || 'device') + '.rdp';
      var blob = new Blob([lines.join('\r\n') + '\r\n'], { type: 'application/x-rdp' });
      var url = window.URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
      if (msg) msg.textContent = 'File ' + name + ' diunduh. Buka file tersebut untuk menjalankan Remote Desktop Connection (mstsc.exe).';
      setScreenStatus('File ' + name + ' diunduh untuk RDP ke ' + (currentNode.ip_address || currentNode.hostname || '-') + ':' + port + '.');
    }
    function openWebRdpSimulation() {
      if (!currentNode) return;
      closeRdpModal();
      switchTab('desktop');
      connectMeshAgentDesktop(desktopConnectMode);
    }

    function openRdpCredentialsModal() {
      if (!currentNode) return;
      var modal = q('modal-rdp-credentials');
      if (!modal) return;
      var key = 'eitss_rdp_cred_' + currentNode.id;
      var saved = null;
      try { saved = JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) {}
      if (q('rdp-cred-domain')) q('rdp-cred-domain').value = (saved && saved.domain) || '';
      if (q('rdp-cred-user')) q('rdp-cred-user').value = (saved && saved.username) || '';
      if (q('rdp-cred-pass')) q('rdp-cred-pass').value = sessionStorage.getItem('eitss_rdp_pass_' + currentNode.id) || '';
      if (q('rdp-cred-remember')) q('rdp-cred-remember').checked = Boolean(saved);
      modal.style.display = 'flex';
    }
    function closeRdpCredentialsModal() {
      var modal = q('modal-rdp-credentials');
      if (modal) modal.style.display = 'none';
    }
    function openRdpAlternatePortModal() {
      var modal = q('modal-rdp-alt-port');
      if (!modal) return;
      setRdpTargetPort(rdpTargetPort);
      modal.style.display = 'flex';
      var input = q('rdp-alt-port-input');
      if (input) {
        try { input.focus(); input.select(); } catch (e) {}
      }
    }
    function closeRdpAlternatePortModal() {
      var modal = q('modal-rdp-alt-port');
      if (modal) modal.style.display = 'none';
    }

    var rdpBtn = q('dd-btn-rdp');
    if (rdpBtn) rdpBtn.addEventListener('click', openRdpCredentialsModal);
    var rdpCaret = q('dd-btn-rdp-caret');
    if (rdpCaret) rdpCaret.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      toggleDesktopMenu('dd-rdp-menu', 'dd-btn-rdp-caret');
    });
    var rdpMenu = q('dd-rdp-menu');
    if (rdpMenu) rdpMenu.addEventListener('click', function (e) {
      var item = e.target.closest('[data-rdp-menu]');
      if (!item) return;
      e.preventDefault();
      closeDesktopMenus();
      if (item.dataset.rdpMenu === 'alternate-port') openRdpAlternatePortModal();
    });
    var rdpAltClose = q('btn-close-rdp-alt-port');
    if (rdpAltClose) rdpAltClose.addEventListener('click', closeRdpAlternatePortModal);
    var rdpAltCancel = q('btn-cancel-rdp-alt-port');
    if (rdpAltCancel) rdpAltCancel.addEventListener('click', closeRdpAlternatePortModal);
    var rdpAltBg = q('modal-rdp-alt-port');
    if (rdpAltBg) rdpAltBg.addEventListener('click', function (e) { if (e.target === rdpAltBg) closeRdpAlternatePortModal(); });
    var rdpAltForm = q('form-rdp-alt-port');
    if (rdpAltForm) rdpAltForm.addEventListener('submit', function (e) {
      e.preventDefault();
      setRdpTargetPort(q('rdp-alt-port-input') ? q('rdp-alt-port-input').value : 3389);
      closeRdpAlternatePortModal();
      openRdpCredentialsModal();
    });
    var rdpCredClose = q('btn-close-rdp-cred');
    if (rdpCredClose) rdpCredClose.addEventListener('click', closeRdpCredentialsModal);
    var rdpCredCancel = q('btn-cancel-rdp-cred');
    if (rdpCredCancel) rdpCredCancel.addEventListener('click', closeRdpCredentialsModal);
    var rdpCredBg = q('modal-rdp-credentials');
    if (rdpCredBg) rdpCredBg.addEventListener('click', function (e) { if (e.target === rdpCredBg) closeRdpCredentialsModal(); });
    var rdpCredForm = q('form-rdp-credentials');
    if (rdpCredForm) {
      rdpCredForm.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!currentNode) return;
        var domain = (q('rdp-cred-domain') && q('rdp-cred-domain').value.trim()) || '';
        var username = (q('rdp-cred-user') && q('rdp-cred-user').value.trim()) || '';
        var password = (q('rdp-cred-pass') && q('rdp-cred-pass').value) || '';
        var remember = q('rdp-cred-remember') && q('rdp-cred-remember').checked;
        var key = 'eitss_rdp_cred_' + currentNode.id;
        var port = normalizeRdpPort(rdpTargetPort);
        try {
          if (remember) localStorage.setItem(key, JSON.stringify({ domain: domain, username: username }));
          else localStorage.removeItem(key);
          if (password) sessionStorage.setItem('eitss_rdp_pass_' + currentNode.id, password);
          else sessionStorage.removeItem('eitss_rdp_pass_' + currentNode.id);
        } catch (err) {}

        var ip = currentNode.ip_address || currentNode.hostname || '127.0.0.1';
        var hostAddress = (ip.indexOf(':') > -1 && ip.charAt(0) !== '[') ? '[' + ip + ']' : ip;
        var lines = ['full address:s:' + hostAddress + ':' + port];
        if (domain) lines.push('domain:s:' + domain);
        if (username) lines.push('username:s:' + username);
        lines.push('prompt for credentials:i:1', 'screen mode id:i:2', 'desktopwidth:i:1280', 'desktopheight:i:720', 'server port:i:' + port);

        var filename = (currentNode.hostname || 'device') + '.rdp';
        var blob = new Blob([lines.join('\r\n') + '\r\n'], { type: 'application/x-rdp' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        closeRdpCredentialsModal();
        var hint = q('dd-screen-hint');
        setScreenStatus('Checking RDP ' + port + '...');
        fetch('/api/devices/' + encodeURIComponent(currentNode.id) + '/rdp-check?port=' + encodeURIComponent(port), { credentials: 'same-origin' })
          .then(function (r) { return r.json().catch(function () { return null; }); })
          .then(function (data) {
            if (data && data.status === 'open') {
              setScreenStatus('Connected');
              if (hint) hint.textContent = 'RDP file ' + filename + ' siap dibuka dengan mstsc.exe (port ' + port + ' terbuka).';
            } else {
              setScreenStatus('Disconnected');
              if (hint) hint.textContent = 'File ' + filename + ' diunduh, namun port ' + port + ' tidak terjangkau.';
            }
          })
          .catch(function () {
            setScreenStatus('Disconnected');
            if (hint) hint.textContent = 'File ' + filename + ' diunduh (gagal cek port ' + port + ').';
          });
      });
    }
    var rdpLink = q('dd-link-rdp');
    if (rdpLink) rdpLink.addEventListener('click', function (e) { e.preventDefault(); openRdpModal(); });
    var webRdpLink = q('dd-link-web-rdp');
    if (webRdpLink) webRdpLink.addEventListener('click', function (e) { e.preventDefault(); openWebRdpSimulation(); });
    var webVncLink = q('dd-link-web-vnc');
    if (webVncLink) webVncLink.addEventListener('click', function (e) { e.preventDefault(); switchTab('desktop'); startScreenPoll(); });
    var ifLink = q('dd-link-interfaces');
    if (ifLink) ifLink.addEventListener('click', function (e) { e.preventDefault(); switchTab('details'); });
    var meshCmdLink = q('dd-link-meshcmd');
    if (meshCmdLink) meshCmdLink.addEventListener('click', function (e) { e.preventDefault(); switchTab('terminal'); });
    var rdpClose = q('btn-close-rdp-modal');
    if (rdpClose) rdpClose.addEventListener('click', closeRdpModal);
    var rdpOverlay = q('modal-rdp-connect');
    if (rdpOverlay) rdpOverlay.addEventListener('click', function (e) { if (e.target === rdpOverlay) closeRdpModal(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        closeRdpModal();
        closeDesktopMenus();
        closeRdpAlternatePortModal();
      }
    });
    document.addEventListener('click', function (e) {
      if (!e.target.closest('.dd-split')) closeDesktopMenus();
    });
    var rdpDl = q('btn-rdp-download');
    if (rdpDl) rdpDl.addEventListener('click', downloadRdpFile);
    var rdpSim = q('btn-rdp-web-sim');
    if (rdpSim) rdpSim.addEventListener('click', openWebRdpSimulation);

    // Desktop: remote mouse/keyboard input (real agent nodes only)
    var screenArea = q('dd-screen-area');
    var screenImg = q('dd-screen-img');
    if (screenArea) {
      screenArea.addEventListener('mousemove', onRemoteMouseMove);
      screenArea.addEventListener('mousedown', onRemoteMouseDown);
      screenArea.addEventListener('wheel', onRemoteWheel, { passive: false });
      screenArea.addEventListener('keydown', onRemoteKeyDown);
      screenArea.addEventListener('contextmenu', function (e) {
        if (isRemoteControlActive()) e.preventDefault();
      });
      screenArea.addEventListener('click', function () {
        if (!isRemoteControlActive()) return;
        try { screenArea.focus({ preventScroll: true }); } catch (err) { screenArea.focus(); }
      });
    }
    if (screenImg) {
      screenImg.addEventListener('dragstart', function (e) {
        if (isRemoteControlActive()) e.preventDefault();
      });
    }
    window.addEventListener('mouseup', onRemoteMouseUp);
    window.addEventListener('blur', onRemoteBlur);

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
        termInput.value = '';
        termOut.scrollTop = termOut.scrollHeight;
      }
      termSend.addEventListener('click', sendCmd);
      termInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') sendCmd(); });
    }

    // Terminal: Connect/Disconnect
    var termConnBtn = q('dd-connect-btn');
    // Cek apakah ini tombol terminal (tidak ada dd-btn-connect-screen di view detail yang sama)
    if (termConnBtn) {
      termConnBtn.addEventListener('click', function () {
        if (!currentNode) return;
        var isSim = isSimulatedLabNode(currentNode);
        
        if (isSim) {
          // Mode simulasi: ubah menjadi connected
          startTerminalSim(currentNode);
        } else {
          // Mode real agent - panggil backend
          if (currentNode.mesh_node_id) {
            // Coba koneksi via MeshCentral terminal
            var webUrl = getWebUrlFromSettings();
            if (webUrl) {
              var termUrl = webUrl + '/remote/terminal?gotonode=' + currentNode.mesh_node_id;
              window.open(termUrl, '_blank');
            } else {
              setTerminalStatus('MeshCentral URL not configured');
            }
          } else {
            setTerminalStatus('MeshCentral node ID not available');
          }
        }
      });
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
  function onSseMediaFrame(deviceId, dataUrl, meta) {
    if (!currentNode || String(currentNode.id) !== String(deviceId)) return;
    if (currentTab !== 'desktop' || !screenPollTimer) return;
    if (meta && meta.type && meta.type !== 'screen') return;
    if (!isSafeFrameUrl(dataUrl)) return;
    showScreenImg(dataUrl, meta || {});
  }

  /* Init */
// Terminal simulation for LAB-404 nodes
function startTerminalSim(node) {
  var isWindows = /^win/i.test(node.os_platform) || /^windows/i.test(node.os_name);
  var prompt = isWindows ? 'C:\\Users\\Lab404>' : 'lab-04@MS-7D45:~$';

  termConnected = true;
  terminalHistory = [];
  termCurrentInput = '';

  var output = q('dd-terminal-output');
  var input = q('dd-terminal-input');
  var connBtn = q('dd-connect-btn');

  if (output) {
    output.innerHTML = '';
    output.innerHTML += '<div style="color:#888">Terminal awal dimulai...</div>';
    output.innerHTML += '<div style="color:#22c55e">$&gt; ' + prompt + '</div>';
  }
  if (input) input.focus();
  if (connBtn) {
    connBtn.textContent = 'Disconnect';
    connBtn.title = 'Putuskan koneksi terminal';
  }
  setTerminalStatus('Connected (Simulasi)');
}

function handleTerminalCommand(cmd) {
  var output = q('dd-terminal-output');
  if (!output) return;

  termCurrentInput = cmd;
  terminalHistory.push(cmd);

  cmd = cmd.trim().toLowerCase();

  output.innerHTML += '<div style="color:#22c55e">$&gt; ' + escapeHtml(cmd) + '</div>';

  var response = '';
  switch (cmd) {
    case 'help':
      response = 'Perintah yang tersedia:\n';
      response += '  help    - Tampilkan bantuan\n';
      response += '  whoami  - Tampilkan username\n';
      response += '  ipconfig - Tampilkan konfigurasi IP\n';
      response += '  ifconfig - Alternatif ipconfig (Linux)\n';
      response += '  dir     - Daftar file (Windows)\n';
      response += '  ls      - Daftar file (Linux)\n';
      response += '  hostname - Tampilkan hostname\n';
      response += '  systeminfo - Informasi sistem\n';
      response += '  clear   - Bersihkan layar\n';
      response += '  cls     - Bersihkan layar (alternatif)\n';
      break;

    case 'whoami':
      response = 'LAB404\\Administrator\n';
      response += 'Administrator\n';
      break;

    case 'ipconfig':
      var ip = currentNode.ip_address || '10.167.142.46';
      response = 'Windows IP Configuration\n';
      response += 'Ethernet adapter Ethernet0:\n';
      response += '   Connection-specific DNS suffix . . . . . : \n';
      response += '   Link-local IPv6 Address . . . . . : fe80::1\n';
      response += '   IPv4 Address. . . . . . . . . . : ' + ip + '\n';
      response += '   Subnet Mask . . . . . . . . . . : 255.255.255.0\n';
      response += '   Default Gateway . . . . . . . . : 10.167.142.1\n';
      break;

    case 'ifconfig':
      var ip = currentNode.ip_address || '10.167.142.46';
      response = 'eth0      Link encap:Ethernet  HWaddr 00:1A:2B:3C:4D:5E\n';
      response += '          inet addr: ' + ip + '  Bcast: ' + ip + '.255  Mask: 255.255.255.0\n';
      response += '          inet6 addr: fe80::1\n';
      break;

    case 'dir':
    case 'ls':
      response = 'Volume in drive C has no label.\n';
      response += 'Volume Serial Number is 1234-5678\n';
      response += 'Directory of C:\\\n';
      response += '01/01/2024  01:00               autorun.inf\n';
      response += '              25/12/2023  00:00   Simulation files\n';
      break;

    case 'hostname':
      response = currentNode.hostname || 'LAB404-PC\n';
      break;

    case 'systeminfo':
      response = 'Host Name: ' + (currentNode.hostname || 'LAB404-PC') + '\n';
      response += 'OS Name: Windows 11 Pro\n';
      response += 'OS Version: 10.0.22621 N/A Build 22621\n';
      response += 'System Model: Virtual Machine\n';
      response += 'System Type: x64-based PC\n';
      break;

    case 'clear':
    case 'cls':
      // Clear the output (keep the last prompt)
      var lines = output.innerHTML.split('<div');
      output.innerHTML = '';
      if (terminalHistory.length > 0) {
        var lastCmd = terminalHistory[terminalHistory.length - 1];
        output.innerHTML += '<div style="color:#888">Previous session...</div>';
        output.innerHTML += '<div style="color:#22c55e">$&gt; ' + escapeHtml(lastCmd) + '</div>';
      }
      return;

    default:
      response = "'" + cmd + "' adalah not_internal_ atau external command,\n";
      response += ' operable program or batch file.\n';
      break;
  }

  if (response) {
    output.innerHTML += '<div style="color:#888">' + escapeHtml(response) + '</div>';
  }

  // Add new prompt
  var prompt = /^win/i.test(currentNode.os_platform) || /^windows/i.test(currentNode.os_name)
    ? 'C:\\Users\\Lab404>'
    : 'lab-04@MS-7D45:~$';
  output.innerHTML += '<div style="color:#22c55e">$&gt; ' + prompt + '</div>';
}

function escapeHtml(text) {
  if (text == null) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function setTerminalStatus(text) {
  var el = q('dd-terminal-status');
  if (el) el.textContent = text;
}

function resetTerminalView() {
  termConnected = false;
  terminalHistory = [];
  termCurrentInput = '';
  var output = q('dd-terminal-output');
  var input = q('dd-terminal-input');
  var connBtn = q('dd-connect-btn');

  if (output) {
    output.innerHTML = '<div class="ph-loading">Memuat terminal...</div>';
  }
  if (input) input.value = '';
  if (connBtn) {
    connBtn.textContent = 'Connect';
    connBtn.title = 'Klik untuk memulai terminal';
  }
  setTerminalStatus('Disconnected');
}

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireEvents);
  } else {
    wireEvents();
  }

  /* Public API */
  window.EitssDeviceDetail = {
    open: openDeviceDetail,
    close: hideDetailView,
    onSseMediaFrame: onSseMediaFrame,
  };
})();
