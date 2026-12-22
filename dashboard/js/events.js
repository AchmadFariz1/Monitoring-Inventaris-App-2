(function () {
  'use strict';

  var currentEvents = [];
  var eventsRequestId = 0;
  var eventsRequestController = null;
  var initialized = false;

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

  function loadEvents() {
    var type = document.getElementById('events-type-filter')
      ? document.getElementById('events-type-filter').value : 'all';
    var limit = document.getElementById('events-limit-filter')
      ? document.getElementById('events-limit-filter').value : '50';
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
        if (!data || !data.success) return;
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
        try {
          var s = localStorage.getItem('eitss_events');
          if (s) {
            currentEvents = JSON.parse(s);
            renderEvents(currentEvents, el);
          }
        } catch (e) {}
      });
  }

  function renderEvents(events, el) {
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

        var devicePart = ev.node_hostname
          ? ' - <a href="#" class="event-device-link" data-hn="' + esc(ev.node_hostname) + '">' + esc(ev.node_hostname) + '</a>'
          : (ev.group_name ? ' - <strong>' + esc(ev.group_name) + '</strong>' : '');

        row.innerHTML =
          '<div class="ev-gutter">' + eventIconSvg(ev.event_type, ev.description) + '</div>' +
          '<div class="ev-content">' +
            '<span class="event-time">' + timeStr + '</span>' +
            '<span> - </span>' +
            '<span class="event-actor">' + esc(actor) + '</span>' +
            devicePart +
            '<span> - </span>' +
            '<span class="event-desc">' + esc(ev.description || '') + '</span>' +
          '</div>';

        row.querySelectorAll('.event-device-link').forEach(function (a) {
          a.addEventListener('click', function (e) {
            e.preventDefault();
            var hn = a.dataset.hn;
            var found = (window._allNodes || []).find(function (n) { return n.hostname === hn; });
            if (found && window.EitssDevices && window.EitssDevices.openNodeModal) {
              window.EitssDevices.openNodeModal(found.id);
            }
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
    URL.revokeObjectURL(url);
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

  function runReport() {
    var rptType = document.getElementById('rpt-type-select').value;
    var format = document.getElementById('rpt-format-select').value;

    if (format === 'print') {
      window.print();
      return;
    }

    if (rptType === 'inventory') {
      fetch('/api/devices')
        .then(function (r) { return r.json(); })
        .then(function (data) {
          var nodes = (data && data.nodes) || [];
          if (format === 'json') {
            downloadBlob(JSON.stringify(nodes, null, 2), 'device-inventory-report.json', 'application/json');
          } else {
            var header = 'id,hostname,group,os_name,ip_address,cpu_model,total_ram_mb,status\n';
            var rows = nodes.map(function (n) {
              return [
                n.id,
                '"' + (n.hostname || '') + '"',
                '"' + (n.group_name || '') + '"',
                '"' + (n.os_name || '') + '"',
                '"' + (n.ip_address || '') + '"',
                '"' + (n.cpu_model || '') + '"',
                n.total_ram || '',
                '"' + (n.status || '') + '"',
              ].join(',');
            }).join('\n');
            downloadBlob(header + rows, 'device-inventory-report.csv', 'text/csv;charset=utf-8;');
          }
        });
      return;
    }

    if (rptType === 'anomalies') {
      fetch('/api/events?type=anomaly&limit=500')
        .then(function (r) { return r.json(); })
        .then(function (data) {
          var evs = (data && data.events) || [];
          if (format === 'json') {
            downloadBlob(JSON.stringify(evs, null, 2), 'anomaly-history-report.json', 'application/json');
          } else {
            exportEventsCsv(evs, 'anomaly-history-report.csv');
          }
        });
      return;
    }

    // Default: Event Logs Summary via backend export endpoint
    window.open('/api/events/export?format=' + encodeURIComponent(format) + '&limit=500', '_blank');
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
      var optPanel = document.getElementById('rpt-options-panel');
      var cancelBtn = document.getElementById('btn-rpt-cancel');
      var runBtn = document.getElementById('btn-rpt-run');

      genBtn && genBtn.addEventListener('click', function () {
        if (optPanel) {
          optPanel.style.display = optPanel.style.display === 'none' ? 'block' : 'none';
        }
      });
      cancelBtn && cancelBtn.addEventListener('click', function () {
        if (optPanel) optPanel.style.display = 'none';
      });
      runBtn && runBtn.addEventListener('click', runReport);
    },
    loadEvents: loadEvents,
    cancelPendingLoad: function () {
      eventsRequestId += 1;
      if (eventsRequestController) eventsRequestController.abort();
      eventsRequestController = null;
    },
  };
})();
