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

  /* â”€â”€ live media (screen / camera) state â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  var mediaFrames = {};     // { [deviceId]: { dataUrl, type, updatedAt, source } }
  var deviceViewMode = {};  // { [deviceId]: 'telemetry' | 'screen' | 'camera' }
  var cameraStreams = {};   // { [deviceId]: MediaStream }
  var cameraIntervals = {}; // { [deviceId]: intervalId }
  var CAMERA_SEND_INTERVAL_MS = 3000;

  /* â”€â”€ helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  function q(id) { return document.getElementById(id); }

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
  function onMediaFrameReceived(deviceId) {
    var frame = mediaFrames[deviceId];
    if (!frame || !frame.dataUrl) return;
    var imgEl = document.getElementById('nc-screen-img-' + deviceId);
    if (imgEl) {
      imgEl.src = frame.dataUrl;
    }
  }

  function pollScreenFrame(deviceId) {
    if (!deviceId) return;
    fetch('/api/devices/' + encodeURIComponent(deviceId) + '/media')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (d && d.success && d.frame && d.frame.dataUrl) {
          mediaFrames[deviceId] = {
            dataUrl: d.frame.dataUrl,
            type: d.frame.type || 'screen',
            updatedAt: d.frame.updatedAt ? d.frame.updatedAt * 1000 : Date.now(),
            source: d.frame.source || 'agent',
          };
          renderDevices();
        }
      })
      .catch(function (err) {
        console.warn('[Devices] pollScreenFrame error:', err);
      });
  }

  function setupMediaSSE() {
    if (!window.EventSource) return;
    if (window._mediaSse) return;
    var sse = new EventSource('/api/stream');
    window._mediaSse = sse;
    sse.addEventListener('media_frame', function (ev) {
      try {
        var d = JSON.parse(ev.data);
        if (d && d.deviceId) {
          mediaFrames[d.deviceId] = {
            dataUrl: d.dataUrl,
            type: d.type,
            updatedAt: d.updatedAt ? d.updatedAt * 1000 : Date.now(),
            source: d.source || 'agent',
          };
          /* Update img directly — no full re-render, no flicker */
          onMediaFrameReceived(d.deviceId);
          if (window.EitssDeviceDetail) window.EitssDeviceDetail.onSseMediaFrame(d.deviceId, d.dataUrl);
          /* Only do a full re-render if this device is in screen mode and
             we just got the FIRST frame (card may still show waiting state) */
          var imgEl = document.getElementById('nc-screen-img-' + d.deviceId);
          var waitEl = document.getElementById('nc-screen-wait-' + d.deviceId);
          if (waitEl || !imgEl) {
            renderDevices();
          }
        }
      } catch (e) {
        console.error('[Devices] media_frame parse error', e);
      }
    });
    sse.onerror = function () {
      sse.close();
      window._mediaSse = null;
    };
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
  function renderDevices() {
    try {
      var container = q('devices-container');
      if (!container) return;
      updateSummary();
      var nodes = getVisible();

    if (!nodes.length) {
      container.innerHTML = '<div class="ph-loading">Tidak ada perangkat yang cocok.</div>';
      return;
    }

    var groups = [];
    var gmap = {};
    nodes.forEach(function (n) {
      var g = n.group_name || 'Ungrouped';
      if (!gmap[g]) { gmap[g] = []; groups.push(g); }
      gmap[g].push(n);
    });

    container.innerHTML = '';
    groups.forEach(function (gName) {
      var gNodes = gmap[gName];
      var col = collapsed[gName] || false;

      var blk = document.createElement('div');
      blk.className = 'grp-block' + (col ? ' collapsed' : '');

      // Header row: arrow (collapse) + clickable group name (opens Group Detail) + node count
      var row = document.createElement('div');
      row.className = 'grp-row';
      row.innerHTML =
        '<div class="grp-name-wrap">' +
          '<span class="grp-arrow" title="Collapse/Expand">' + (col ? '&#9656;' : '&#9662;') + '</span>' +
          '<button type="button" class="grp-title-btn" title="Buka detail grup ' + gName + '">' + gName + '</button>' +
        '</div>' +
        '<span class="grp-node-count">' + gNodes.length + ' nodes</span>';

      row.querySelector('.grp-arrow').addEventListener('click', function (e) {
        e.stopPropagation();
        collapsed[gName] = !collapsed[gName];
        renderDevices();
      });

      row.querySelector('.grp-title-btn').addEventListener('click', function (e) {
        e.stopPropagation();
        openGroupDetail(gName);
      });

      // Cards grid / list
      var cards = document.createElement('div');
      cards.className = 'grp-cards';

      gNodes.forEach(function (node) {
        var isOnline = !discAll && node.status === 'online';
        var card = document.createElement('div');
        card.className = 'node-card' + (!isOnline ? ' disconnected' : '');
        card.dataset.nodeId = node.id;

        var screenHtml = isOnline
          ? '<div class="nc-live-top"><span>â— ONLINE</span><span>' + (node.ip_address || '-') + '</span></div>' +
            '<div class="nc-live-info">' +
              '<div>OS : ' + (node.os_name || node.os_platform || '-') + '</div>' +
              '<div>CPU: ' + (node.cpu_model ? node.cpu_model.slice(0, 26) : '-') + '</div>' +
            '</div>' +
            '<div class="nc-live-metrics">' +
              '<div class="nc-live-chip">CPU ' + pct(node.cpu_percent) + '</div>' +
              '<div class="nc-live-chip">RAM ' + pct(node.ram_percent) + '</div>' +
              '<div class="nc-live-chip">DSK ' + pct(node.disk_percent) + '</div>' +
            '</div>'
          : '<div class="nc-disconnected-txt">Disconnected</div>';

        var mcBadge = node.source === 'meshcentral'
          ? '<span class="nc-mc-badge" title="MeshCentral Agent">MC</span>'
          : '';

        var viewMode = deviceViewMode[node.id] || 'telemetry';
        var frame = mediaFrames[node.id] || null;
        var hasFrame = frame && frame.dataUrl;
        var isScreenCamActive = (viewMode === 'screen' || viewMode === 'camera') && hasFrame;
        var isWaitingScreen = (viewMode === 'screen' || viewMode === 'camera') && !hasFrame;

        var screenHtml = isOnline && isScreenCamActive
          ? '<img id="nc-screen-img-' + node.id + '" src="' + escHtml(frame.dataUrl) + '" class="nc-live-img" alt="Live ' + viewMode + '" title="' + viewMode + '">'
          : (isOnline && isWaitingScreen
            ? '<div id="nc-screen-wait-' + node.id + '" class="nc-disconnected-txt">Menunggu stream layar...</div>'
            : (isOnline
              ? '<div class="nc-live-top"><span>&#9679; ONLINE</span><span>' + (node.ip_address || '-') + '</span></div>' +
                '<div class="nc-live-info">' +
                  '<div>OS : ' + (node.os_name || node.os_platform || '-') + '</div>' +
                  '<div>CPU: ' + (node.cpu_model ? node.cpu_model.slice(0, 26) : '-') + '</div>' +
                '</div>' +
                '<div class="nc-live-metrics">' +
                  '<div class="nc-live-chip">CPU ' + pct(node.cpu_percent) + '</div>' +
                  '<div class="nc-live-chip">RAM ' + pct(node.ram_percent) + '</div>' +
                  '<div class="nc-live-chip">DSK ' + pct(node.disk_percent) + '</div>' +
                '</div>'
              : '<div class="nc-disconnected-txt">Disconnected</div>'));

        var viewToggleHtml = isOnline
          ? '<div class="nc-view-toggle" role="group" aria-label="Tampilan perangkat ' + node.hostname + '">' +
            '<button type="button" class="nc-view-btn' + (viewMode === 'telemetry' ? ' active' : '') + '" data-mode="telemetry" title="Telemetri">T</button>' +
            '<button type="button" class="nc-view-btn' + (viewMode === 'screen' ? ' active' : '') + '" data-mode="screen" title="Tampilan Layar">' +
              '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/></svg>' +
            '</button>' +
            '<button type="button" class="nc-view-btn' + (viewMode === 'camera' ? ' active' : '') + '" data-mode="camera" title="Bagikan Kamera">' +
              '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="7 9 10 12 7 15"/></svg>' +
            '</button>' +
          '</div>'
          : '';

        card.innerHTML =
          '<div class="nc-top">' +
            '<div class="nc-left">' +
              '<span class="nc-os-icon">' + osIconSvg(node.os_platform, node.os_name) + '</span>' +
              '<span class="nc-host" title="' + node.hostname + '">' + node.hostname + '</span>' +
            '</div>' +
            '<span style="display:inline-flex;align-items:center;gap:4px">' +
              mcBadge +
              '<span class="nc-dot ' + (isOnline ? 'online' : 'offline') + '" title="' + (isOnline ? 'online' : 'offline') + '"></span>' +
              viewToggleHtml +
            '</span>' +
          '</div>' +
          '<div class="nc-screen">' + screenHtml + '</div>' +
          '<div class="nc-list-os">' + (node.os_name || node.os_platform || '-') + '</div>' +
          '<div class="nc-list-status">' + (isOnline ? 'Powered' : 'Offline') + '</div>' +
          '<div class="nc-actions">' +
            '<button type="button" class="nc-log-btn" title="Riwayat log ' + escHtml(node.hostname || '') + '">Log</button>' +
          '</div>';

        card.addEventListener('click', function () {
          if (window.EitssDeviceDetail) { window.EitssDeviceDetail.open(node.id); }
          else { openNodeModal(node.id); }
        });
        card.querySelector('.nc-log-btn').addEventListener('click', function (e) {
          e.stopPropagation();
          openDeviceLog(node);
        });

        /* View toggle buttons */
        (function(nodeObj, cardEl) {
          cardEl.querySelectorAll('.nc-view-btn').forEach(function (btn) {
            btn.addEventListener('click', function (e) {
              e.stopPropagation();
              var mode = btn.dataset.mode;
              deviceViewMode[nodeObj.id] = mode;
              if (mode === 'screen') {
                /* Activate screen mode: re-render immediately, then poll if no frame yet */
                renderDevices();
                if (!mediaFrames[nodeObj.id]) {
                  pollScreenFrame(nodeObj.id);
                }
              } else if (mode === 'camera') {
                if (!mediaFrames[nodeObj.id] || mediaFrames[nodeObj.id].type !== 'camera') {
                  openCameraShareModal(nodeObj.id, nodeObj.hostname);
                } else {
                  renderDevices();
                }
              } else {
                renderDevices();
              }
            });
          });
        })(node, card);
        cards.appendChild(card);
      });

      // Footer links BELOW cards: MeshCmd & Router
      var links = document.createElement('div');
      links.className = 'grp-links';
      links.innerHTML =
        '<button type="button" class="grp-link grp-meshcmd">MeshCmd</button>' +
        '<button type="button" class="grp-link grp-router">Router</button>';

      links.querySelector('.grp-meshcmd').addEventListener('click', function () {
        openAgentModal(gName);
      });
      links.querySelector('.grp-router').addEventListener('click', function () {
        openGroupDetail(gName);
      });

      blk.appendChild(row);
      blk.appendChild(cards);
      blk.appendChild(links);
      container.appendChild(blk);
    });

    // If group detail is open, refresh it too
    if (activeGroupName) {
      renderGroupDetail(activeGroupName);
    }
    } catch (e) {
      console.error('[Devices] renderDevices error:', e);
      var container = q('devices-container');
      if (container) container.innerHTML = '<div class="ph-loading" style="color:#dc2626;font-weight:700">Error renderDevices: ' + (e && e.message ? e.message : String(e)) + '</div>';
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
        var isOnline = !discAll && node.status === 'online';
        row.innerHTML =
          '<span style="display:inline-flex;align-items:center;gap:6px">' +
            '<span class="nc-os-icon">' + osIconSvg(node.os_platform, node.os_name) + '</span>' +
            '<span>' + node.hostname + '</span>' +
          '</span>' +
          '<span>' + (node.os_name || node.os_platform || '-') + '</span>' +
          '<span class="gd-status-right">' + (isOnline ? 'Powered' : 'Offline') + '</span>';
        row.addEventListener('click', function () { openNodeModal(node.id); });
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
    q('modal-node-inventory').innerHTML = '<div class="ph-loading">Memuat...</div>';

    fetch('/api/devices/' + nodeId).then(function (r) {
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

      q('modal-node-inventory').innerHTML =
        '<div class="inv-cell"><div class="inv-lbl">OS</div><div class="inv-val">' + (n.os_name || '-') + ' (' + (n.architecture || '-') + ')</div></div>' +
        '<div class="inv-cell"><div class="inv-lbl">Platform</div><div class="inv-val">' + (n.os_platform || '-') + '</div></div>' +
        '<div class="inv-cell"><div class="inv-lbl">CPU</div><div class="inv-val">' + (n.cpu_model || '-') + '</div></div>' +
        '<div class="inv-cell"><div class="inv-lbl">Cores / Clock</div><div class="inv-val">' + (n.cpu_cores || '-') + ' cores @ ' + (n.cpu_clock || '-') + ' GHz</div></div>' +
        '<div class="inv-cell"><div class="inv-lbl">RAM Total</div><div class="inv-val">' + fmtMB(n.total_ram) + '</div></div>' +
        '<div class="inv-cell"><div class="inv-lbl">Disk Total</div><div class="inv-val">' + fmtMB(n.total_disk) + '</div></div>' +
        '<div class="inv-cell"><div class="inv-lbl">IP Address</div><div class="inv-val">' + (n.ip_address || '-') + '</div></div>' +
        '<div class="inv-cell"><div class="inv-lbl">MAC Address</div><div class="inv-val">' + (n.mac_address || '-') + '</div></div>' +
        '<div class="inv-cell"><div class="inv-lbl">MeshCentral Agent</div><div class="inv-val"><span class="st-pill ' + (meshState === 'online' ? 'st-online' : 'st-offline') + '">' + meshLabel + '</span></div></div>';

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
  function loadDevices() {
    try {
      fetch('/api/devices').then(function (r) {
        if (r.status === 401) { window.EitssApp && window.EitssApp.showLoginModal(); return null; }
        return r.json();
      }).then(function (d) {
        if (!d || !d.success || !Array.isArray(d.nodes)) {
          if (q('devices-container')) q('devices-container').innerHTML = '<div class="ph-loading">Gagal memuat daftar perangkat.</div>';
          return;
        }
        var pm = {};
        allNodes.forEach(function (n) { pm[n.id] = n; });
        allNodes = d.nodes.map(function (n) {
          var p = pm[n.id];
          return p ? Object.assign({}, n, { cpu_percent: p.cpu_percent, ram_percent: p.ram_percent, disk_percent: p.disk_percent }) : n;
        });
        try { localStorage.setItem('eitss_nodes', JSON.stringify(allNodes)); } catch (e) {}
        renderDevices();
      }).catch(function (e) { console.error('[Devices] load error:', e); if (q('devices-container')) q('devices-container').innerHTML = '<div class="ph-loading" style="color:#dc2626;font-weight:700">Error memuat daftar perangkat: ' + (e && e.message ? e.message : String(e)) + '</div>'; });
    } catch (e) {
      console.error('[Devices] loadDevices exception:', e);
      if (q('devices-container')) q('devices-container').innerHTML = '<div class="ph-loading" style="color:#dc2626;font-weight:700">Error loadDevices: ' + (e && e.message ? e.message : String(e)) + '</div>';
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
          if (!mediaFrames[n.id]) {
            pollScreenFrame(n.id);
          }
        }
      });
      renderDevices();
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
      renderDevices();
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
      try { localStorage.setItem('eitss_nodes', JSON.stringify(nodes)); } catch (e) {}
      renderDevices();
    },
    handleNodeUpdate: function (upd) {
      if (!autoOn || !upd) return;
      var idx = allNodes.findIndex(function (n) { return n.id === upd.id; });
      if (idx >= 0) allNodes[idx] = Object.assign({}, allNodes[idx], upd);
      else allNodes.push(upd);
      renderDevices();
      if (modalNid === upd.id) window.EitssCharts && window.EitssCharts.updateChart(upd.id, upd);
    },
    handleNodeOffline: function (n) {
      if (!autoOn || !n) return;
      var idx = allNodes.findIndex(function (x) { return x.id === n.id; });
      if (idx >= 0) {
        allNodes[idx].status = 'offline';
        delete mediaFrames[n.id];
        delete deviceViewMode[n.id];
        stopCameraPeriodic(n.id);
        var stream = cameraStreams[n.id];
        if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); delete cameraStreams[n.id]; }
        renderDevices();
      }
    },
    handleMediaFrame: function (d) {
      if (!d || !d.deviceId || !d.dataUrl) return;
      mediaFrames[d.deviceId] = {
        dataUrl: d.dataUrl,
        type: d.type || 'screen',
        updatedAt: d.updatedAt ? d.updatedAt * 1000 : Date.now(),
        source: d.source || 'agent',
      };
      onMediaFrameReceived(d.deviceId);
      if (window.EitssDeviceDetail) window.EitssDeviceDetail.onSseMediaFrame(d.deviceId, d.dataUrl);
      var imgEl = document.getElementById('nc-screen-img-' + d.deviceId);
      var waitEl = document.getElementById('nc-screen-wait-' + d.deviceId);
      if (waitEl || !imgEl) renderDevices();
    },
    getMediaFrame: function (deviceId) {
      return mediaFrames[deviceId] || null;
    },
    openCameraShareModal: openCameraShareModal,
    openConnectAgentModal: openConnectAgentModal,
    loadFromCache: function () {
      try { var s = localStorage.getItem('eitss_nodes'); if (s) { allNodes = JSON.parse(s); renderDevices(); return true; } } catch (e) {}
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




