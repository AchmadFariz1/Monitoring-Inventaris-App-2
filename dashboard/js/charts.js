(function () {
  'use strict';

  // Map<nodeId, { chart: Chart|null, canvasId: string }>
  const chartInstances = new Map();

  function buildSeries(telemetryList) {
    const recent = (telemetryList || []).slice(-20);
    return {
      labels: recent.map(t => {
        const d = new Date((t.recorded_at || 0) * 1000);
        return d.toLocaleTimeString([], { hour:'2-digit', minute:'2-digit', second:'2-digit' });
      }),
      cpu:     recent.map(t => typeof t.cpu_percent  === 'number' ? t.cpu_percent  : 0),
      ram:     recent.map(t => typeof t.ram_percent  === 'number' ? t.ram_percent  : 0),
      disk:    recent.map(t => typeof t.disk_percent === 'number' ? t.disk_percent : 0),
      battery: recent.map(t => typeof t.battery_percent === 'number' ? t.battery_percent : null),
    };
  }

  function makeChartJs(canvasId, series) {
    const canvas = document.getElementById(canvasId);
    if (!canvas || typeof Chart === 'undefined') return null;
    const ctx = canvas.getContext('2d');
    return new Chart(ctx, {
      type: 'line',
      data: {
        labels: series.labels,
        datasets: [
          { label:'CPU %',     data:series.cpu,     borderColor:'#0b3d91', backgroundColor:'rgba(11,61,145,.12)', tension:.35, pointRadius:2, borderWidth:2, fill:true },
          { label:'RAM %',     data:series.ram,     borderColor:'#7cc51d', backgroundColor:'rgba(124,197,29,.12)', tension:.35, pointRadius:2, borderWidth:2, fill:true },
          { label:'Disk %',    data:series.disk,    borderColor:'#f59e0b', backgroundColor:'rgba(245,158,11,.10)', tension:.35, pointRadius:2, borderWidth:2, fill:false },
          { label:'Battery %', data:series.battery, borderColor:'#8b5cf6', backgroundColor:'transparent', tension:.35, pointRadius:2, borderWidth:1.5, fill:false,
            spanGaps:false },
        ],
      },
      options: {
        animation: { duration:300 },
        responsive: true,
        maintainAspectRatio: true,
        scales: {
          y: { min:0, max:100, grid:{ color:'rgba(0,0,0,.07)' }, ticks:{ font:{size:11}, callback: v => v + '%' } },
          x: { ticks:{ font:{size:10}, maxRotation:0, maxTicksLimit:6 } },
        },
        plugins: {
          legend: { position:'top', labels:{ font:{size:11}, boxWidth:12 } },
          tooltip: { mode:'index', intersect:false },
        },
      },
    });
  }

  /* Canvas-only fallback when Chart.js CDN not loaded */
  function renderFallback(canvasId, series) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    const pad = { top:28, right:14, bottom:26, left:38 };
    ctx.clearRect(0,0,W,H);

    // Grid
    ctx.strokeStyle = 'rgba(0,0,0,.1)'; ctx.lineWidth = 1;
    ctx.fillStyle = '#6b7280'; ctx.font = '10px sans-serif';
    [0,25,50,75,100].forEach(p => {
      const y = pad.top + ((100-p)/100)*(H-pad.top-pad.bottom);
      ctx.beginPath(); ctx.moveTo(pad.left,y); ctx.lineTo(W-pad.right,y); ctx.stroke();
      ctx.fillText(p+'%', 2, y+4);
    });

    // Lines
    function line(pts, color) {
      if (!pts || !pts.length) return;
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath();
      const inner_w = W - pad.left - pad.right;
      pts.forEach((v, i) => {
        const x = pad.left + (pts.length===1 ? inner_w/2 : (i/(pts.length-1))*inner_w);
        const y = pad.top + ((100 - Math.max(0, Math.min(100, Number(v)||0)))/100)*(H-pad.top-pad.bottom);
        i===0 ? ctx.moveTo(x,y) : ctx.lineTo(x,y);
      });
      ctx.stroke();
    }
    line(series.cpu, '#0b3d91');
    line(series.ram, '#7cc51d');
    line(series.disk,'#f59e0b');

    // Legend
    const legend = [['CPU','#0b3d91'],['RAM','#7cc51d'],['Disk','#f59e0b']];
    let lx = pad.left;
    legend.forEach(([lbl,col]) => {
      ctx.fillStyle = col; ctx.fillRect(lx,6,10,10);
      ctx.fillStyle = '#4b5563'; ctx.fillText(lbl, lx+13, 15);
      lx += 56;
    });
  }

  window.EitssCharts = {
    initChart(nodeId, canvasId, telemetryList) {
      // Destroy previous instance
      this.destroyChart(nodeId);
      const series = buildSeries(telemetryList);
      let chart = null;
      if (typeof Chart !== 'undefined') {
        chart = makeChartJs(canvasId, series);
      } else {
        renderFallback(canvasId, series);
      }
      chartInstances.set(nodeId, { chart, canvasId, series });
    },

    updateChart(nodeId, t) {
      const rec = chartInstances.get(nodeId);
      if (!rec) return;
      const { chart, canvasId, series } = rec;
      const ts = new Date(((t.recorded_at || Math.floor(Date.now()/1000))*1000))
        .toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'});
      series.labels.push(ts);
      series.cpu.push(typeof t.cpu_percent   === 'number' ? t.cpu_percent   : 0);
      series.ram.push(typeof t.ram_percent   === 'number' ? t.ram_percent   : 0);
      series.disk.push(typeof t.disk_percent === 'number' ? t.disk_percent  : 0);
      series.battery.push(typeof t.battery_percent === 'number' ? t.battery_percent : null);
      if (series.labels.length > 20) {
        series.labels.shift(); series.cpu.shift(); series.ram.shift();
        series.disk.shift(); series.battery.shift();
      }
      if (chart) {
        chart.data.labels         = series.labels;
        chart.data.datasets[0].data = series.cpu;
        chart.data.datasets[1].data = series.ram;
        chart.data.datasets[2].data = series.disk;
        chart.data.datasets[3].data = series.battery;
        chart.update('none');
      } else {
        renderFallback(canvasId, series);
      }
    },

    destroyChart(nodeId) {
      const rec = chartInstances.get(nodeId);
      if (rec && rec.chart) { try { rec.chart.destroy(); } catch(e){} }
      chartInstances.delete(nodeId);
    },

    drawDonut(canvasId, segments) {
      const canvas = document.getElementById(canvasId);
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      const W = canvas.width;
      const H = canvas.height;
      const cx = W / 2;
      const cy = H / 2;
      const outerR = Math.min(cx, cy) - 6;
      const innerR = outerR * 0.56;

      ctx.clearRect(0, 0, W, H);

      const list = (segments || []).filter(s => s.value > 0);
      const total = list.reduce((acc, s) => acc + s.value, 0);

      if (total === 0) {
        ctx.beginPath();
        ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
        ctx.arc(cx, cy, innerR, 0, Math.PI * 2, true);
        ctx.fillStyle = '#e5e7eb';
        ctx.fill('evenodd');
        return;
      }

      const palette = ['#1a1aff', '#2b00d4', '#4338ca', '#1e40af', '#6366f1'];
      let angle = -Math.PI / 2;

      list.forEach((seg, idx) => {
        const slice = (seg.value / total) * Math.PI * 2;
        const end = angle + slice;

        ctx.beginPath();
        ctx.arc(cx, cy, outerR, angle, end);
        ctx.arc(cx, cy, innerR, end, angle, true);
        ctx.closePath();
        ctx.fillStyle = seg.color || palette[idx % palette.length];
        ctx.fill();

        // White divider line
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();

        angle = end;
      });
    },
  };
})();
