(function () {
  'use strict';

  var currentEvents = [];
  var eventsRequestId = 0;
  var eventsRequestController = null;
  var initialized = false;
  var feedbackTimer = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function eventIconSvg(type, desc) {
    var d = (desc || '').toLowerCase();
    if (type === 'anomaly') {
      return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
    }
    if (d.includes('login') || d.includes('account') || d.includes('password') || d.includes('email')) {
      return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
    }
    if (type === 'group_change' || d.includes('command') || d.includes('agent')) {
      return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>';
    }
    // Default monitor icon (device power / recovery / resource)
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>';
  }

  function setEventsFeedback(msg, kind) {
    var el = document.getElementById('events-feedback');
    if (!el) return;
    clearTimeout(feedbackTimer);
    el.textContent = msg || '';
    el.className = 'ev-feedback' + (kind ? ' ' + kind : '');
    if (!msg) {
      el.style.display = 'none';
      return;
    }
    el.style.display = 'block';
    feedbackTimer = setTimeout(function () {
      el.style.display = 'none';
      el.textContent = '';
    }, 3500);
  }

  function isDemoMode() {
    return !!(window.EitssApp && window.EitssApp.isDemoMode && window.EitssApp.isDemoMode());
  }

  function readCachedEvents() {
    try {
      var raw = localStorage.getItem('eitss_events');
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function buildDemoEvents() {
    var nodes = [];
    if (window.EitssApp && window.EitssApp.getDemoNodes) {
      try { nodes = window.EitssApp.getDemoNodes() || []; } catch (e) { nodes = []; }
    }
    var now = Math.floor(Date.now() / 1000);
    var list = [];
    nodes.forEach(function (n, i) {
      if (n.status === 'offline') {
        list.push({
          id: 'demo-off-' + (i + 1),
          event_type: 'offline',
          description: 'Device Offline: ' + n.hostname + ' tidak merespons lebih dari 90 detik',
          created_at: now - 900 - i * 1200,
          node_hostname: n.hostname,
          group_name: n.group_name,
          username: 'System'
        });
      } else {
        list.push({
          id: 'demo-on-' + (i + 1),
          event_type: 'powered_on',
          description: 'Device Powered On: ' + n.hostname,
          created_at: now - 600 - i * 900,
          node_hostname: n.hostname,
          group_name: n.group_name,
          username: 'Asisten1'
        });
      }
    });
    if (nodes.length) {
      var first = nodes[0];
      var second = nodes[1] || first;
      list.push({
        id: 'demo-anomaly-1',
        event_type: 'anomaly',
        description: 'CPU anomaly on ' + first.hostname + ': 96.2% > threshold 90%',
        created_at: now - 420,
        node_hostname: first.hostname,
        group_name: first.group_name,
        username: 'System'
      });
      list.push({
        id: 'demo-recovery-1',
        event_type: 'recovery',
        description: 'CPU recovered on ' + second.hostname + ': 48.5% <= threshold 90%',
        created_at: now - 300,
        node_hostname: second.hostname,
        group_name: second.group_name,
        username: 'System'
      });
    }
    list.push({
      id: 'demo-group-1',
      event_type: 'group_change',
      description: 'Device group updated',
      created_at: now - 240,
      node_hostname: null,
      group_name: 'LAB-404',
      username: 'Asisten1'
    });
    return list.sort(function (a, b) { return (b.created_at || 0) - (a.created_at || 0); });
  }

  function getFallbackEvents(type, limit) {
    var list = readCachedEvents();
    if (!list.length && isDemoMode()) list = buildDemoEvents();
    if (type && type !== 'all') {
      list = list.filter(function (ev) { return ev.event_type === type; });
    }
    return list.slice(0, limit);
  }

  function loadEvents() {
    var type = document.getElementById('events-type-filter')
      ? document.getElementById('events-type-filter').value : 'all';
    var limit = parseInt(document.getElementById('events-limit-filter')
      ? document.getElementById('events-limit-filter').value : '50', 10) || 50;
    var el = document.getElementById('events-timeline-list');
    if (!el) return;

    eventsRequestId += 1;
    var requestId = eventsRequestId;
    if (eventsRequestController) eventsRequestController.abort();
    eventsRequestController = window.AbortController ? new AbortController() : null;
    var controller = eventsRequestController;
    fetch('/api/events?type=' + encodeURIComponent(type) + '&limit=' + encodeURIComponent(limit),
      controller ? { signal: controller.signal } : undefined)
      .then(function (r) { if (r.status === 401) return null; return r.json(); })
      .then(function (data) {
        if (requestId !== eventsRequestId) return;
        if (!data || !data.success) {
          var fallback = getFallbackEvents(type, limit);
          currentEvents = fallback;
          if (fallback.length) renderEvents(fallback, el);
          else el.innerHTML = '<div class="ph-loading">Belum ada event tercatat.</div>';
          return;
        }
        currentEvents = data.events || [];
        if (!currentEvents.length) {
          el.innerHTML = '<div class="ph-loading">Belum ada event tercatat.</div>';
          return;
        }
        try { localStorage.setItem('eitss_events', JSON.stringify(currentEvents)); } catch (e) {}
        renderEvents(currentEvents, el);
      })
      .catch(function (error) {
        if (requestId !== eventsRequestId || (error && error.name === 'AbortError')) return;
        var cached = getFallbackEvents(type, limit);
        if (cached.length) {
          currentEvents = cached;
          renderEvents(cached, el);
        } else {
          el.innerHTML = '<div class="ph-loading">Gagal memuat event. Periksa koneksi ke server.</div>';
        }
      });
  }

  function getKnownNodes() {
    var nodes = Array.isArray(window._allNodes) ? window._allNodes.slice() : [];
    if (isDemoMode() && window.EitssApp && window.EitssApp.getDemoNodes) {
      try {
        nodes = nodes.concat(window.EitssApp.getDemoNodes() || []);
      } catch (e) {}
    }
    try {
      var cached = JSON.parse(localStorage.getItem('eitss_nodes') || '[]');
      if (Array.isArray(cached)) nodes = nodes.concat(cached);
    } catch (e) {}
    return nodes;
  }

  function findNodeByHostname(hostname, nodes) {
    if (!hostname) return null;
    var list = nodes || getKnownNodes();
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].hostname === hostname) return list[i];
    }
    return null;
  }

  function openNodeFromEvent(node) {
    if (!node) return;
    if (window.EitssApp && window.EitssApp.goToPage) {
      window.EitssApp.goToPage('devices');
    } else if (window.EitssApp && window.EitssApp.navigate) {
      try { history.replaceState(null, '', '#devices'); } catch (e) {}
      window.EitssApp.navigate('devices');
    } else {
      try { history.replaceState(null, '', '#devices'); } catch (e) {}
    }
    if (window.EitssDeviceDetail && window.EitssDeviceDetail.open) {
      window.EitssDeviceDetail.open(node.id);
    } else if (window.EitssDevices && window.EitssDevices.openNodeModal) {
      window.EitssDevices.openNodeModal(node.id);
    }
  }

  function openEventDevice(hostname) {
    var found = findNodeByHostname(hostname);
    if (found) {
      openNodeFromEvent(found);
      return;
    }
    fetch('/api/devices')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        var nodes = (data && data.nodes) || [];
        var match = findNodeByHostname(hostname, nodes);
        if (!match) {
          var fallback = getKnownNodes();
          match = findNodeByHostname(hostname, fallback);
        }
        if (match) {
          openNodeFromEvent(match);
        } else {
          setEventsFeedback('Perangkat ' + hostname + ' tidak ditemukan pada daftar perangkat.', 'error');
        }
      })
      .catch(function () {
        var match = findNodeByHostname(hostname, getKnownNodes());
        if (match) openNodeFromEvent(match);
        else setEventsFeedback('Perangkat ' + hostname + ' tidak ditemukan pada daftar perangkat.', 'error');
      });
  }

  function renderEvents(events, el) {
    if (!events || !events.length) {
      el.innerHTML = '<div class="ph-loading">Belum ada event tercatat.</div>';
      return;
    }
    var byDate = new Map();
    events.forEach(function (ev) {
      var d = new Date((ev.created_at || 0) * 1000);
      var key = (d.getMonth() + 1) + '/' + d.getDate() + '/' + d.getFullYear();
      if (!byDate.has(key)) byDate.set(key, []);
      byDate.get(key).push(ev);
    });

    el.innerHTML = '';
    byDate.forEach(function (items, dateStr) {
      var hd = document.createElement('div');
      hd.className = 'ev-date-hd';
      hd.textContent = dateStr;
      el.appendChild(hd);

      items.forEach(function (ev) {
        var row = document.createElement('div');
        row.className = 'ev-row';

        var d = new Date((ev.created_at || 0) * 1000);
        var timeStr = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        var actor = ev.username || 'System';
        var parts = [
          '<span class="event-time">' + esc(timeStr) + '</span>',
          '<span class="event-sep" aria-hidden="true">-</span>',
          '<span class="event-actor">' + esc(actor) + '</span>'
        ];

        if (ev.node_hostname) {
          parts.push('<span class="event-sep" aria-hidden="true">-</span>');
          parts.push(
            '<button type="button" class="event-device-link" data-hn="' + esc(ev.node_hostname) +
            '" aria-label="Buka detail perangkat ' + esc(ev.node_hostname) + '">' + esc(ev.node_hostname) + '</button>'
          );
        } else if (ev.group_name) {
          parts.push('<span class="event-sep" aria-hidden="true">-</span>');
          parts.push('<strong class="event-group">' + esc(ev.group_name) + '</strong>');
        }

        parts.push('<span class="event-sep" aria-hidden="true">-</span>');
        parts.push('<span class="event-desc">' + esc(ev.description || '') + '</span>');

        row.innerHTML =
          '<div class="ev-gutter" aria-hidden="true">' + eventIconSvg(ev.event_type, ev.description) + '</div>' +
          '<div class="ev-content">' + parts.join('') + '</div>';

        row.querySelectorAll('.event-device-link').forEach(function (btn) {
          btn.addEventListener('click', function (e) {
            e.preventDefault();
            openEventDevice(btn.dataset.hn);
          });
        });

        el.appendChild(row);
      });
    });
  }

  function downloadBlob(content, filename, mime) {
    var blob = new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function csvCell(value) {
    return '"' + String(value == null ? '' : value).replace(/"/g, '""') + '"';
  }

  function exportEventsCsv(eventsList, filename) {
    var header = 'id,event_type,actor,device,description,created_at\n';
    var rows = (eventsList || []).map(function (ev) {
      var ts = new Date((ev.created_at || 0) * 1000).toISOString();
      var desc = String(ev.description || '').replace(/"/g, '""');
      return [
        ev.id || '',
        '"' + (ev.event_type || '') + '"',
        '"' + (ev.username || 'System') + '"',
        '"' + (ev.node_hostname || ev.group_name || '') + '"',
        '"' + desc + '"',
        '"' + ts + '"',
      ].join(',');
    }).join('\n');
    downloadBlob(header + rows, filename, 'text/csv;charset=utf-8;');
  }

  function getFallbackGroupNames() {
    var names = [];
    var seen = {};
    function addGroup(name) {
      if (!name || seen[name]) return;
      seen[name] = true;
      names.push(name);
    }
    getKnownNodes().forEach(function (n) { addGroup(n && n.group_name); });
    try {
      var custom = JSON.parse(localStorage.getItem('eitss_demo_groups') || '[]');
      if (Array.isArray(custom)) custom.forEach(function (g) { addGroup(g && g.name); });
    } catch (e) {}
    return names.sort();
  }

  function loadReportGroups() {
    var select = document.getElementById('rpt-group-select');
    if (!select) return;
    var current = select.value || 'all';
    function fill(names) {
      select.innerHTML = '<option value="all">All</option>';
      names.forEach(function (name) {
        var opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        select.appendChild(opt);
      });
      var exists = false;
      Array.prototype.forEach.call(select.options, function (opt) {
        if (opt.value === current) exists = true;
      });
      select.value = exists ? current : 'all';
    }
    fetch('/api/groups')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (data && data.success && Array.isArray(data.groups)) {
          fill(data.groups.map(function (g) { return g.name; }).filter(Boolean).sort());
        } else {
          fill(getFallbackGroupNames());
        }
      })
      .catch(function () { fill(getFallbackGroupNames()); });
  }

  function openReportModal() {
    var m = document.getElementById('modal-report-generate');
    if (!m) return;
    var fb = document.getElementById('rpt-feedback');
    if (fb) { fb.style.display = 'none'; fb.textContent = ''; fb.className = 'rpt-feedback'; }
    loadReportGroups();
    m.style.display = 'flex';
    var viewSelect = document.getElementById('rpt-view-select');
    if (viewSelect) {
      setTimeout(function () { try { viewSelect.focus(); } catch (e) {} }, 0);
    }
  }

  function closeReportModal() {
    var m = document.getElementById('modal-report-generate');
    if (m) m.style.display = 'none';
  }

  function setReportFeedback(msg, kind) {
    var fb = document.getElementById('rpt-feedback');
    if (!fb) return;
    fb.textContent = msg || '';
    fb.className = 'rpt-feedback' + (kind ? ' ' + kind : '');
    fb.style.display = msg ? 'block' : 'none';
  }

  function eventText(ev) {
    return ((ev.event_type || '') + ' ' + (ev.description || '')).toLowerCase();
  }

  function eventMatchesView(ev, view) {
    var text = eventText(ev);
    if (view === 'remote_sessions') {
      return /remote|rdp|vnc|mesh|terminal|session|connect/.test(text);
    }
    if (view === 'user_traffic') {
      return /traffic|bandwidth|network|upload|download|bytes|packet/.test(text);
    }
    if (view === 'user_logins') {
      return /login|log in|sign in|auth|password|account/.test(text);
    }
    return true;
  }

  function reportGroupKey(ev, groupBy) {
    switch (groupBy) {
      case 'user': return ev.username || 'System';
      case 'device': return ev.node_hostname || '-';
      case 'event_type': return ev.event_type || '-';
      case 'group': return ev.group_name || '-';
      case 'day': {
        var d = new Date((ev.created_at || 0) * 1000);
        return isNaN(d.getTime()) ? '-' : d.toISOString().slice(0, 10);
      }
      default: return 'All';
    }
  }

  function compareEventsByGroup(a, b, groupBy) {
    var ka = reportGroupKey(a, groupBy);
    var kb = reportGroupKey(b, groupBy);
    if (ka !== kb) return ka < kb ? -1 : 1;
    return (Number(b.created_at) || 0) - (Number(a.created_at) || 0);
  }

  function fetchReportEvents() {
    return fetch('/api/events?type=all&limit=1000')
      .then(function (r) {
        if (r.status === 401) throw new Error('Sesi berakhir. Silakan login kembali.');
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) {
        if (!data || !data.success) throw new Error('Data event tidak tersedia.');
        return data.events || [];
      })
      .catch(function (err) {
        var cached = readCachedEvents();
        if (!cached.length && isDemoMode()) cached = buildDemoEvents();
        if (cached.length) return cached;
        throw err;
      });
  }

  function fetchReportNodes() {
    return fetch('/api/devices')
      .then(function (r) {
        if (r.status === 401) throw new Error('Sesi berakhir. Silakan login kembali.');
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) {
        if (!data || !data.success) throw new Error('Data perangkat tidak tersedia.');
        return data.nodes || [];
      })
      .catch(function (err) {
        var nodes = getKnownNodes();
        if (nodes.length) return nodes;
        throw err;
      });
  }

  function buildEventReportRow(ev, groupBy, showTraffic) {
    var row = {
      group_by: groupBy,
      group: reportGroupKey(ev, groupBy),
      id: ev.id || '',
      event_type: ev.event_type || '',
      created_at: new Date((ev.created_at || 0) * 1000).toISOString(),
      user: ev.username || 'System',
      device: ev.node_hostname || '',
      group_name: ev.group_name || '',
      description: ev.description || ''
    };
    if (showTraffic) {
      row.traffic = ev.traffic != null ? ev.traffic : (ev.bytes != null ? ev.bytes : '');
    }
    return row;
  }

  async function runReport() {
    var viewEl = document.getElementById('rpt-view-select');
    var groupByEl = document.getElementById('rpt-groupby-select');
    var groupEl = document.getElementById('rpt-group-select');
    var timeEl = document.getElementById('rpt-time-select');
    var formatEl = document.getElementById('rpt-format-select');
    var trafficEl = document.getElementById('rpt-show-traffic');
    var runBtn = document.getElementById('btn-rpt-run');

    var view = viewEl ? viewEl.value : 'events';
    var groupBy = groupByEl ? groupByEl.value : 'user';
    var selectedGroup = groupEl ? groupEl.value : 'all';
    var days = parseInt(timeEl ? timeEl.value : '30', 10) || 30;
    var format = formatEl ? formatEl.value : 'csv';
    var showTraffic = !!(trafficEl && trafficEl.checked);
    var dateStamp = new Date().toISOString().slice(0, 10);

    if (format === 'print') {
      closeReportModal();
      window.print();
      return;
    }

    if (runBtn) { runBtn.disabled = true; runBtn.textContent = 'Generating...'; }
    setReportFeedback('', '');

    try {
      var rows = [];
      var baseName = 'eitss-' + view + '-report-' + dateStamp;

      if (view === 'inventory') {
        var nodes = await fetchReportNodes();
        nodes = nodes.filter(function (n) {
          return selectedGroup === 'all' || (n.group_name || '') === selectedGroup;
        });
        nodes.sort(function (a, b) {
          var ka = groupBy === 'group' ? (a.group_name || '') :
            (groupBy === 'device' ? (a.hostname || '') : (a.username || ''));
          var kb = groupBy === 'group' ? (b.group_name || '') :
            (groupBy === 'device' ? (b.hostname || '') : (b.username || ''));
          return ka < kb ? -1 : (ka > kb ? 1 : 0);
        });
        rows = nodes.map(function (n) {
          return {
            id: n.id || '',
            hostname: n.hostname || '',
            group: n.group_name || '',
            os_name: n.os_name || '',
            ip_address: n.ip_address || '',
            cpu_model: n.cpu_model || '',
            total_ram_mb: n.total_ram || '',
            status: n.status || ''
          };
        });
        if (format === 'json') {
          downloadBlob(JSON.stringify({
            generated_at: new Date().toISOString(),
            view: view,
            group_by: groupBy,
            device_group: selectedGroup,
            time: 'Last ' + days + ' days',
            count: rows.length,
            rows: rows
          }, null, 2), baseName + '.json', 'application/json');
        } else {
          var invHeader = 'id,hostname,group,os_name,ip_address,cpu_model,total_ram_mb,status\n';
          var invRows = rows.map(function (n) {
            return [
              n.id,
              csvCell(n.hostname),
              csvCell(n.group),
              csvCell(n.os_name),
              csvCell(n.ip_address),
              csvCell(n.cpu_model),
              n.total_ram_mb,
              csvCell(n.status)
            ].join(',');
          }).join('\n');
          downloadBlob(invHeader + invRows, baseName + '.csv', 'text/csv;charset=utf-8;');
        }
      } else {
        var events = await fetchReportEvents();
        events = events.filter(function (ev) {
          var ts = Number(ev.created_at) || 0;
          var cutoff = Math.floor(Date.now() / 1000) - days * 86400;
          if (ts < cutoff) return false;
          if (selectedGroup !== 'all' && (ev.group_name || '') !== selectedGroup) return false;
          if (view === 'anomalies') return ev.event_type === 'anomaly';
          return eventMatchesView(ev, view);
        });
        events.sort(function (a, b) { return compareEventsByGroup(a, b, groupBy); });
        rows = events.map(function (ev) { return buildEventReportRow(ev, groupBy, showTraffic); });

        if (format === 'json') {
          downloadBlob(JSON.stringify({
            generated_at: new Date().toISOString(),
            view: view,
            group_by: groupBy,
            device_group: selectedGroup,
            time: 'Last ' + days + ' days',
            show_traffic: showTraffic,
            count: rows.length,
            rows: rows
          }, null, 2), baseName + '.json', 'application/json');
        } else {
          var columns = ['group_by', 'group', 'id', 'event_type', 'created_at', 'user', 'device', 'group_name', 'description'];
          if (showTraffic) columns.push('traffic');
          var lines = [columns.join(',')];
          rows.forEach(function (r) {
            lines.push(columns.map(function (col) { return csvCell(r[col]); }).join(','));
          });
          downloadBlob(lines.join('\n'), baseName + '.csv', 'text/csv;charset=utf-8;');
        }
      }

      closeReportModal();
      if (window.EitssAccount && window.EitssAccount.showToast) {
        window.EitssAccount.showToast('Laporan berhasil diunduh (' + rows.length + ' baris).');
      }
    } catch (err) {
      setReportFeedback((err && err.message) || 'Gagal membuat laporan.', 'error');
    } finally {
      if (runBtn) { runBtn.disabled = false; runBtn.textContent = 'OK'; }
    }
  }

  window.EitssEvents = {
    init: function () {
      if (initialized) return;
      initialized = true;
      var tf = document.getElementById('events-type-filter');
      var lf = document.getElementById('events-limit-filter');
      tf && tf.addEventListener('change', loadEvents);
      lf && lf.addEventListener('change', loadEvents);

      var dlBtn = document.getElementById('btn-events-quick-export');
      dlBtn && dlBtn.addEventListener('click', function () {
        exportEventsCsv(currentEvents, 'my-events-export.csv');
      });

      document.querySelectorAll('.ev-tab').forEach(function (btn) {
        btn.addEventListener('click', function () {
          document.querySelectorAll('.ev-tab').forEach(function (b) { b.classList.remove('active'); });
          document.querySelectorAll('.ev-panel').forEach(function (p) { p.classList.remove('active'); });
          btn.classList.add('active');
          var tp = document.getElementById('tab-' + btn.dataset.tab);
          if (tp) tp.classList.add('active');
        });
      });

      var genBtn = document.getElementById('btn-generate-report');
      genBtn && genBtn.addEventListener('click', openReportModal);

      var reportModal = document.getElementById('modal-report-generate');
      var closeBtn = document.getElementById('btn-close-report-modal');
      var cancelBtn = document.getElementById('btn-rpt-cancel');
      var runBtn = document.getElementById('btn-rpt-run');

      closeBtn && closeBtn.addEventListener('click', closeReportModal);
      cancelBtn && cancelBtn.addEventListener('click', closeReportModal);
      reportModal && reportModal.addEventListener('click', function (e) {
        if (e.target === reportModal) closeReportModal();
      });
      runBtn && runBtn.addEventListener('click', runReport);

      document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape' || !reportModal || reportModal.style.display !== 'flex') return;
        closeReportModal();
      });
    },
    loadEvents: loadEvents,
    cancelPendingLoad: function () {
      eventsRequestId += 1;
      if (eventsRequestController) eventsRequestController.abort();
      eventsRequestController = null;
    },
  };
})();
