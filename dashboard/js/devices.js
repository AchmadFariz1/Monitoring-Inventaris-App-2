(function () {
  'use strict';

  /* Unregister old service workers so latest JS/CSS always loads */
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then(function (regs) {
      regs.forEach(function (reg) { reg.unregister(); });
    });
  }

  var allNodes = [];
  var autoOn = true;
  var discAll = false;
  var modalNid = null;
  var modalData = null;
  var collapsed = {};       // { groupName: true }
  var activeGroupName = null;
  var logNode = null;       // device whose history is shown in #modal-device-log
  var logEvents = [];
  var devicesLoadController = null;
  var devicesInitialized = false;

  /* â”€â”€ live media (screen / camera) state â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  var mediaFrames = {};     // { [deviceId]: { dataUrl, type, updatedAt, source } }
  var deviceViewMode = {};  // { [deviceId]: 'telemetry' | 'screen' | 'camera' }
  var cameraStreams = {};   // { [deviceId]: MediaStream }
  var cameraIntervals = {}; // { [deviceId]: intervalId }
  var CAMERA_SEND_INTERVAL_MS = 3000;
  var REAL_FRAME_FRESH_MS = 15000;

  /* â”€â”€ helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  function q(id) { return document.getElementById(id); }

  function setDeviceMessage(container, message, className) {
    if (!container) return;
    var item = document.createElement('div');
    item.className = className || 'ph-loading';
    item.textContent = message;
    container.replaceChildren(item);
  }

  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtMB(mb) {
    if (!mb) return '-';
    return mb >= 1024 ? (mb / 1024).toFixed(1) + ' GB' : mb + ' MB';
  }

  function pct(v) {
    return (v !== null && v !== undefined) ? Number(v).toFixed(0) + '%' : '-';
  }

  /* ── SSE: live media frames ────────────────────────────── */
  function frameTimestampMs(updatedAt) {
    var ts = Number(updatedAt);
    if (!Number.isFinite(ts) || ts <= 0) return 0;
    /* Accept epoch seconds or milliseconds defensively. */
    return ts < 1e12 ? ts * 1000 : ts;
  }

  function isFreshFrame(frame) {
    if (!frame || !isSafeFrameUrl(frame.dataUrl)) return false;
    var updatedAt = Number(frame.updatedAt) || 0;
    if (updatedAt <= 0) return false;
    return (Date.now() - updatedAt) <= REAL_FRAME_FRESH_MS;
  }

  function onMediaFrameReceived(deviceId) {
    var frame = mediaFrames[deviceId];
    if (!frame || !isSafeFrameUrl(frame.dataUrl)) return;
    syncNodeCardById(currentNode(deviceId));
  }

  function pollScreenFrame(deviceId) {
    if (!deviceId) return;
    fetch('/api/devices/' + encodeURIComponent(deviceId) + '/media')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.success) return;
        var node = currentNode(deviceId);
        if (node) {
          if (typeof d.media_enabled === 'boolean') node.media_enabled = d.media_enabled;
          if (typeof d.remote_control_enabled === 'boolean') node.remote_control_enabled = d.remote_control_enabled;
        }
        if (d.frame && d.frame.dataUrl) {
          mediaFrames[deviceId] = {
            dataUrl: d.frame.dataUrl,
            type: d.frame.type || 'screen',
            updatedAt: frameTimestampMs(d.frame.updatedAt) || Date.now(),
            source: d.frame.source || 'agent',
            width: d.frame.width == null ? null : d.frame.width,
            height: d.frame.height == null ? null : d.frame.height,
            remoteControlEnabled: d.frame.remoteControlEnabled === true || d.remote_control_enabled === true,
          };
          onMediaFrameReceived(deviceId);
        }
      })
      .catch(function (err) {
        console.warn('[Devices] pollScreenFrame error:', err);
      });
  }

  function osIconSvg(platform, osName) {
    var s = (platform || osName || '').toLowerCase();
    if (s.includes('win')) {
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M3 5.5L10.5 4.4V11.5H3V5.5ZM11.5 4.2L21 2.8V11.5H11.5V4.2ZM3 12.5H10.5V19.6L3 18.5V12.5ZM11.5 12.5H21V21.2L11.5 19.8V12.5Z"/></svg>';
    }
    if (s.includes('linux') || s.includes('ubuntu')) {
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="14" rx="2"/><polyline points="7 9 10 12 7 15"/><line x1="12" y1="15" x2="16" y2="15"/></svg>';
    }
    if (s.includes('darwin') || s.includes('mac')) {
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/></svg>';
    }
    if (s.includes('android')) {
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="3" width="12" height="18" rx="2"/><line x1="11" y1="18" x2="13" y2="18"/></svg>';
    }
    return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/></svg>';
  }

  /* â”€â”€ summary â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  function updateSummary() {
    var on = allNodes.filter(function (n) { return n.status === 'online'; }).length;
    if (q('sum-total')) q('sum-total').textContent = allNodes.length;
    if (q('sum-online')) q('sum-online').textContent = on;
    if (q('sum-offline')) q('sum-offline').textContent = allNodes.length - on;
  }

  /* â”€â”€ filter + sort â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  function getVisible() {
    var qv = (q('device-filter') ? q('device-filter').value : '').trim().toLowerCase();
    var sort = q('device-sort') ? q('device-sort').value : 'group';
    var list = qv ? allNodes.filter(function (n) {
      return (n.hostname || '').toLowerCase().includes(qv) ||
             (n.ip_address || '').toLowerCase().includes(qv) ||
             (n.os_name || '').toLowerCase().includes(qv) ||
             (n.group_name || '').toLowerCase().includes(qv);
    }) : allNodes.slice();

    list.sort(function (a, b) {
      if (sort === 'name') return (a.hostname || '').localeCompare(b.hostname || '');
      if (sort === 'status') return (a.status === 'online' ? 0 : 1) - (b.status === 'online' ? 0 : 1);
      if (sort === 'os') return (a.os_name || '').localeCompare(b.os_name || '');
      var gc = (a.group_name || '').localeCompare(b.group_name || '');
      return gc !== 0 ? gc : (a.hostname || '').localeCompare(b.hostname || '');
    });
    return list;
  }

  /* â”€â”€ render main devices view â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  function isSafeFrameUrl(value) {
    return typeof value === 'string' && /^data:image\/jpeg;base64,/i.test(value);
  }

  function isSimulatedLabNode(node) {
    if (!node) return false;
    if (String(node.group_name || '').trim().toUpperCase() !== 'LAB-404') return false;
    var hostname = String(node.hostname || '').trim().toLowerCase();
    return /^404-(0[1-9]|1[0-9]|20)$/.test(hostname) || hostname === 'lab-04-ms-7d45';
  }

  function simPctText(value) {
    if (value === null || value === undefined || value === '' || isNaN(Number(value))) return '-';
    return Math.round(Number(value)) + '%';
  }

  function simDesktopSvg(node) {
    var hostname = escHtml(node.hostname || 'SIMULASI');
    var ip = escHtml(node.ip_address || '-');
    var metrics = escHtml('CPU ' + simPctText(node.cpu_percent) + '  RAM ' + simPctText(node.ram_percent) + '  DSK ' + simPctText(node.disk_percent));
    var osLower = String(node.os_platform || '') + ' ' + String(node.os_name || '');
    var isLinux = /linux|ubuntu/i.test(osLower);
    var gid = 'ncSimBg' + String(node.id == null ? 'x' : node.id).replace(/[^a-zA-Z0-9_-]/g, '');

    if (isLinux) {
      return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Desktop simulasi Ubuntu ' + hostname + '">' +
        '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2c001e"/><stop offset="0.55" stop-color="#5e2750"/><stop offset="1" stop-color="#1a0814"/></linearGradient></defs>' +
        '<rect width="320" height="180" fill="url(#' + gid + ')"/>' +
        '<rect width="320" height="18" fill="#140912" opacity="0.92"/>' +
        '<text x="8" y="12" fill="#f2e9f0" font-size="8" font-family="Segoe UI,Arial,sans-serif">Activities</text>' +
        '<text x="160" y="12" text-anchor="middle" fill="#f2e9f0" font-size="8" font-family="Segoe UI,Arial,sans-serif">Ubuntu 26.04.1 LTS</text>' +
        '<text x="312" y="12" text-anchor="end" fill="#f2e9f0" font-size="8" font-family="Consolas,monospace">11:58</text>' +
        '<rect y="18" width="26" height="142" fill="#120811" opacity="0.88"/>' +
        '<rect x="6" y="26" width="14" height="14" rx="3" fill="#e95420"/><circle cx="13" cy="33" r="4" fill="none" stroke="#ffffff" stroke-width="1.5"/>' +
        '<rect x="7" y="50" width="12" height="12" rx="2" fill="#f7eff5" opacity="0.82"/>' +
        '<rect x="7" y="70" width="12" height="12" rx="2" fill="#f7eff5" opacity="0.62"/>' +
        '<rect x="7" y="90" width="12" height="12" rx="2" fill="#f7eff5" opacity="0.45"/>' +
        '<rect x="52" y="40" width="220" height="116" rx="5" fill="#300a24" stroke="#e95420" stroke-width="1.2"/>' +
        '<rect x="52" y="40" width="220" height="18" rx="5" fill="#23101d"/>' +
        '<circle cx="64" cy="49" r="3" fill="#e95420"/><circle cx="74" cy="49" r="3" fill="#f0c674"/><circle cx="84" cy="49" r="3" fill="#8bd17c"/>' +
        '<text x="64" y="77" fill="#f7eff5" font-size="13" font-weight="700" font-family="Segoe UI,Arial,sans-serif">' + hostname + '</text>' +
        '<text x="64" y="94" fill="#f4c7b8" font-size="10" font-family="Consolas,monospace">IP: ' + ip + '</text>' +
        '<text x="64" y="110" fill="#ffd8c8" font-size="9" font-weight="700" font-family="Consolas,monospace">' + metrics + '</text>' +
        '<text x="64" y="124" fill="#cba4bd" font-size="7.5" font-family="Consolas,monospace">$ uname -r 7.0.0-31-generic</text>' +
        '<rect x="206" y="130" width="56" height="16" rx="8" fill="#e95420"/>' +
        '<text x="234" y="141" text-anchor="middle" fill="#ffffff" font-size="8" font-weight="700" font-family="Segoe UI,Arial,sans-serif">SIMULASI</text>' +
        '<rect y="160" width="320" height="20" fill="#120811" opacity="0.86"/>' +
        '<text x="8" y="173" fill="#d9c7d4" font-size="8" font-family="Segoe UI,Arial,sans-serif">Ubuntu 26.04.1 LTS</text>' +
        '<text x="312" y="173" text-anchor="end" fill="#d9c7d4" font-size="8" font-family="Consolas,monospace">' + ip + '</text>' +
        '</svg>';
    }

    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Desktop simulasi Windows 11 ' + hostname + '">' +
      '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0b4ea2"/><stop offset="0.55" stop-color="#1b8bd4"/><stop offset="1" stop-color="#6fd0ef"/></linearGradient></defs>' +
      '<rect width="320" height="180" fill="url(#' + gid + ')"/>' +
      '<path d="M0 124 C52 102 84 142 138 120 C198 96 238 132 320 106 L320 180 L0 180 Z" fill="#083b78" opacity="0.38"/>' +
      '<path d="M0 148 C76 126 118 160 188 138 C242 121 278 150 320 138 L320 180 L0 180 Z" fill="#052b5c" opacity="0.35"/>' +
      '<g opacity="0.9"><rect x="16" y="22" width="16" height="13" rx="2" fill="#ffd166"/><rect x="14" y="35" width="20" height="4" rx="1" fill="#e8f4ff"/><rect x="16" y="48" width="16" height="13" rx="2" fill="#d8e9ff"/><rect x="14" y="61" width="20" height="4" rx="1" fill="#e8f4ff"/></g>' +
      '<rect y="152" width="320" height="28" fill="#0a1b33" opacity="0.9"/>' +
      '<g fill="#dcefff"><rect x="128" y="160" width="10" height="10" rx="2"/><rect x="143" y="160" width="10" height="10" rx="2" opacity="0.8"/><rect x="158" y="160" width="10" height="10" rx="2" opacity="0.65"/></g>' +
      '<rect x="196" y="160" width="34" height="10" rx="5" fill="#ffffff" opacity="0.16"/>' +
      '<rect x="244" y="162" width="16" height="2" rx="1" fill="#dcefff" opacity="0.7"/><rect x="244" y="166" width="30" height="2" rx="1" fill="#dcefff" opacity="0.5"/>' +
      '<rect x="54" y="34" width="212" height="110" rx="9" fill="#0a1c36" opacity="0.86" stroke="#9fdcff" stroke-width="1.2"/>' +
      '<rect x="54" y="34" width="212" height="14" rx="9" fill="#071a33" opacity="0.9"/>' +
      '<circle cx="64" cy="41" r="2.2" fill="#ff5f57"/><circle cx="72" cy="41" r="2.2" fill="#febc2e"/><circle cx="80" cy="41" r="2.2" fill="#28c840"/>' +
      '<text x="160" y="43" text-anchor="middle" fill="#9fdcff" font-size="6.5" font-weight="600" font-family="Segoe UI,Arial,sans-serif">SIMULASI DESKTOP — WINDOWS 11</text>' +
      '<text x="160" y="68" text-anchor="middle" fill="#ffffff" font-size="19" font-weight="700" font-family="Segoe UI,Arial,sans-serif">' + hostname + '</text>' +
      '<text x="160" y="85" text-anchor="middle" fill="#bfe8ff" font-size="10" font-family="Consolas,monospace">IP: ' + ip + '</text>' +
      '<text x="160" y="102" text-anchor="middle" fill="#e6f6ff" font-size="9" font-weight="700" font-family="Consolas,monospace">' + metrics + '</text>' +
      '<rect x="118" y="112" width="84" height="18" rx="9" fill="#0f6cbd"/>' +
      '<text x="160" y="124.5" text-anchor="middle" fill="#ffffff" font-size="9" font-weight="700" font-family="Segoe UI,Arial,sans-serif">SIMULASI</text>' +
      '</svg>';
  }

  function findNodeCard(deviceId) {
    var cards = document.querySelectorAll('.node-card[data-node-id]');
    for (var i = 0; i < cards.length; i++) {
      if (cards[i].dataset.nodeId === String(deviceId)) return cards[i];
    }
    return null;
  }

  function syncNodeCard(card, node) {
    if (!card || !node) return;
    var online = !discAll && node.status === 'online';
    var mode = deviceViewMode[node.id] || 'telemetry';
    var frame = mediaFrames[node.id] || null;
    var hasFrame = !!(frame && isSafeFrameUrl(frame.dataUrl));
    var isSimNode = isSimulatedLabNode(node);
    var hasUsableFrame = hasFrame && (!isSimNode || isFreshFrame(frame));
    var showingMedia = online && mode !== 'telemetry' && hasUsableFrame;
    var showingSimPreview = online && mode !== 'telemetry' && !hasUsableFrame && isSimNode;
    var waitingForMedia = online && mode !== 'telemetry' && !hasUsableFrame && !isSimNode;

    card.dataset.nodeId = String(node.id);
    card.classList.toggle('disconnected', !online);
    card.setAttribute('aria-label', 'Perangkat ' + (node.hostname || node.id) + ': ' + (online ? 'ONLINE' : 'Disconnected'));

    var host = card.querySelector('.nc-host');
    if (host) {
      host.textContent = node.hostname || 'Perangkat';
      host.title = node.hostname || 'Perangkat';
    }
    var icon = card.querySelector('.nc-os-icon');
    if (icon) icon.innerHTML = osIconSvg(node.os_platform, node.os_name);
    var badge = card.querySelector('.nc-mc-badge');
    if (badge) badge.hidden = node.source !== 'meshcentral';

    var dot = card.querySelector('.nc-dot');
    if (dot) {
      dot.className = 'nc-dot ' + (online ? 'online' : 'offline');
      dot.title = online ? 'ONLINE' : 'Disconnected';
      dot.setAttribute('aria-label', online ? 'ONLINE' : 'Disconnected');
    }
    var viewToggle = card.querySelector('.nc-view-toggle');
    if (viewToggle) {
      viewToggle.hidden = !online;
      viewToggle.setAttribute('aria-label', 'Tampilan perangkat ' + (node.hostname || node.id));
      viewToggle.querySelectorAll('.nc-view-btn').forEach(function (button) {
        var selected = button.dataset.mode === mode;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-pressed', selected ? 'true' : 'false');
      });
    }

    var status = card.querySelector('.nc-live-status');
    if (status) status.textContent = online ? '● ONLINE' : '';
    var ip = card.querySelector('.nc-ip');
    if (ip) ip.textContent = node.ip_address || '-';
    var os = card.querySelector('.nc-os-value');
    if (os) os.textContent = node.os_name || node.os_platform || '-';
    var cpuModel = card.querySelector('.nc-cpu-model');
    if (cpuModel) {
      cpuModel.textContent = node.cpu_model
        ? String(node.cpu_model)
          .replace(/^\d+(?:st|nd|rd|th)\s+Gen\s+/i, '')
          .replace(/Intel\(R\)\s+/g, 'Intel ')
          .replace(/Core\(TM\)\s+/g, 'Core ')
        : '-';
    }

    var liveTop = card.querySelector('.nc-live-top');
    var liveInfo = card.querySelector('.nc-live-info');
    var liveMetrics = card.querySelector('.nc-live-metrics');
    var telemetryVisible = online && mode === 'telemetry';
    if (liveTop) liveTop.hidden = !telemetryVisible;
    if (liveInfo) liveInfo.hidden = !telemetryVisible;
    if (liveMetrics) liveMetrics.hidden = !telemetryVisible;

    var cpu = card.querySelector('.nc-metric-cpu');
    var ram = card.querySelector('.nc-metric-ram');
    var disk = card.querySelector('.nc-metric-disk');
    if (cpu) cpu.textContent = 'CPU ' + pct(node.cpu_percent);
    if (ram) ram.textContent = 'RAM ' + pct(node.ram_percent);
    if (disk) disk.textContent = 'DSK ' + pct(node.disk_percent);

    var disconnected = card.querySelector('.nc-disconnected-txt:not(.nc-screen-wait)');
    if (disconnected) disconnected.hidden = online;
    var waiting = card.querySelector('.nc-screen-wait');
    if (waiting) {
      waiting.hidden = !waitingForMedia;
      waiting.textContent = waitingForMedia
        ? (mode === 'camera' ? 'Menunggu stream kamera...' : 'Menunggu stream layar...')
        : '';
    }
    var simPreview = card.querySelector('.nc-sim-placeholder');
    if (simPreview) {
      simPreview.hidden = !showingSimPreview;
      if (showingSimPreview) {
        var previewKey = [node.os_platform || '', node.os_name || '', node.hostname || '', node.ip_address || '', simPctText(node.cpu_percent), simPctText(node.ram_percent), simPctText(node.disk_percent)].join('|');
        if (simPreview.dataset.previewKey !== previewKey) {
          simPreview.innerHTML = simDesktopSvg(node);
          simPreview.dataset.previewKey = previewKey;
        }
      }
    }
    var image = card.querySelector('.nc-live-img');
    if (image) {
      image.hidden = !showingMedia;
      if (showingMedia) {
        if (image.getAttribute('src') !== frame.dataUrl) image.src = frame.dataUrl;
        image.alt = (mode === 'camera' ? 'Kamera live ' : 'Layar live ') + (node.hostname || '');
        image.title = mode === 'camera' ? 'Kamera live' : 'Layar live';
      } else {
        image.removeAttribute('src');
      }
    }

    var listUser = card.querySelector('.nc-list-user');
    if (listUser) listUser.textContent = node.username || node.user || '-';
    var listIp = card.querySelector('.nc-list-ip');
    if (listIp) listIp.textContent = node.ip_address || '-';
    var listOs = card.querySelector('.nc-list-os');
    if (listOs) listOs.textContent = node.os_name || node.os_platform || '-';
    var listConn = card.querySelector('.nc-list-conn');
    if (listConn) listConn.textContent = node.agent_type || (online ? 'Agent' : '-');
    var listStatus = card.querySelector('.nc-list-status');
    if (listStatus) {
      listStatus.textContent = online ? 'Powered' : 'Offline';
      listStatus.classList.toggle('online', online);
      listStatus.classList.toggle('offline', !online);
    }
    var logButton = card.querySelector('.nc-log-btn');
    if (logButton) logButton.setAttribute('aria-label', 'Buka riwayat log ' + (node.hostname || 'perangkat'));
  }

  function syncNodeCardById(node) {
    if (!node) return;
    syncNodeCard(findNodeCard(node.id), node);
  }

  function currentNode(deviceId, fallback) {
    return allNodes.find(function (node) { return String(node.id) === String(deviceId); }) || fallback;
  }

  function createNodeCard(node) {
    var card = document.createElement('div');
    card.className = 'node-card';
    card.dataset.nodeId = String(node.id);
    card.innerHTML =
      '<div class="nc-top">' +
        '<div class="nc-left">' +
          '<span class="nc-os-icon" aria-hidden="true"></span>' +
          '<span class="nc-host"></span>' +
        '</div>' +
        '<span class="nc-state-wrap">' +
          '<span class="nc-mc-badge" title="MeshCentral Agent" hidden>MC</span>' +
          '<span class="nc-dot" aria-hidden="true"></span>' +
          '<div class="nc-view-toggle" role="group">' +
            '<button type="button" class="nc-view-btn" data-mode="telemetry" title="Telemetri" aria-label="Tampilkan telemetri">T</button>' +
            '<button type="button" class="nc-view-btn" data-mode="screen" title="Tampilan Layar" aria-label="Tampilkan layar">' +
              '<svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/></svg>' +
            '</button>' +
            '<button type="button" class="nc-view-btn" data-mode="camera" title="Bagikan Kamera" aria-label="Tampilkan kamera">' +
              '<svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="7 9 10 12 7 15"/></svg>' +
            '</button>' +
          '</div>' +
        '</span>' +
      '</div>' +
      '<div class="nc-screen">' +
        '<div class="nc-live-top"><span class="nc-live-status"></span><span class="nc-ip"></span></div>' +
        '<div class="nc-live-info"><div>OS : <span class="nc-os-value"></span></div><div>CPU: <span class="nc-cpu-model"></span></div></div>' +
        '<div class="nc-live-metrics">' +
          '<div class="nc-live-chip nc-metric-cpu"></div>' +
          '<div class="nc-live-chip nc-metric-ram"></div>' +
          '<div class="nc-live-chip nc-metric-disk"></div>' +
        '</div>' +
        '<img class="nc-live-img" hidden>' +
        '<div class="nc-sim-placeholder" hidden></div>' +
        '<div class="nc-disconnected-txt nc-screen-wait" hidden></div>' +
        '<div class="nc-disconnected-txt" hidden>Disconnected</div>' +
      '</div>' +
      '<div class="nc-list-user"></div>' +
      '<div class="nc-list-ip"></div>' +
      '<div class="nc-list-os"></div>' +
      '<div class="nc-list-conn"></div>' +
      '<div class="nc-list-status"></div>' +
      '<div class="nc-actions">' +
        '<button type="button" class="nc-group-action-btn" title="Group Action">Group Action</button>' +
        '<button type="button" class="nc-log-btn" title="Riwayat log">Log</button>' +
      '</div>';

    card.addEventListener('click', function () {
      var latest = currentNode(node.id, node);
      if (window.EitssDeviceDetail) window.EitssDeviceDetail.open(latest.id);
      else openNodeModal(latest.id);
    });
    card.querySelector('.nc-log-btn').addEventListener('click', function (event) {
      event.stopPropagation();
      openDeviceLog(currentNode(node.id, node));
    });
    var gaBtn = card.querySelector('.nc-group-action-btn');
    if (gaBtn) gaBtn.addEventListener('click', function (event) {
      event.stopPropagation();
      openGroupDetail((currentNode(node.id, node).group_name || 'Ungrouped'));
    });
    card.querySelectorAll('.nc-view-btn').forEach(function (button) {
      button.addEventListener('click', function (event) {
        event.stopPropagation();
        var latest = currentNode(node.id, node);
        var mode = button.dataset.mode;
        deviceViewMode[latest.id] = mode;
        syncNodeCard(card, latest);
        if (mode === 'screen' && !mediaFrames[latest.id]) {
          pollScreenFrame(latest.id);
        } else if (mode === 'camera' &&
                   (!mediaFrames[latest.id] || mediaFrames[latest.id].type !== 'camera')) {
          openCameraShareModal(latest.id, latest.hostname);
        }
      });
    });
    syncNodeCard(card, node);
    return card;
  }

  function nodeMatchesFilter(node, query) {
    if (!query) return true;
    return (node.hostname || '').toLowerCase().includes(query) ||
      (node.ip_address || '').toLowerCase().includes(query) ||
      (node.os_name || '').toLowerCase().includes(query) ||
      (node.group_name || '').toLowerCase().includes(query);
  }

  function nodeUpdateNeedsRender(previous, next) {
    if (!previous || (previous.group_name || '') !== (next.group_name || '')) return true;
    var query = (q('device-filter') ? q('device-filter').value : '').trim().toLowerCase();
    if (query && nodeMatchesFilter(previous, query) !== nodeMatchesFilter(next, query)) return true;
    var sort = q('device-sort') ? q('device-sort').value : 'group';
    if (sort === 'status' && previous.status !== next.status) return true;
    if (sort === 'os' && (previous.os_name || '').localeCompare(next.os_name || '') !== 0) return true;
    if (previous.hostname !== next.hostname) return true;
    return false;
  }

  function applyNodeUpdate(update) {
    if (!update || update.id == null) return null;
    var index = allNodes.findIndex(function (node) { return String(node.id) === String(update.id); });
    var previous = index >= 0 ? allNodes[index] : null;
    var next = previous ? Object.assign({}, previous, update) : update;
    if (index >= 0) allNodes[index] = next;
    else allNodes.push(next);
    window._allNodes = allNodes;

    if (nodeUpdateNeedsRender(previous, next) ||
        (!findNodeCard(next.id) && nodeMatchesFilter(next, (q('device-filter') ? q('device-filter').value : '').trim().toLowerCase()))) {
      renderDevices();
    } else {
      syncNodeCardById(next);
      updateSummary();
      if (activeGroupName) renderGroupDetail(activeGroupName);
    }
    return next;
  }

  function renderDevices() {
    try {
      var container = q('devices-container');
      if (!container) return;
      updateSummary();
      var nodes = getVisible();

      if (!nodes.length) {
        var empty = document.createElement('div');
        empty.className = 'ph-loading';
        empty.textContent = 'Tidak ada perangkat yang cocok.';
        container.replaceChildren(empty);
        return;
      }

      var groups = [];
      var groupMap = Object.create(null);
      nodes.forEach(function (node) {
        var groupName = node.group_name || 'Ungrouped';
        if (!groupMap[groupName]) {
          groupMap[groupName] = [];
          groups.push(groupName);
        }
        groupMap[groupName].push(node);
      });

      container.replaceChildren();
      groups.forEach(function (groupName) {
        var groupNodes = groupMap[groupName];
        var isCollapsed = collapsed[groupName] || false;
        var block = document.createElement('section');
        block.className = 'grp-block' + (isCollapsed ? ' collapsed' : '');

        var row = document.createElement('div');
        row.className = 'grp-row';
        var nameWrap = document.createElement('div');
        nameWrap.className = 'grp-name-wrap';
        var arrow = document.createElement('button');
        arrow.type = 'button';
        arrow.className = 'grp-arrow';
        arrow.textContent = isCollapsed ? '▸' : '▾';
        arrow.setAttribute('aria-label', (isCollapsed ? 'Expand group ' : 'Collapse group ') + groupName);
        arrow.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
        arrow.addEventListener('click', function () {
          collapsed[groupName] = !collapsed[groupName];
          renderDevices();
        });
        var title = document.createElement('button');
        title.type = 'button';
        title.className = 'grp-title-btn';
        title.textContent = groupName;
        title.title = 'Buka detail grup ' + groupName;
        title.addEventListener('click', function () { openGroupDetail(groupName); });
        nameWrap.appendChild(arrow);
        nameWrap.appendChild(title);

        var count = document.createElement('span');
        count.className = 'grp-node-count';
        count.textContent = groupNodes.length + ' nodes';
        row.appendChild(nameWrap);
        row.appendChild(count);

        var cards = document.createElement('div');
        cards.className = 'grp-cards';
        groupNodes.forEach(function (node) { cards.appendChild(createNodeCard(node)); });

        var links = document.createElement('div');
        links.className = 'grp-links';
        links.innerHTML =
          '<button type="button" class="grp-link grp-meshcmd">MeshCmd</button>' +
          '<button type="button" class="grp-link grp-router">Router</button>';
        links.querySelector('.grp-meshcmd').addEventListener('click', function () {
          openAgentModal(groupName);
        });
        links.querySelector('.grp-router').addEventListener('click', function () {
          openGroupDetail(groupName);
        });

        block.appendChild(row);
        block.appendChild(cards);
        block.appendChild(links);
        container.appendChild(block);
      });

      if (activeGroupName) renderGroupDetail(activeGroupName);
    } catch (error) {
      console.error('[Devices] renderDevices error:', error);
      var container = q('devices-container');
      if (container) {
        var message = document.createElement('div');
        message.className = 'ph-loading device-render-error';
        message.textContent = 'Daftar perangkat gagal ditampilkan.';
        container.replaceChildren(message);
      }
    }
  }
  /* â”€â”€ Group Detail Sub-Page (General & Summary) â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  function openGroupDetail(gName) {
    activeGroupName = gName;
    if (q('devices-main-view')) q('devices-main-view').style.display = 'none';
    if (q('group-detail-view')) q('group-detail-view').style.display = 'block';
    document.querySelectorAll('.gd-tab').forEach(function (t) {
      t.classList.toggle('active', t.dataset.gdtab === 'general');
    });
    document.querySelectorAll('.gd-panel').forEach(function (p) {
      p.classList.toggle('active', p.id === 'gd-panel-general');
    });
    renderGroupDetail(gName);
  }

  function closeGroupDetail() {
    activeGroupName = null;
    if (q('group-detail-view')) q('group-detail-view').style.display = 'none';
    if (q('devices-main-view')) q('devices-main-view').style.display = 'block';
  }

  function renderGroupDetail(gName) {
    var gNodes = allNodes.filter(function (n) { return (n.group_name || 'Ungrouped') === gName; });
    if (q('gd-general-title')) q('gd-general-title').textContent = 'General - ' + gName;
    if (q('gd-summary-title')) q('gd-summary-title').textContent = 'Summary - ' + gName;

    // General -> Devices zebra list
    var devList = q('gd-devices-list');
    if (devList) {
      devList.innerHTML = '';
      gNodes.forEach(function (node) {
        var row = document.createElement('div');
        row.className = 'gd-zebra-row clickable';
        row.tabIndex = 0;
        row.setAttribute('role', 'button');
        var isOnline = !discAll && node.status === 'online';
        row.setAttribute('aria-label', 'Detail perangkat ' + (node.hostname || node.id));
        var name = document.createElement('span');
        name.style.cssText = 'display:inline-flex;align-items:center;gap:6px';
        var icon = document.createElement('span');
        icon.className = 'nc-os-icon';
        icon.innerHTML = osIconSvg(node.os_platform, node.os_name);
        var hostname = document.createElement('span');
        hostname.textContent = node.hostname || 'Perangkat';
        name.appendChild(icon);
        name.appendChild(hostname);
        var os = document.createElement('span');
        os.textContent = node.os_name || node.os_platform || '-';
        var status = document.createElement('span');
        status.className = 'gd-status-right ' + (isOnline ? 'online' : 'offline');
        status.textContent = isOnline ? 'Powered' : 'Offline';
        row.appendChild(name);
        row.appendChild(os);
        row.appendChild(status);
        row.addEventListener('click', function () { openNodeModal(node.id); });
        row.addEventListener('keydown', function (event) {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openNodeModal(node.id);
          }
        });
        devList.appendChild(row);
      });
    }

    // Summary -> 4 Donut Charts & Stats
    var poweredCount = gNodes.filter(function (n) { return !discAll && n.status === 'online'; }).length;
    var offlineCount = gNodes.length - poweredCount;

    var agentBuckets = {};
    gNodes.forEach(function (n) {
      var p = (n.os_platform || n.os_name || 'Other').toLowerCase();
      var label = 'Other Agent';
      if (p.includes('win')) label = 'Windows 64bit service';
      else if (p.includes('linux') || p.includes('ubuntu')) label = 'Linux 64bit';
      else if (p.includes('darwin') || p.includes('mac')) label = 'macOS 64bit';
      else if (p.includes('android')) label = 'Android Agent';
      agentBuckets[label] = (agentBuckets[label] || 0) + 1;
    });

    if (window.EitssCharts && typeof window.EitssCharts.drawDonut === 'function') {
      window.EitssCharts.drawDonut('gd-donut-power', [
        { label: 'Powered', value: poweredCount, color: '#1a1aff' },
        { label: 'Offline', value: offlineCount, color: '#cbd5e1' },
      ]);

      var agentSegs = Object.keys(agentBuckets).map(function (k, idx) {
        var cols = ['#1a1aff', '#2b00d4', '#4338ca', '#1e40af'];
        return { label: k, value: agentBuckets[k], color: cols[idx % cols.length] };
      });
      window.EitssCharts.drawDonut('gd-donut-agent', agentSegs);

      window.EitssCharts.drawDonut('gd-donut-conn', [
        { label: 'Agent', value: gNodes.length, color: '#2b00d4' },
      ]);

      window.EitssCharts.drawDonut('gd-donut-sec', [
        { label: 'OK', value: gNodes.length, color: '#1a1aff' },
      ]);
    }

    var statsEl = q('gd-summary-stats');
    if (statsEl) {
      var agentRows = Object.keys(agentBuckets).map(function (k) {
        return '<div class="gd-zebra-row"><span>' + agentBuckets[k] + '&nbsp;&nbsp;&nbsp;' + k + '</span><span></span><span></span></div>';
      }).join('');

      statsEl.innerHTML =
        '<div class="gd-section-bar">Power States</div>' +
        '<div class="gd-zebra-list">' +
          '<div class="gd-zebra-row"><span>' + poweredCount + '&nbsp;&nbsp;&nbsp;Powered</span><span></span><span></span></div>' +
          (offlineCount > 0 ? '<div class="gd-zebra-row"><span>' + offlineCount + '&nbsp;&nbsp;&nbsp;Offline</span><span></span><span></span></div>' : '') +
        '</div>' +
        '<div class="gd-section-bar">Agent Types</div>' +
        '<div class="gd-zebra-list">' + agentRows + '</div>' +
        '<div class="gd-section-bar">Connectivity</div>' +
        '<div class="gd-zebra-list"><div class="gd-zebra-row"><span>' + gNodes.length + '&nbsp;&nbsp;&nbsp;Agent</span><span></span><span></span></div></div>' +
        '<div class="gd-section-bar">Security</div>' +
        '<div class="gd-zebra-list"><div class="gd-zebra-row"><span>' + gNodes.length + '&nbsp;&nbsp;&nbsp;OK</span><span></span><span></span></div></div>';
    }
  }

  /* â”€â”€ node detail modal â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  function openNodeModal(nodeId) {
    var modal = q('modal-node');
    if (!modal) return;
    modalNid = nodeId;
    modal.style.display = 'flex';
    q('modal-node-title').textContent = 'Memuat...';
    setDeviceMessage(q('modal-node-inventory'), 'Memuat...');

    fetch('/api/devices/' + encodeURIComponent(nodeId)).then(function (r) {
      if (r.status === 401) { window.EitssApp && window.EitssApp.showLoginModal(); return null; }
      return r.json();
    }).then(function (data) {
      if (!data || !data.success) return;
      modalData = data;
      var n = data.node;
      q('modal-node-title').textContent = n.hostname + ' (' + (n.group_name || 'Ungrouped') + ')';
      var sp = q('modal-node-status');
      sp.textContent = n.status;
      sp.className = 'st-pill ' + (n.status === 'online' ? 'st-online' : 'st-offline');
      var meshState = n.mesh_status || 'not_connected';
      var meshLabels = { online: 'Online', offline: 'Offline', unknown: 'Status tidak tersedia', not_connected: 'Tidak terhubung' };
      var meshLabel = meshLabels[meshState] || meshLabels.unknown;
      var hasMesh = !!n.mesh_node_id;
      var canRemote = hasMesh && window.EitssApp && window.EitssApp.currentUser && window.EitssApp.currentUser.role === 'admin';
      ['btn-remote-terminal', 'btn-remote-desktop', 'btn-remote-files'].forEach(function (id) {
        var button = q(id); if (button) button.style.display = canRemote ? '' : 'none';
      });

      var inventory = q('modal-node-inventory');
      if (inventory) {
        inventory.replaceChildren();
        function addInventoryCell(label, value) {
          var cell = document.createElement('div');
          cell.className = 'inv-cell';
          var labelEl = document.createElement('div');
          labelEl.className = 'inv-lbl';
          labelEl.textContent = label;
          var valueEl = document.createElement('div');
          valueEl.className = 'inv-val';
          valueEl.textContent = value == null || value === '' ? '-' : String(value);
          cell.appendChild(labelEl);
          cell.appendChild(valueEl);
          inventory.appendChild(cell);
          return valueEl;
        }
        addInventoryCell('OS', (n.os_name || '-') + ' (' + (n.architecture || '-') + ')');
        addInventoryCell('Platform', n.os_platform || '-');
        addInventoryCell('CPU', n.cpu_model || '-');
        addInventoryCell('Cores / Clock', (n.cpu_cores || '-') + ' cores @ ' + (n.cpu_clock || '-') + ' GHz');
        addInventoryCell('RAM Total', fmtMB(n.total_ram));
        addInventoryCell('Disk Total', fmtMB(n.total_disk));
        addInventoryCell('IP Address', n.ip_address || '-');
        addInventoryCell('MAC Address', n.mac_address || '-');
        var meshValue = addInventoryCell('MeshCentral Agent', '');
        var meshPill = document.createElement('span');
        meshPill.className = 'st-pill ' + (meshState === 'online' ? 'st-online' : 'st-offline');
        meshPill.textContent = meshLabel;
        meshValue.replaceChildren(meshPill);
      }

      var ab = q('modal-anomaly-status');
      if (ab && data.telemetry && data.telemetry.length) {
        var lt = data.telemetry[data.telemetry.length - 1];
        var flags = [];
        if (lt.cpu_percent > 90) flags.push('CPU ' + Number(lt.cpu_percent).toFixed(0) + '%');
        if (lt.ram_percent > 85) flags.push('RAM ' + Number(lt.ram_percent).toFixed(0) + '%');
        if (lt.disk_percent > 90) flags.push('Disk ' + Number(lt.disk_percent).toFixed(0) + '%');
        if (flags.length) { ab.textContent = 'âš  Anomali aktif: ' + flags.join(', '); ab.style.display = 'block'; }
        else ab.style.display = 'none';
      }

      window.EitssCharts && window.EitssCharts.initChart(nodeId, 'node-telemetry-chart', data.telemetry || []);
    }).catch(function (e) { console.error('[Devices] modal error', e); });
  }

  function closeNodeModal() {
    var m = q('modal-node'); if (m) m.style.display = 'none';
    if (modalNid !== null) window.EitssCharts && window.EitssCharts.destroyChart(modalNid);
    modalNid = null; modalData = null;
  }

  /* â”€â”€ device log history modal â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  /* Accepts a node object (from a card) or a node id (from the detail modal). */
  function openDeviceLog(nodeOrId) {
    var node = (nodeOrId && typeof nodeOrId === 'object') ? nodeOrId : null;
    if (!node) {
      node = allNodes.find(function (n) { return n.id === nodeOrId; }) ||
             (modalData && modalData.node && modalData.node.id === nodeOrId ? modalData.node : null) ||
             { id: nodeOrId };
    }
    if (!node || node.id == null) return;
    logNode = node;
    logEvents = [];

    var m = q('modal-device-log');
    if (!m) return;
    if (q('device-log-title'))
      q('device-log-title').textContent = 'Riwayat Log - ' + (node.hostname || 'Perangkat');
    if (q('device-log-subtitle'))
      q('device-log-subtitle').textContent =
        [node.ip_address, node.os_name || node.os_platform, node.group_name].filter(Boolean).join(' - ');
    if (q('device-log-feedback')) q('device-log-feedback').textContent = '';
    if (q('device-log-count')) q('device-log-count').textContent = '';
    if (q('device-log-body'))
      q('device-log-body').innerHTML = '<tr><td colspan="4" class="ph-loading">Memuat riwayat log...</td></tr>';
    m.style.display = 'flex';
    loadDeviceLog();
  }

  function closeDeviceLog() {
    var m = q('modal-device-log');
    if (m) m.style.display = 'none';
    logNode = null;
    logEvents = [];
  }

  function fmtLogTime(tsSec) {
    var d = new Date((tsSec || 0) * 1000);
    if (isNaN(d.getTime())) return '-';
    return d.toLocaleString('id-ID', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
  }

  function loadDeviceLog() {
    if (!logNode) return;
    var body = q('device-log-body');
    var fb = q('device-log-feedback');
    if (fb) fb.textContent = '';
    if (q('device-log-count')) q('device-log-count').textContent = '';
    if (body) body.innerHTML = '<tr><td colspan="4" class="ph-loading">Memuat riwayat log...</td></tr>';

    var type = q('device-log-type') ? q('device-log-type').value : 'all';
    var limit = q('device-log-limit') ? q('device-log-limit').value : '50';
    var url = '/api/events?nodeId=' + encodeURIComponent(logNode.id) +
              '&type=' + encodeURIComponent(type) +
              '&limit=' + encodeURIComponent(limit);

    fetch(url).then(function (r) {
      if (r.status === 401) { window.EitssApp && window.EitssApp.showLoginModal(); return null; }
      return r.json();
    }).then(function (data) {
      if (!logNode) return; /* modal was closed meanwhile */
      if (!data || !data.success) {
        if (fb) fb.textContent = 'Gagal memuat riwayat log.';
        if (body) body.innerHTML = '<tr><td colspan="4" class="device-log-empty">Gagal memuat riwayat log.</td></tr>';
        return;
      }
      logEvents = data.events || [];
      renderDeviceLog();
    }).catch(function (e) {
      console.error('[Devices] log load', e);
      if (fb) fb.textContent = 'Gagal memuat riwayat log. Periksa koneksi ke server.';
      if (body) body.innerHTML = '<tr><td colspan="4" class="device-log-empty">Gagal memuat riwayat log.</td></tr>';
    });
  }

  function renderDeviceLog() {
    var body = q('device-log-body');
    if (!body) return;
    if (q('device-log-count'))
      q('device-log-count').textContent = logEvents.length + ' entri';
    if (!logEvents.length) {
      body.innerHTML = '<tr><td colspan="4" class="device-log-empty">Belum ada riwayat log untuk perangkat ini.</td></tr>';
      return;
    }
    body.innerHTML = logEvents.map(function (ev) {
      var type = ev.event_type || '-';
      return '<tr>' +
        '<td class="device-log-time">' + escHtml(fmtLogTime(ev.created_at)) + '</td>' +
        '<td><span class="dlog-type t-' + escHtml(type) + '">' + escHtml(type) + '</span></td>' +
        '<td>' + escHtml(ev.description || '-') + '</td>' +
        '<td>' + escHtml(ev.username || 'System') + '</td>' +
      '</tr>';
    }).join('');
  }

  function exportDeviceLogCsv() {
    if (!logEvents.length) {
      var fb = q('device-log-feedback');
      if (fb) fb.textContent = 'Tidak ada data log untuk di-export.';
      return;
    }
    var header = 'id,event_type,description,created_at,node_hostname,group_name,username\n';
    var rows = logEvents.map(function (ev) {
      var ts = new Date((ev.created_at || 0) * 1000).toISOString();
      var desc = String(ev.description || '').replace(/"/g, '""');
      return [
        ev.id || '',
        '"' + (ev.event_type || '') + '"',
        '"' + desc + '"',
        '"' + ts + '"',
        '"' + (logNode.hostname || ev.node_hostname || '') + '"',
        '"' + (logNode.group_name || ev.group_name || '') + '"',
        '"' + (ev.username || '') + '"'
      ].join(',');
    }).join('\n');
    var blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'device-log-' + (logNode.hostname || logNode.id) + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  /* â”€â”€ camera share modal (browser getUserMedia) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  var cameraTargetDeviceId = null;

  function openCameraShareModal(deviceId, hostname) {
    cameraTargetDeviceId = deviceId;
    var m = q('modal-camera-share');
    if (!m) return;
    if (q('camera-share-title'))
      q('camera-share-title').textContent = 'Bagikan Kamera - ' + (hostname || 'Perangkat');
    if (q('camera-share-subtitle'))
      q('camera-share-subtitle').textContent = 'Kamera akan diambil dari browser ini dan dikirim ke ' + (hostname || '');
    if (q('camera-share-feedback')) q('camera-share-feedback').textContent = '';
    if (q('camera-share-status')) q('camera-share-status').textContent = '';
    var video = q('camera-share-video');
    var stream = cameraStreams[deviceId];
    if (video) {
      video.srcObject = stream || null;
    }
    var placeholder = q('camera-share-placeholder');
    if (placeholder) placeholder.style.display = stream ? 'none' : 'flex';
    q('btn-camera-start') && (q('btn-camera-start').style.display = stream ? 'none' : '');
    q('btn-camera-stop') && (q('btn-camera-stop').style.display = stream ? '' : 'none');
    q('btn-camera-send') && (q('btn-camera-send').style.display = stream ? '' : 'none');
    m.style.display = 'flex';
  }

  function closeCameraShareModal() {
    var m = q('modal-camera-share');
    if (m) m.style.display = 'none';
    if (q('camera-share-feedback')) q('camera-share-feedback').textContent = '';
    if (q('camera-share-status')) q('camera-share-status').textContent = '';
    var video = q('camera-share-video');
    if (video) video.srcObject = null;
    var placeholder = q('camera-share-placeholder');
    if (placeholder) placeholder.style.display = 'flex';
    cameraTargetDeviceId = null;
  }

  async function startCameraShare() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      var fb = q('camera-share-feedback');
      if (fb) fb.textContent = 'Browser ini tidak mendukung getUserMedia.';
      return;
    }
    try {
      var stream = await navigator.mediaDevices.getUserMedia({ video: true });
      var video = q('camera-share-video');
      if (video) video.srcObject = stream;
      cameraStreams[cameraTargetDeviceId] = stream;
      var placeholder = q('camera-share-placeholder');
      if (placeholder) placeholder.style.display = 'none';
      q('btn-camera-start') && (q('btn-camera-start').style.display = 'none');
      q('btn-camera-stop') && (q('btn-camera-stop').style.display = '');
      q('btn-camera-send') && (q('btn-camera-send').style.display = '');
      q('btn-camera-send') && (q('btn-camera-send').disabled = false);
      if (q('camera-share-status'))
        q('camera-share-status').textContent = 'Kamera aktif. Tekan "Kirim Frame ke Perangkat" untuk mulai menyisipkan frame.';
    } catch (err) {
      console.error('[Camera] getUserMedia error', err);
      var fb = q('camera-share-feedback');
      if (fb) fb.textContent = 'Tidak dapat mengakses kamera: ' + (err.message || 'izin ditolak.');
    }
  }

  function stopCameraShare() {
    var stream = cameraStreams[cameraTargetDeviceId];
    if (stream) {
      stream.getTracks().forEach(function (t) { t.stop(); });
      delete cameraStreams[cameraTargetDeviceId];
    }
    if (cameraIntervals[cameraTargetDeviceId]) {
      clearInterval(cameraIntervals[cameraTargetDeviceId]);
      delete cameraIntervals[cameraTargetDeviceId];
    }
    var video = q('camera-share-video');
    if (video) video.srcObject = null;
    var placeholder = q('camera-share-placeholder');
    if (placeholder) placeholder.style.display = 'flex';
    q('btn-camera-start') && (q('btn-camera-start').style.display = '');
    q('btn-camera-stop') && (q('btn-camera-stop').style.display = 'none');
    q('btn-camera-send') && (q('btn-camera-send').style.display = 'none');
    if (q('camera-share-status'))
      q('camera-share-status').textContent = 'Kamera dinonaktifkan.';
  }

  function sendCameraFrame() {
    if (!cameraTargetDeviceId) return;
    var video = q('camera-share-video');
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      var fb = q('camera-share-feedback');
      if (fb) fb.textContent = 'Video belum siap. Tunggu sampai kamera menyala dan frame tersedia.';
      return;
    }
    var canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    var ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0);
    var dataUrl = canvas.toDataURL('image/jpeg', 0.7);

    fetch('/api/devices/' + encodeURIComponent(cameraTargetDeviceId) + '/media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ media: { dataUrl: dataUrl, type: 'camera' } }),
    }).then(function (r) {
      if (r.status === 401) { window.EitssApp && window.EitssApp.showLoginModal(); return null; }
      return r.json();
    }).then(function (d) {
      if (d && d.success) {
        if (q('camera-share-status'))
          q('camera-share-status').textContent = 'Frame terkirim ke perangkat.';
      } else {
        if (q('camera-share-feedback'))
          q('camera-share-feedback').textContent = d && d.message ? d.message : 'Gagal mengirim frame.';
      }
    }).catch(function (e) {
      console.error('[Camera] send error', e);
      if (q('camera-share-feedback'))
        q('camera-share-feedback').textContent = 'Koneksi ke backend gagal.';
    });
  }

  function startCameraPeriodic(deviceId) {
    if (cameraIntervals[deviceId]) return;
    cameraIntervals[deviceId] = setInterval(function () {
      if (!cameraStreams[deviceId]) return;
      var video = document.createElement('video');
      // Use the stream directly via a hidden video element
      var stream = cameraStreams[deviceId];
      var v = document.createElement('video');
      v.srcObject = stream;
      v.play().catch(function () {});
      setTimeout(function () {
        if (v.readyState >= 2 && v.videoWidth && v.videoHeight) {
          var canvas = document.createElement('canvas');
          canvas.width = v.videoWidth;
          canvas.height = v.videoHeight;
          var ctx = canvas.getContext('2d');
          ctx.drawImage(v, 0, 0);
          var dataUrl = canvas.toDataURL('image/jpeg', 0.6);
          fetch('/api/devices/' + encodeURIComponent(deviceId) + '/media', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ media: { dataUrl: dataUrl, type: 'camera' } }),
          }).catch(function () { /* ignore periodic send errors */ });
        }
        v.srcObject = null;
      }, 300);
    }, CAMERA_SEND_INTERVAL_MS);
  }

  function stopCameraPeriodic(deviceId) {
    if (cameraIntervals[deviceId]) {
      clearInterval(cameraIntervals[deviceId]);
      delete cameraIntervals[deviceId];
    }
  }

  /* â”€â”€ agent command modal â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  function openAgentModal(gName) {
    var m = q('modal-agent-cmd'); if (!m) return;
    var url = window.location.origin;
    var key = 'YOUR_API_KEY';
    q('agent-cmd-group').textContent = gName;
    q('cmd-windows').textContent = 'set BACKEND_URL=' + url + ' && set API_KEY=' + key + ' && set GROUP_NAME=' + gName + ' && node agent\\agent.js';
    q('cmd-linux').textContent = 'BACKEND_URL=' + url + ' API_KEY=' + key + ' GROUP_NAME="' + gName + '" node agent/agent.js';
    q('cmd-android').textContent = 'BACKEND_URL=' + url + ' API_KEY=' + key + ' GROUP_NAME="' + gName + '" node agent/agent.js';
    m.style.display = 'flex';
  }

  /* â”€â”€ load â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  function applyDemoNodesIfActive() {
    if (!(window.EitssApp && window.EitssApp.isDemoMode && window.EitssApp.isDemoMode())) return false;
    var nodes = window.EitssApp.getDemoNodes ? window.EitssApp.getDemoNodes() : [];
    if (!Array.isArray(nodes) || !nodes.length) return false;
    allNodes = nodes;
    window._allNodes = allNodes;
    try { localStorage.setItem('eitss_nodes', JSON.stringify(allNodes)); } catch (e) {}
    renderDevices();
    return true;
  }

  function loadDevices() {
    try {
      if (devicesLoadController) devicesLoadController.abort();
      devicesLoadController = window.AbortController ? new AbortController() : null;
      var controller = devicesLoadController;
      fetch('/api/devices', controller ? { signal: controller.signal } : undefined).then(function (r) {
        if (r.status === 401) { window.EitssApp && window.EitssApp.showLoginModal(); return null; }
        return r.json();
      }).then(function (d) {
        if (controller && devicesLoadController !== controller) return;
        if (!d || !d.success || !Array.isArray(d.nodes)) {
          if (applyDemoNodesIfActive()) return;
          setDeviceMessage(q('devices-container'), 'Gagal memuat daftar perangkat.');
          return;
        }
        var pm = {};
        allNodes.forEach(function (n) { pm[n.id] = n; });
        allNodes = d.nodes.map(function (n) {
          var p = pm[n.id];
          return p ? Object.assign({}, n, { cpu_percent: p.cpu_percent, ram_percent: p.ram_percent, disk_percent: p.disk_percent }) : n;
        });
        window._allNodes = allNodes;
        try { localStorage.setItem('eitss_nodes', JSON.stringify(allNodes)); } catch (e) {}
        renderDevices();
      }).catch(function (e) {
        if (e && e.name === 'AbortError') return;
        if (applyDemoNodesIfActive()) return;
        console.error('[Devices] load error:', e);
        setDeviceMessage(q('devices-container'), 'Error memuat daftar perangkat.', 'ph-loading device-render-error');
      });
    } catch (e) {
      if (applyDemoNodesIfActive()) return;
      console.error('[Devices] loadDevices exception:', e);
      setDeviceMessage(q('devices-container'), 'Error memuat daftar perangkat.', 'ph-loading device-render-error');
    }
  }

  /* Connect Agent modal (multi-PC LAN onboarding) */
  async function openConnectAgentModal() {
    var m = q('modal-connect-agent');
    if (!m) return;
    var ipEl = q('connect-agent-ip');
    var cmdEl = q('connect-agent-cmd');
    var fb = q('connect-agent-feedback');
    if (ipEl) ipEl.textContent = 'memuat...';
    if (cmdEl) cmdEl.textContent = 'memuat...';
    if (fb) fb.textContent = '';
    m.style.display = 'flex';
    try {
      var r = await fetch('/api/server-info');
      var d = await r.json();
      if (d && d.ok) {
        var ip = d.primaryIp || '127.0.0.1';
        if (ipEl) ipEl.textContent = ip + ':' + d.port;
        if (cmdEl) cmdEl.textContent = d.agentCommand || ('node agent/agent.js --server=http://' + ip + ':3000');
      } else {
        if (fb) fb.textContent = 'Gagal memuat info server.';
      }
    } catch (e) {
      if (fb) fb.textContent = 'Gagal terhubung ke /api/server-info.';
    }
  }

  /* ── toolbar & group detail wiring ───────────────────── */
  function initToolbar() {
    /* Real frames win over SIMULASI while fresh; once stale, lab cards fall back. */
    setInterval(function () {
      if (!autoOn) return;
      allNodes.forEach(function (node) {
        if (!isSimulatedLabNode(node)) return;
        var frame = mediaFrames[node.id];
        if (frame && !isFreshFrame(frame)) {
          delete mediaFrames[node.id];
          syncNodeCardById(node);
        }
      });
    }, 3000);

    q('device-filter') && q('device-filter').addEventListener('input', renderDevices);
    q('device-sort') && q('device-sort').addEventListener('change', renderDevices);

    q('btn-filter-clear') && q('btn-filter-clear').addEventListener('click', function () {
      var f = q('device-filter'); if (f) { f.value = ''; renderDevices(); }
    });

    q('device-size') && q('device-size').addEventListener('change', function (e) {
      var c = q('devices-container'); if (!c) return;
      c.classList.remove('size-small', 'size-medium', 'size-large');
      c.classList.add('size-' + e.target.value);
    });

    document.querySelectorAll('.vsw-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.vsw-btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        var c = q('devices-container'); if (!c) return;
        c.classList.remove('view-grid', 'view-list', 'view-compact', 'view-detailed');
        c.classList.add('view-' + btn.dataset.view);
      });
    });

    q('btn-connect-all') && q('btn-connect-all').addEventListener('click', function () {
      discAll = false;
      autoOn = true;
      if (q('cb-auto')) q('cb-auto').checked = true;
      allNodes.forEach(function (n) {
        if (n.status === 'online') {
          deviceViewMode[n.id] = 'screen';
          syncNodeCardById(n);
          if (!mediaFrames[n.id]) {
            pollScreenFrame(n.id);
          }
        }
      });
      loadDevices();
    });
    q('btn-disconnect-all') && q('btn-disconnect-all').addEventListener('click', function () {
      discAll = true;
      deviceViewMode = {};
      Object.keys(cameraStreams).forEach(function (id) {
        var stream = cameraStreams[id];
        if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
      });
      cameraStreams = {};
      Object.keys(cameraIntervals).forEach(function (id) {
        clearInterval(cameraIntervals[id]);
      });
      cameraIntervals = {};
      allNodes.forEach(syncNodeCardById);
      updateSummary();
    });

    q('btn-connect-agent') && q('btn-connect-agent').addEventListener('click', openConnectAgentModal);
    q('btn-close-connect-agent') && q('btn-close-connect-agent').addEventListener('click', function () {
      var m = q('modal-connect-agent'); if (m) m.style.display = 'none';
    });
    q('btn-close-connect-agent2') && q('btn-close-connect-agent2').addEventListener('click', function () {
      var m = q('modal-connect-agent'); if (m) m.style.display = 'none';
    });
    q('modal-connect-agent') && q('modal-connect-agent').addEventListener('click', function (e) {
      if (e.target === e.currentTarget) {
        var m = q('modal-connect-agent'); if (m) m.style.display = 'none';
      }
    });
    q('cb-auto') && q('cb-auto').addEventListener('change', function (e) { autoOn = e.target.checked; });

    q('btn-scroll-top') && q('btn-scroll-top').addEventListener('click', function () {
      var mc = q('main-content');
      if (mc) mc.scrollTo({ top: 0, behavior: 'smooth' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    q('btn-close-node-modal') && q('btn-close-node-modal').addEventListener('click', closeNodeModal);
    q('btn-close-node-footer') && q('btn-close-node-footer').addEventListener('click', closeNodeModal);
    q('modal-node') && q('modal-node').addEventListener('click', function (e) { if (e.target === e.currentTarget) closeNodeModal(); });

    // Device log history modal
    q('btn-node-log') && q('btn-node-log').addEventListener('click', function () {
      if (modalNid !== null) openDeviceLog(modalNid);
    });
    q('btn-close-device-log') && q('btn-close-device-log').addEventListener('click', closeDeviceLog);
    q('btn-close-device-log2') && q('btn-close-device-log2').addEventListener('click', closeDeviceLog);
    q('modal-device-log') && q('modal-device-log').addEventListener('click', function (e) {
      if (e.target === e.currentTarget) closeDeviceLog();
    });
    q('device-log-type') && q('device-log-type').addEventListener('change', loadDeviceLog);
    q('device-log-limit') && q('device-log-limit').addEventListener('change', loadDeviceLog);
    q('btn-device-log-export') && q('btn-device-log-export').addEventListener('click', exportDeviceLogCsv);

    // Camera share modal
    q('btn-camera-start') && q('btn-camera-start').addEventListener('click', startCameraShare);
    q('btn-camera-stop') && q('btn-camera-stop').addEventListener('click', stopCameraShare);
    q('btn-camera-send') && q('btn-camera-send').addEventListener('click', sendCameraFrame);
    q('btn-close-camera-share') && q('btn-close-camera-share').addEventListener('click', closeCameraShareModal);
    q('btn-close-camera-share2') && q('btn-close-camera-share2').addEventListener('click', closeCameraShareModal);
    q('modal-camera-share') && q('modal-camera-share').addEventListener('click', function (e) {
      if (e.target === e.currentTarget) closeCameraShareModal();
    });

    // Media frame SSE ditangani lewat app.js (satu koneksi SSE global).

    q('btn-close-agent-cmd') && q('btn-close-agent-cmd').addEventListener('click', function () { q('modal-agent-cmd').style.display = 'none'; });
    q('btn-close-agent-cmd2') && q('btn-close-agent-cmd2').addEventListener('click', function () { q('modal-agent-cmd').style.display = 'none'; });

    q('btn-export-node-json') && q('btn-export-node-json').addEventListener('click', function () {
      if (!modalData) return;
      var blob = new Blob([JSON.stringify(modalData, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = (modalData.node && modalData.node.hostname || 'device') + '.json';
      a.click(); URL.revokeObjectURL(url);
    });

    // Group detail tabs & back buttons
    document.querySelectorAll('.gd-tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        document.querySelectorAll('.gd-tab').forEach(function (t) { t.classList.remove('active'); });
        document.querySelectorAll('.gd-panel').forEach(function (p) { p.classList.remove('active'); });
        tab.classList.add('active');
        var panel = q('gd-panel-' + tab.dataset.gdtab);
        if (panel) panel.classList.add('active');
        if (activeGroupName) renderGroupDetail(activeGroupName);
      });
    });

    q('btn-gd-back-general') && q('btn-gd-back-general').addEventListener('click', closeGroupDetail);
    q('btn-gd-back-summary') && q('btn-gd-back-summary').addEventListener('click', closeGroupDetail);
    q('btn-gd-add-agent') && q('btn-gd-add-agent').addEventListener('click', function () {
      if (activeGroupName) openAgentModal(activeGroupName);
    });
    q('btn-gd-invite') && q('btn-gd-invite').addEventListener('click', function () {
      if (activeGroupName) openAgentModal(activeGroupName);
    });

    // MeshCentral Sync button
    q('btn-mesh-sync') && q('btn-mesh-sync').addEventListener('click', async function () {
      var btn = q('btn-mesh-sync');
      var orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Syncing...';
      try {
        var r = await fetch('/api/devices/mesh-sync');
        var d = await r.json();
        if (r.ok && d.success) {
          btn.textContent = 'Synced (' + d.summary.total + ')';
          loadDevices();
        } else {
          btn.textContent = 'Sync Failed';
          console.warn('[MeshSync]', d.message || 'Failed');
        }
      } catch (e) {
        btn.textContent = 'Sync Error';
      } finally {
        setTimeout(function () { btn.textContent = orig; btn.disabled = false; }, 2200);
      }
    });

    // MeshCentral Remote Action buttons in Node Detail Modal
    async function triggerRemoteAction(action) {
      if (!modalNid) return;
      var remoteWindow = window.open('about:blank', '_blank');
      if (remoteWindow) remoteWindow.opener = null;
      var fb = q('modal-remote-feedback');
      if (fb) { fb.textContent = 'Membuka sesi ' + action + '...'; fb.className = 'set-feedback'; }
      try {
        var r = await fetch('/api/devices/' + modalNid + '/remote-action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: action }),
        });
        var d = await r.json();
        if (r.ok && d.success && d.result && d.result.sessionUrl && remoteWindow) {
          remoteWindow.location.replace(d.result.sessionUrl);
          if (fb) { fb.textContent = d.result.message || 'Sesi MeshCentral dibuka.'; fb.className = 'set-feedback success'; }
        } else {
          if (remoteWindow) remoteWindow.close();
          if (fb) {
            fb.textContent = d.message || (d.result && d.result.sessionUrl
              ? 'Browser memblokir tab baru. Izinkan pop-up lalu coba lagi.'
              : 'Gagal menjalankan aksi.');
            fb.className = 'set-feedback error';
          }
        }
      } catch (err) {
        if (remoteWindow) remoteWindow.close();
        if (fb) { fb.textContent = 'Koneksi ke backend gagal.'; fb.className = 'set-feedback error'; }
      }
    }
    q('btn-remote-terminal') && q('btn-remote-terminal').addEventListener('click', function () { triggerRemoteAction('terminal'); });
    q('btn-remote-desktop') && q('btn-remote-desktop').addEventListener('click', function () { triggerRemoteAction('desktop'); });
    q('btn-remote-files') && q('btn-remote-files').addEventListener('click', function () { triggerRemoteAction('files'); });
  }

  window.EitssDevices = {
    init: function () {
      if (devicesInitialized) return;
      devicesInitialized = true;
      try { initToolbar(); } catch (e) { console.error('[Devices] initToolbar error:', e); }
      try { loadDevices(); } catch (e) { console.error('[Devices] loadDevices error:', e); }
    },
    loadDevices: loadDevices,
    openNodeModal: openNodeModal,
    openDeviceLog: openDeviceLog,
    openGroupDetail: openGroupDetail,
    handleInitialState: function (nodes) {
      if (!Array.isArray(nodes)) return;
      allNodes = nodes;
      window._allNodes = allNodes;
      try { localStorage.setItem('eitss_nodes', JSON.stringify(nodes)); } catch (e) {}
      renderDevices();
    },
    handleNodeUpdate: function (upd) {
      if (!autoOn || !upd) return;
      var updated = applyNodeUpdate(upd);
      if (updated && String(modalNid) === String(updated.id)) {
        window.EitssCharts && window.EitssCharts.updateChart(updated.id, updated);
      }
    },
    handleNodeOffline: function (n) {
      if (!autoOn || !n || n.id == null) return;
      delete mediaFrames[n.id];
      delete deviceViewMode[n.id];
      stopCameraPeriodic(n.id);
      var stream = cameraStreams[n.id];
      if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); delete cameraStreams[n.id]; }
      applyNodeUpdate(Object.assign({}, n, {
        status: 'offline',
        media_enabled: false,
        remote_control_enabled: false,
      }));
    },
    handleMediaFrame: function (d) {
      if (!d || !d.deviceId || !isSafeFrameUrl(d.dataUrl)) return;
      mediaFrames[d.deviceId] = {
        dataUrl: d.dataUrl,
        type: d.type || 'screen',
        updatedAt: frameTimestampMs(d.updatedAt) || Date.now(),
        source: d.source || 'agent',
        width: d.width == null ? null : d.width,
        height: d.height == null ? null : d.height,
        remoteControlEnabled: d.remoteControlEnabled === true,
      };
      onMediaFrameReceived(d.deviceId);
      if (window.EitssDeviceDetail) window.EitssDeviceDetail.onSseMediaFrame(d.deviceId, d.dataUrl, d);
    },
    /* ---- MeshCentral Status Handler ---- */
    meshCentralStatus: null,
    onMeshCentralStatus: function (data) {
      if (!data || !data.nodes) return;
      const statusText = data.mesh_connected
        ? 'Connected'
        : 'Offline (Fallback Simulasi)';
      const statusClass = data.mesh_connected ? 'online' : 'offline';
      const html = `<span class="status-${statusClass}">${statusText}</span>`;
      const el = q('meshcentral-status-text');
      if (el) el.innerHTML = html;
      this.meshCentralStatus = data;
      updateMeshCentralButtonState(data.mesh_connected);
    },
    getMeshCentralStatus: function () {
      return this.meshCentralStatus;
    },
    /**
     * Update tombol sync dan indikator status MeshCentral.
     */
    updateMeshCentralButtonState: function (connected) {
      const btn = q('btn-mesh-sync');
      if (btn) {
        btn.disabled = !connected;
        btn.title = connected ? 'MeshCentral terhubung' : 'MeshCenter offline - menggunakan simulasi';
      }
      const statusEl = q('meshcentral-status-text');
      if (statusEl) {
        statusEl.textContent = connected ? 'Connected' : 'Offline (Fallback Simulasi)';
      }
    },
    /* ---------- End MeshCentral Status Handler ---------- */
    getMediaFrame: function (deviceId) {
      return mediaFrames[deviceId] || null;
    },
    isFreshMediaFrame: function (deviceId) {
      return isFreshFrame(mediaFrames[deviceId]);
    },
    openCameraShareModal: openCameraShareModal,
    openConnectAgentModal: openConnectAgentModal,
    loadFromCache: function () {
      try {
        var s = localStorage.getItem('eitss_nodes');
        if (!s) return false;
        var cachedNodes = JSON.parse(s);
        if (!Array.isArray(cachedNodes)) return false;
        allNodes = cachedNodes;
        window._allNodes = allNodes;
        renderDevices();
        return true;
      } catch (e) {}
      return false;
    },
  };

  /* Page unload: stop camera streams */
  window.addEventListener('beforeunload', function () {
    Object.keys(cameraStreams).forEach(function (id) {
      var stream = cameraStreams[id];
      if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
    });
    cameraStreams = {};
    Object.keys(cameraIntervals).forEach(function (id) {
      clearInterval(cameraIntervals[id]);
    });
    cameraIntervals = {};
    if (window._mediaSse) {
      try { window._mediaSse.close(); } catch (e) {}
    }
  });
})();




