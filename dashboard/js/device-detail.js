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
    closeRdpCredentialsModal();
    closeRdpAlternatePortModal();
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
  
  function getMeshCentralDesktopUrl(node) {
    if (!node || !node.mesh_node_id) return null;
    const webUrl = getWebUrlFromSettings(); // helper function yang akan kita tambahkan
    if (!webUrl) return null;
    const url = new URL(webUrl);
    url.searchParams.set('gotonode', node.mesh_node_id);
    url.searchParams.set('viewmode', '10'); // mode desktop
    return url.toString();
  }
  
  function isMeshCentralConnected() {
    // Cek dari status yang terakhir diterima dari SSE
    const status = window.EitssDevices 
      ? window.EitssDevices.getMeshCentralStatus() 
      : null;
    return status && status.mesh_connected === true;
  }
  
  function showMeshCentralStream(meshUrl) {
    var img = q('dd-screen-img');
    var overlay = q('dd-screen-overlay');
    var canvas = q('dd-sim-canvas');
    if (!img || !meshUrl) return;
    
    // Tampilkan URL MeshCentral sebagai placeholder sementara
    // atau bisa langsung set src ke URL tersebut untuk embed
    var normalized = {
      type: 'screen',
      updatedAt: Date.now(),
      source: 'meshcentral',
      width: 1024,
      height: 576,
      remoteControlEnabled: false
    };
    currentScreenMeta = {
      deviceId: currentNode ? String(currentNode.id) : null,
      dataUrl: meshUrl,
      type: normalized.type,
      updatedAt: normalized.updatedAt,
      source: normalized.source,
      width: normalized.width,
      height: normalized.height,
      remoteControlEnabled: normalized.remoteControlEnabled,
    };
    img.src = meshUrl;
    img.style.display = 'block';
    if (canvas) canvas.style.display = 'none';
    if (overlay) overlay.style.display = 'none';
    setScreenStatus('Connected (MeshCentral)');
    updateRemoteControlState();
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

  function connectMeshAgentDesktop(mode) {
    if (!currentNode) return;
    desktopConnectMode = mode || desktopConnectMode || 'ask_consent_bar';
    var nodeId = currentNode.id;
    var hint = q('dd-screen-hint');
    var overlay = q('dd-screen-overlay');
    var canvas = q('dd-sim-canvas');
    if (isSimulatedLabNode(currentNode)) {
      if (canvas) canvas.style.display = 'none';
      if (overlay) overlay.style.display = 'flex';
      if (hint) hint.textContent = 'Mode simulasi: ' + desktopModeLabel(desktopConnectMode) + '. Menunggu izin pengguna...';
      setScreenStatus('Connecting...');
      setScreenConnectButton(false);
      setTimeout(function () {
        if (!currentNode || String(currentNode.id) !== String(nodeId)) return;
        setScreenStatus('Connected');
        setScreenConnectButton(true);
        if (!screenPollTimer) {
          screenPollTimer = setInterval(fetchAndShowScreen, 4000);
          fetchAndShowScreen();
        } else {
          refreshSimNodeAndDraw(currentNode);
        }
        updateRemoteControlState();
      }, 500);
      return;
    }
    if (canvas) canvas.style.display = 'none';
    if (overlay) overlay.style.display = 'flex';
    if (hint) hint.textContent = 'Menghubungkan ke MeshAgent remote desktop (' + desktopModeLabel(desktopConnectMode) + ')...';
    setScreenStatus('Connecting...');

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
        if (!currentNode || String(currentNode.id) !== String(nodeId)) return;
        if (!res.ok || !res.data || !res.data.success) {
          stopScreenPoll();
          var rawMsg = (res.data && (res.data.message || res.data.error)) || 'MeshAgent unreachable: pastikan MESHCENTRAL_URL dan agent aktif.';
          var errMsg = rawMsg;
          if (res.status && res.status >= 400) errMsg = 'HTTP ' + res.status + ': ' + rawMsg;
          if (overlay) overlay.style.display = 'flex';
          if (hint) hint.textContent = errMsg;
          setScreenStatus('Disconnected');
          setScreenConnectButton(false);
          return;
        }
        setScreenStatus('Connected');
        setScreenConnectButton(true);
        if (hint) {
          if (res.data.sessionUrl) {
            hint.innerHTML = 'MeshAgent Connected (' + esc(desktopModeLabel(desktopConnectMode)) + '). <a href="' + esc(res.data.sessionUrl) + '" target="_blank" rel="noopener noreferrer" style="color:#60a5fa;text-decoration:underline">Buka Desktop MeshCentral</a>';
          } else {
            hint.textContent = 'Connected to MeshAgent remote desktop (' + desktopModeLabel(desktopConnectMode) + ').';
          }
        }
        if (!screenPollTimer) {
          screenPollTimer = setInterval(fetchAndShowScreen, 4000);
          fetchAndShowScreen();
        }
        updateRemoteControlState();
      })
      .catch(function () {
        if (!currentNode || String(currentNode.id) !== String(nodeId)) return;
        stopScreenPoll();
        if (overlay) overlay.style.display = 'flex';
        if (hint) hint.textContent = 'MeshAgent unreachable: gagal menghubungi backend.';
        setScreenStatus('Disconnected');
        setScreenConnectButton(false);
      });
  }

  function disconnectDesktopSession(lock) {
    var node = currentNode;
    stopScreenPoll();
    var overlay = q('dd-screen-overlay');
    var hint = q('dd-screen-hint');
    var img = q('dd-screen-img');
    var canvas = q('dd-sim-canvas');
    if (img) { img.style.display = 'none'; img.removeAttribute('src'); }
    if (canvas) canvas.style.display = 'none';
    if (overlay) overlay.style.display = 'flex';
    setScreenStatus('Disconnected');
    setScreenConnectButton(false);
    var msg = lock ? 'Sesi desktop diputus dan perangkat dikunci.' : 'Sesi desktop diputus.';
    if (lock && node && isSimulatedLabNode(node)) msg = 'Sesi desktop diputus dan perangkat dikunci (simulasi).';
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
    var isSim = isSimulatedLabNode(node);
    var frame = getDisplayFrameForNode(node);
    var frameFresh = !!(frame && isFreshFrameMeta(frame));
    if (frame && (frameFresh || !isSim)) {
      if (!currentScreenMeta || currentScreenMeta.dataUrl !== frame.dataUrl ||
          Number(currentScreenMeta.updatedAt) !== Number(frame.updatedAt)) {
        showScreenImg(frame.dataUrl, frame);
      }
      if (frameFresh) {
        updateRemoteControlState();
        return;
      }
      /* Non-simulation frames stay visible while stale, but keep polling for newer. */
    }
    fetch('/api/devices/' + encodeURIComponent(nodeId) + '/media')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!currentNode || String(currentNode.id) !== String(nodeId) || !screenPollTimer) return;
        if (d && currentNode && typeof d.remote_control_enabled === 'boolean') {
          currentNode.remote_control_enabled = d.remote_control_enabled;
        }
        if (d && d.frame && isSafeFrameUrl(d.frame.dataUrl)) {
          var meta = {
            type: d.frame.type || 'screen',
            updatedAt: frameTimestampMs(d.frame.updatedAt) || Date.now(),
            source: d.frame.source || 'agent',
            width: d.frame.width,
            height: d.frame.height,
            remoteControlEnabled: d.remote_control_enabled === true || d.frame.remoteControlEnabled === true,
          };
          if (!isSim || isFreshFrameMeta(meta)) {
            showScreenImg(d.frame.dataUrl, meta);
            updateRemoteControlState();
            return;
          }
        }
        if (isSimulatedLabNode(currentNode)) {
          refreshSimNodeAndDraw(currentNode);
        } else {
          updateRemoteControlState();
        }
      })
      .catch(function () {
        if (!currentNode || String(currentNode.id) !== String(nodeId)) return;
        if (isSimulatedLabNode(currentNode)) {
          refreshSimNodeAndDraw(currentNode);
        } else {
          updateRemoteControlState();
        }
      });
  }
  function refreshSimNodeAndDraw(node) {
    var nodeId = node.id;
    fetch('/api/devices/' + encodeURIComponent(nodeId))
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!currentNode || String(currentNode.id) !== String(nodeId)) return;
        if (data && data.success && data.node) {
          data.node._telemetry = (data.telemetry && data.telemetry.length)
            ? data.telemetry
            : (currentNode._telemetry || []);
          currentNode = data.node;
        }
        var frame = getDisplayFrameForNode(currentNode);
        if (frame && isSafeFrameUrl(frame.dataUrl)) { showScreenImg(frame.dataUrl, frame); return; }
        if (isSimulatedLabNode(currentNode)) {
          showSimDesktop(currentNode);
        } else {
          updateRemoteControlState();
        }
      })
      .catch(function () {
        if (!currentNode || String(currentNode.id) !== String(nodeId)) return;
        var frame = getDisplayFrameForNode(currentNode);
        if (frame && isSafeFrameUrl(frame.dataUrl)) { showScreenImg(frame.dataUrl, frame); return; }
        if (isSimulatedLabNode(currentNode)) {
          showSimDesktop(currentNode);
        } else {
          updateRemoteControlState();
        }
      });
  }
  function showScreenImg(dataUrl, meta) {
    var img     = q('dd-screen-img');
    var overlay = q('dd-screen-overlay');
    var canvas  = q('dd-sim-canvas');
    if (!img || !dataUrl) return;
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
    updateRemoteControlState();
  }
  function showSimDesktop(node) {
    var canvas  = q('dd-sim-canvas');
    var img     = q('dd-screen-img');
    var overlay = q('dd-screen-overlay');
    if (!canvas || !node) return;
    currentScreenMeta = null;
    if (img) { img.style.display = 'none'; img.removeAttribute('src'); }
    if (overlay) overlay.style.display = 'none';
    canvas.style.display = 'block';
    setScreenStatus('Connected (Simulasi)');
    setScreenConnectButton(true);
    drawSimDesktopCanvas(canvas, node);
    updateRemoteControlState();
  }

  /* Lightweight Canvas desktop simulation */
  function simNum(value) {
    if (value === null || value === undefined || value === '' || isNaN(Number(value))) return null;
    return Number(value);
  }
  function simPct(value) {
    var n = simNum(value);
    return n == null ? '-' : Math.round(Math.max(0, Math.min(100, n))) + '%';
  }
  function fmtSimUptime(seconds) {
    var n = simNum(seconds);
    if (n == null) return '-';
    n = Math.max(0, Math.floor(n));
    var days = Math.floor(n / 86400);
    var hours = Math.floor((n % 86400) / 3600);
    var mins = Math.floor((n % 3600) / 60);
    if (days > 0) return days + 'd ' + hours + 'h ' + mins + 'm';
    if (hours > 0) return hours + 'h ' + mins + 'm';
    return mins + 'm';
  }
  function latestSimTelemetry(node) {
    var arr = node && Array.isArray(node._telemetry) ? node._telemetry : [];
    var t = arr.length ? arr[arr.length - 1] : null;
    return {
      cpu_percent: t && t.cpu_percent != null ? t.cpu_percent : (node ? node.cpu_percent : null),
      ram_percent: t && t.ram_percent != null ? t.ram_percent : (node ? node.ram_percent : null),
      disk_percent: t && t.disk_percent != null ? t.disk_percent : (node ? node.disk_percent : null),
      uptime: t && t.uptime != null ? t.uptime : (node ? node.uptime : null),
    };
  }
  function roundRectPath(ctx, x, y, w, h, r) {
    var rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
  function fillRoundRect(ctx, x, y, w, h, r, fill, stroke, lineWidth) {
    roundRectPath(ctx, x, y, w, h, r);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth || 1; ctx.stroke(); }
  }
  function drawLiveBadge(ctx, W, s, accent) {
    var text = 'LIVE SIMULASI';
    var fs = Math.max(11, Math.round(12 * s));
    ctx.font = '700 ' + fs + 'px "Segoe UI",Arial,sans-serif';
    var tw = ctx.measureText(text).width;
    var dotR = Math.max(3, 4 * s);
    var padX = 11 * s;
    var gap = 6 * s;
    var w = tw + padX * 2 + dotR * 2 + gap;
    var h = Math.max(22, 26 * s);
    var x = W - w - 14 * s;
    var y = 14 * s;
    fillRoundRect(ctx, x, y, w, h, h / 2, 'rgba(6,14,26,0.84)', accent, 1.5 * s);
    ctx.beginPath();
    ctx.arc(x + padX + dotR, y + h / 2, dotR, 0, Math.PI * 2);
    ctx.fillStyle = '#22c55e';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '700 ' + fs + 'px "Segoe UI",Arial,sans-serif';
    ctx.fillText(text, x + padX + dotR * 2 + gap, y + h / 2 + 0.5);
  }
  function drawTelemetryCard(ctx, x, y, w, h, label, value, color, s) {
    fillRoundRect(ctx, x, y, w, h, 7 * s, 'rgba(255,255,255,0.08)', 'rgba(255,255,255,0.18)', 1);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = '600 ' + Math.max(10, Math.round(11 * s)) + 'px "Segoe UI",Arial,sans-serif';
    ctx.fillStyle = 'rgba(235,245,255,0.74)';
    ctx.fillText(label, x + 10 * s, y + 8 * s);
    ctx.font = '700 ' + Math.max(16, Math.round(20 * s)) + 'px Consolas,monospace';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(simPct(value), x + 10 * s, y + 22 * s);
    var barX = x + 10 * s;
    var barW = Math.max(10, w - 20 * s);
    var barH = Math.max(4, 5 * s);
    var barY = y + h - 13 * s;
    fillRoundRect(ctx, barX, barY, barW, barH, barH / 2, 'rgba(255,255,255,0.16)');
    var v = simNum(value);
    if (v != null) {
      var pct = Math.max(0, Math.min(100, v));
      if (pct > 0) fillRoundRect(ctx, barX, barY, Math.max(barH, barW * pct / 100), barH, barH / 2, color);
    }
  }
  function drawWindowsSimDesktop(ctx, W, H, s, node, tele) {
    var grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#0a4ea3');
    grad.addColorStop(0.55, '#1b8bd4');
    grad.addColorStop(1, '#6fd0ef');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    var glow = ctx.createRadialGradient(W * 0.72, H * 0.18, 0, W * 0.72, H * 0.18, Math.max(W, H) * 0.55);
    glow.addColorStop(0, 'rgba(255,255,255,0.22)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(5,47,94,0.34)';
    ctx.beginPath();
    ctx.moveTo(0, H * 0.68);
    ctx.bezierCurveTo(W * 0.2, H * 0.5, W * 0.32, H * 0.85, W * 0.5, H * 0.68);
    ctx.bezierCurveTo(W * 0.68, H * 0.52, W * 0.8, H * 0.82, W, H * 0.62);
    ctx.lineTo(W, H);
    ctx.lineTo(0, H);
    ctx.closePath();
    ctx.fill();

    var iconX = 22 * s, iconY = 24 * s;
    fillRoundRect(ctx, iconX, iconY, 18 * s, 14 * s, 2 * s, 'rgba(255,255,255,0.82)');
    fillRoundRect(ctx, iconX - 2 * s, iconY + 14 * s, 22 * s, 4 * s, 1 * s, 'rgba(230,246,255,0.86)');
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = Math.round(9 * s) + 'px "Segoe UI",Arial,sans-serif';
    ctx.fillText('This PC', iconX + 9 * s, iconY + 22 * s);
    fillRoundRect(ctx, iconX, iconY + 44 * s, 17 * s, 13 * s, 2 * s, 'rgba(220,239,255,0.76)');
    ctx.fillStyle = 'rgba(255,255,255,0.76)';
    ctx.fillText('Recycle Bin', iconX + 9 * s, iconY + 63 * s);

    var barH = Math.max(32, 44 * s);
    var taskY = H - barH + barH / 2;
    fillRoundRect(ctx, 0, H - barH, W, barH, 0, 'rgba(6,20,40,0.88)');
    fillRoundRect(ctx, 18 * s, taskY - 11 * s, Math.min(190 * s, W * 0.24), 22 * s, 11 * s, 'rgba(255,255,255,0.12)');
    ctx.fillStyle = 'rgba(235,245,255,0.78)';
    ctx.font = Math.round(10 * s) + 'px "Segoe UI",Arial,sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('Cari', 36 * s, taskY);
    for (var i = 0; i < 3; i++) {
      fillRoundRect(ctx, W / 2 - 42 * s + i * 26 * s, taskY - 9 * s, 17 * s, 17 * s, 4 * s,
        i === 0 ? 'rgba(56,189,248,0.58)' : 'rgba(255,255,255,0.18)');
    }
    var now = new Date();
    ctx.textAlign = 'right';
    ctx.fillStyle = '#e6f4ff';
    ctx.font = '600 ' + Math.round(11 * s) + 'px "Segoe UI",Arial,sans-serif';
    ctx.fillText(now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }), W - 16 * s, taskY - 5 * s);
    ctx.font = Math.round(9 * s) + 'px "Segoe UI",Arial,sans-serif';
    ctx.fillStyle = 'rgba(230,244,255,0.72)';
    ctx.fillText(now.toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric' }), W - 16 * s, taskY + 8 * s);

    var winW = Math.min(W - 70 * s, 760 * s);
    var winH = Math.min(H - barH - 48 * s, 410 * s);
    winW = Math.max(220, winW);
    winH = Math.max(190, winH);
    var winX = (W - winW) / 2;
    var winY = Math.max(18 * s, (H - barH - winH) / 2);
    fillRoundRect(ctx, winX + 5 * s, winY + 7 * s, winW, winH, 14 * s, 'rgba(0,0,0,0.26)');
    fillRoundRect(ctx, winX, winY, winW, winH, 14 * s, 'rgba(8,25,48,0.9)', 'rgba(159,220,255,0.78)', 1.3 * s);
    fillRoundRect(ctx, winX, winY, winW, 34 * s, 14 * s, 'rgba(6,19,38,0.95)');
    ctx.fillStyle = 'rgba(6,19,38,0.95)';
    ctx.fillRect(winX, winY + 20 * s, winW, 14 * s);
    var colors = ['#ff5f57', '#febc2e', '#28c840'];
    for (var c = 0; c < 3; c++) {
      ctx.beginPath();
      ctx.arc(winX + 20 * s + c * 15 * s, winY + 17 * s, 4 * s, 0, Math.PI * 2);
      ctx.fillStyle = colors[c];
      ctx.fill();
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '600 ' + Math.round(10 * s) + 'px "Segoe UI",Arial,sans-serif';
    ctx.fillStyle = '#9fdcff';
    ctx.fillText('SIMULASI DESKTOP \u2014 WINDOWS 11', winX + 64 * s, winY + 17 * s);

    var cx = winX + winW / 2;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 ' + Math.max(20, Math.round(34 * s)) + 'px "Segoe UI",Arial,sans-serif';
    ctx.fillText(String(node.hostname || '-'), cx, winY + 82 * s);
    ctx.fillStyle = '#bfe8ff';
    ctx.font = Math.round(14 * s) + 'px Consolas,monospace';
    ctx.fillText('IP: ' + String(node.ip_address || '-'), cx, winY + 112 * s);
    ctx.fillStyle = 'rgba(230,244,255,0.8)';
    ctx.font = Math.round(12 * s) + 'px "Segoe UI",Arial,sans-serif';
    ctx.fillText(String(node.os_name || 'Windows 11 Pro') + '  \u2022  Uptime: ' + fmtSimUptime(tele.uptime), cx, winY + 136 * s);

    var pad = 28 * s;
    var gap = 14 * s;
    var cardW = Math.max(60, (winW - pad * 2 - gap * 2) / 3);
    var cardH = Math.max(52, 66 * s);
    var cardY = winY + 166 * s;
    drawTelemetryCard(ctx, winX + pad, cardY, cardW, cardH, 'CPU', tele.cpu_percent, '#38bdf8', s);
    drawTelemetryCard(ctx, winX + pad + cardW + gap, cardY, cardW, cardH, 'RAM', tele.ram_percent, '#a78bfa', s);
    drawTelemetryCard(ctx, winX + pad + (cardW + gap) * 2, cardY, cardW, cardH, 'DISK', tele.disk_percent, '#34d399', s);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = Math.round(10 * s) + 'px Consolas,monospace';
    ctx.fillStyle = 'rgba(230,244,255,0.56)';
    ctx.fillText('Telemetri realtime \u2022 Mode simulasi ringan', winX + pad, winY + winH - 24 * s);
    drawLiveBadge(ctx, W, s, '#38bdf8');
  }
  function drawUbuntuSimDesktop(ctx, W, H, s, node, tele) {
    var grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#2c001e');
    grad.addColorStop(0.55, '#5e2750');
    grad.addColorStop(1, '#1a0814');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    ctx.beginPath();
    ctx.arc(W * 0.82, H * 0.18, W * 0.26, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(W * 0.18, H * 0.86, W * 0.3, 0, Math.PI * 2);
    ctx.fill();

    var topH = Math.max(26, 30 * s);
    fillRoundRect(ctx, 0, 0, W, topH, 0, 'rgba(12,5,11,0.88)');
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f7eff5';
    ctx.font = '600 ' + Math.round(11 * s) + 'px "Segoe UI",Arial,sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('Activities', 14 * s, topH / 2);
    ctx.textAlign = 'center';
    ctx.fillText(String(node.os_name || 'Ubuntu 26.04.1 LTS'), W / 2, topH / 2);
    var now = new Date();
    ctx.textAlign = 'right';
    ctx.font = Math.round(11 * s) + 'px Consolas,monospace';
    ctx.fillText(now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }), W - 14 * s, topH / 2);

    var dockW = Math.max(44, 56 * s);
    fillRoundRect(ctx, 0, topH, dockW, H - topH, 0, 'rgba(12,5,11,0.8)');
    var dockCx = dockW / 2;
    ctx.beginPath();
    ctx.arc(dockCx, topH + 32 * s, 14 * s, 0, Math.PI * 2);
    ctx.fillStyle = '#e95420';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(dockCx, topH + 32 * s, 5 * s, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6 * s;
    ctx.stroke();
    for (var i = 0; i < 4; i++) {
      fillRoundRect(ctx, dockCx - 10 * s, topH + (66 + i * 28) * s, 20 * s, 20 * s, 5 * s, 'rgba(255,255,255,0.18)');
    }
    ctx.beginPath();
    ctx.arc(dockW - 4 * s, topH + 32 * s, 2.5 * s, 0, Math.PI * 2);
    ctx.fillStyle = '#e95420';
    ctx.fill();

    var winW = Math.min(W - dockW - 58 * s, 800 * s);
    var winH = Math.min(H - topH - 42 * s, 420 * s);
    winW = Math.max(220, winW);
    winH = Math.max(190, winH);
    var winX = dockW + (W - dockW - winW) / 2;
    var winY = Math.max(topH + 18 * s, topH + (H - topH - winH) / 2);
    fillRoundRect(ctx, winX + 5 * s, winY + 7 * s, winW, winH, 12 * s, 'rgba(0,0,0,0.3)');
    fillRoundRect(ctx, winX, winY, winW, winH, 12 * s, 'rgba(48,10,36,0.94)', 'rgba(233,84,32,0.82)', 1.3 * s);
    fillRoundRect(ctx, winX, winY, winW, 34 * s, 12 * s, 'rgba(35,16,29,0.97)');
    ctx.fillStyle = 'rgba(35,16,29,0.97)';
    ctx.fillRect(winX, winY + 20 * s, winW, 14 * s);
    var colors = ['#e95420', '#f0c674', '#8bd17c'];
    for (var c = 0; c < 3; c++) {
      ctx.beginPath();
      ctx.arc(winX + 20 * s + c * 15 * s, winY + 17 * s, 4 * s, 0, Math.PI * 2);
      ctx.fillStyle = colors[c];
      ctx.fill();
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '600 ' + Math.round(10 * s) + 'px "Segoe UI",Arial,sans-serif';
    ctx.fillStyle = '#f4c7b8';
    ctx.fillText('SIMULASI DESKTOP \u2014 UBUNTU', winX + 64 * s, winY + 17 * s);

    var cx = winX + winW / 2;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 ' + Math.max(20, Math.round(34 * s)) + 'px "Segoe UI",Arial,sans-serif';
    ctx.fillText(String(node.hostname || '-'), cx, winY + 82 * s);
    ctx.fillStyle = '#f4c7b8';
    ctx.font = Math.round(14 * s) + 'px Consolas,monospace';
    ctx.fillText('IP: ' + String(node.ip_address || '-'), cx, winY + 112 * s);
    ctx.fillStyle = 'rgba(247,239,245,0.82)';
    ctx.font = Math.round(12 * s) + 'px "Segoe UI",Arial,sans-serif';
    ctx.fillText(String(node.os_name || 'Ubuntu 26.04.1 LTS') + '  \u2022  Uptime: ' + fmtSimUptime(tele.uptime), cx, winY + 136 * s);

    var pad = 28 * s;
    var gap = 14 * s;
    var cardW = Math.max(60, (winW - pad * 2 - gap * 2) / 3);
    var cardH = Math.max(52, 66 * s);
    var cardY = winY + 166 * s;
    drawTelemetryCard(ctx, winX + pad, cardY, cardW, cardH, 'CPU', tele.cpu_percent, '#fb923c', s);
    drawTelemetryCard(ctx, winX + pad + cardW + gap, cardY, cardW, cardH, 'RAM', tele.ram_percent, '#facc15', s);
    drawTelemetryCard(ctx, winX + pad + (cardW + gap) * 2, cardY, cardW, cardH, 'DISK', tele.disk_percent, '#4ade80', s);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = Math.round(10 * s) + 'px Consolas,monospace';
    ctx.fillStyle = 'rgba(247,239,245,0.58)';
    ctx.fillText('$ uname -r 7.0.0-31-generic  \u2022  Mode simulasi ringan', winX + pad, winY + winH - 24 * s);
    drawLiveBadge(ctx, W, s, '#e95420');
  }
  function drawSimDesktopCanvas(canvas, node) {
    if (!canvas || !node) return;
    var W = canvas.clientWidth || 960;
    var H = canvas.clientHeight || 540;
    if (W < 10 || H < 10) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var targetW = Math.round(W * dpr);
    var targetH = Math.round(H * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    var s = Math.max(0.7, Math.min(W / 960, H / 540));
    var tele = latestSimTelemetry(node);
    var osText = String(node.os_platform || '') + ' ' + String(node.os_name || '');
    if (/linux|ubuntu/i.test(osText)) drawUbuntuSimDesktop(ctx, W, H, s, node, tele);
    else drawWindowsSimDesktop(ctx, W, H, s, node, tele);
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
            if (simNote) { simNote.style.display = 'block'; simNote.textContent = 'Node simulasi: RDP asli tidak tersedia. Gunakan Web-RDP (Mode Simulasi) untuk demo presentasi.'; }
          } else {
            setRdpStatus('Tertutup', 'closed');
            if (simNote) { simNote.style.display = 'block'; simNote.textContent = 'Port ' + String(data.port || port) + ' tidak bisa dijangkau. Ini normal bila beda VLAN/Wi-Fi kampus atau RDP dimatikan. Gunakan fallback Web-RDP (Mode Simulasi).'; }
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
      if (isSimulatedLabNode(currentNode)) {
        startScreenPoll();
        setScreenStatus('Mode Web-RDP simulasi aktif untuk ' + (currentNode.hostname || 'device') + '. (Demo tanpa port 3389)');
      } else {
        startScreenPoll();
        setScreenStatus('Fallback Web-RDP (Mode Simulasi/Tampilan Web) aktif. Gunakan tampilan web ini bila RDP 3389 diblokir jaringan.');
      }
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
