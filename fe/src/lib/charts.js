import {
  Chart,
  BarController,
  LineController,
  DoughnutController,
  BarElement,
  LineElement,
  PointElement,
  ArcElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
  Title,
  Filler,
} from 'chart.js';
import ChartDataLabels from 'chartjs-plugin-datalabels';
import { fmt } from './format';

// Chỉ đăng ký bar/line/doughnut + scale/plugin thực dùng (bỏ 'chart.js/auto'
// để tree-shake các loại chart không dùng → giảm bundle).
Chart.register(
  BarController,
  LineController,
  DoughnutController,
  BarElement,
  LineElement,
  PointElement,
  ArcElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
  Title,
  Filler,
  ChartDataLabels
);

const COLORS = {
  navy: '#252e80',
  teal: '#0f766e',
  red: '#dc2626',
  orange: '#ea580c',
  slate: '#64748b',
  soft: 'rgba(37,46,128,0.10)',
  growth: '#c2410c',
};

function moneyShort(v) {
  return fmt.money(v);
}

function moneyTip(v) {
  return fmt.moneyFull(v);
}

/** Màn điện thoại (cùng mốc 640px với index.css); máy tính giữ nguyên biểu đồ. */
const hep = () => window.matchMedia('(max-width: 640px)').matches;
/** Tên dài thì ngắt dòng: «Mã trung gian» → «Mã trung» / «gian». */
const xuongDong = (ten, toiDa) =>
  String(ten ?? '').split(' ').reduce((ds, tu) => {
    const cuoi = ds[ds.length - 1];
    if (cuoi && `${cuoi} ${tu}`.length <= toiDa) ds[ds.length - 1] = `${cuoi} ${tu}`;
    else ds.push(tu);
    return ds;
  }, []);

export function destroyChart(canvas) {
  if (canvas?._chart) {
    canvas._chart.destroy();
    canvas._chart = null;
  }
}

function bindChartClick(options, labels, opts = {}) {
  if (!opts.onClick) return options;
  options.onClick = (_evt, elements) => {
    if (!elements?.length) return;
    const i = elements[0].index;
    opts.onClick(labels[i], i);
  };
  options.onHover = (evt, elements) => {
    if (evt?.native?.target) {
      evt.native.target.style.cursor = elements?.length ? 'pointer' : 'default';
    }
  };
  return options;
}

function basePlugins(extra = {}) {
  return {
    legend: { display: false },
    datalabels: {
      color: '#1b3a4b',
      font: { weight: '600', size: 11, family: "'Be Vietnam Pro', sans-serif" },
      formatter: (v) => moneyShort(v),
      clamp: true,
      clip: false,
      ...extra.datalabels,
    },
    tooltip: {
      backgroundColor: '#1e293b',
      titleFont: { size: 12, weight: '600' },
      bodyFont: { size: 12 },
      padding: 10,
      cornerRadius: 8,
      ...extra.tooltip,
    },
    ...extra,
  };
}

function donutCenterPlugin(text, sub) {
  return {
    id: 'donutCenter',
    afterDraw(chart) {
      const meta = chart.getDatasetMeta(0);
      if (!meta?.data?.length) return;
      const arc = meta.data[0];
      const { x, y } = arc;
      const r = Number(arc.innerRadius) || 0;
      if (r < 10) return;
      const ctx = chart.ctx;
      const main = String(text ?? '');
      const label = sub ? String(sub) : '';
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, Math.max(8, r * 0.9), 0, Math.PI * 2);
      ctx.clip();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const maxW = r * 1.55;
      let mainSize = Math.min(16, Math.max(10, r * 0.28));
      let subSize = Math.min(10, Math.max(8, r * 0.16));
      ctx.font = `800 ${mainSize}px 'Be Vietnam Pro', sans-serif`;
      while (mainSize > 9 && ctx.measureText(main).width > maxW) {
        mainSize -= 1;
        ctx.font = `800 ${mainSize}px 'Be Vietnam Pro', sans-serif`;
      }
      if (label) {
        ctx.fillStyle = '#64748b';
        ctx.font = `600 ${subSize}px 'Be Vietnam Pro', sans-serif`;
        ctx.fillText(label, x, y - mainSize * 0.62, maxW);
      }
      ctx.fillStyle = '#0f172a';
      ctx.font = `800 ${mainSize}px 'Be Vietnam Pro', sans-serif`;
      ctx.fillText(main, x, y + (label ? mainSize * 0.38 : 0), maxW);
      ctx.restore();
    },
  };
}

export function bar(canvas, labels, values, opts = {}) {
  destroyChart(canvas);
  if (!canvas) return;
  const horizontal = !!opts.horizontal;
  const thick = opts.thick !== false;
  const yFmt = opts.format === 'num' ? (v) => fmt.num(v) : (v) => moneyShort(v);
  const tipFmt = opts.format === 'num' ? (v) => fmt.num(v) : (v) => moneyTip(v);
  canvas._chart = new Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          data: values,
          backgroundColor: opts.colors || opts.color || COLORS.navy,
          borderRadius: opts.borderRadius ?? 10,
          ...(opts.barThickness != null ? { barThickness: opts.barThickness } : {}),
          maxBarThickness: opts.maxBarThickness || (horizontal ? (thick ? 52 : 28) : 56),
          categoryPercentage: opts.categoryPercentage ?? (thick ? 0.72 : 0.6),
          barPercentage: opts.barPercentage ?? (thick ? 0.9 : 0.75),
        },
      ],
    },
    options: bindChartClick(
      {
        animation: false,
        indexAxis: horizontal ? 'y' : 'x',
        responsive: true,
        maintainAspectRatio: false,
        layout: {
          padding: {
            top: opts.padTop ?? (opts.hideDatalabels ? 8 : 22),
            right: opts.padRight ?? (horizontal ? 56 : 8),
            left: opts.padLeft ?? (horizontal ? 8 : 4),
            bottom: opts.padBottom ?? 4,
          },
        },
        plugins: basePlugins({
          datalabels: opts.hideDatalabels
            ? { display: false }
            : {
                anchor: 'end',
                align: horizontal ? 'end' : 'top',
                offset: 4,
                formatter: (v) => (opts.format === 'num' ? fmt.num(v) : moneyShort(v)),
              },
          tooltip: {
            callbacks: {
              title: (items) => labels[items[0]?.dataIndex ?? 0] ?? '',
              label: (c) => (opts.tip ? opts.tip(c.dataIndex) : tipFmt(c.raw)),
            },
          },
        }),
        scales: {
          x: {
            grid: {
              display: opts.hideGrid || opts.hideXGrid ? false : !horizontal,
              color: '#edf1f5',
              drawBorder: false,
            },
            ticks: {
              color: '#5b6b7a',
              font: { size: 11 },
              maxRotation: 0,
              ...(horizontal ? { callback: (v) => yFmt(v) } : {}),
            },
            border: {
              display: !opts.hideGrid || !!opts.showBaseline,
              color: '#d8dee6',
            },
          },
          y: {
            grid: {
              display: opts.hideGrid ? false : undefined,
              color: horizontal || opts.hideGrid ? 'transparent' : '#edf1f5',
              drawBorder: false,
              drawTicks: !opts.hideGrid,
            },
            beginAtZero: true,
            ticks: {
              color: '#5b6b7a',
              font: { size: 11, weight: horizontal ? '600' : '400' },
              autoSkip: false,
              ...(horizontal
                ? { callback(_v, i) { return labels[i] ?? ''; } }
                : { callback: (v) => yFmt(v), ...(opts.integer ? { precision: 0 } : {}) }),
            },
            border: { display: false },
          },
        },
      },
      labels,
      opts
    ),
  });
}

export function barLineShare(canvas, labels, values, sharePcts, opts = {}) {
  destroyChart(canvas);
  if (!canvas) return;
  const isNum = opts.format === 'num';
  const valShort = (v) => (isNum ? fmt.num(v) : moneyShort(v));
  const valTip = (v) => (isNum ? fmt.num(v) : moneyTip(v));
  const barLabel = opts.barLabel || (isNum ? 'Số lượng' : 'Doanh thu');
  const amounts = (values || []).map((v) => Number(v) || 0);
  const total = amounts.reduce((a, b) => a + b, 0) || 1;
  const shares = (sharePcts || []).map((v, i) => {
    if (v != null && v !== '' && !Number.isNaN(Number(v))) return Number(v);
    return Math.round((amounts[i] / total) * 1000) / 10;
  });
  let run = 0;
  const cumPcts = amounts.map((v) => {
    run += v;
    return Math.round((run / total) * 1000) / 10;
  });
  const linePcts = opts.lineMode === 'share' ? shares : cumPcts;
  const lineLegend = opts.lineMode === 'share' ? '% tỷ trọng' : '% lũy kế';
  const noLine = opts.noLine === true;
  const barDs = {
    type: 'bar',
    label: barLabel,
    data: values,
    backgroundColor: opts.colors || opts.color || COLORS.teal,
    borderRadius: 10,
    maxBarThickness: 56,
    categoryPercentage: 0.7,
    barPercentage: 0.88,
    yAxisID: 'y',
    order: 2,
    datalabels: {
      anchor: 'end',
      align: 'top',
      offset: 4,
      color: '#1b3a4b',
      font: { weight: '700', size: 10 },
      textAlign: 'center',
      formatter: (v, ctx) => {
        const pct = shares[ctx.dataIndex];
        const money = moneyShort(v);
        if (pct == null) return money;
        if (hep() && amounts.length > 5) return `${Number(pct).toFixed(1)}%`; // điện thoại nhiều cột: chỉ ghi %, bấm vào cột để xem tiền
        return `${money}\n${Number(pct).toFixed(1)}%`;
      },
    },
  };
  const datasets = noLine
    ? [barDs]
    : [
        barDs,
        {
          type: 'line',
          label: lineLegend,
          data: linePcts,
          borderColor: COLORS.growth,
          backgroundColor: COLORS.growth,
          borderWidth: 2,
          pointRadius: 4,
          pointHoverRadius: 6,
          pointBackgroundColor: '#fff',
          pointBorderColor: COLORS.growth,
          pointBorderWidth: 2,
          tension: 0.2,
          yAxisID: 'yPct',
          order: 1,
          spanGaps: false,
          datalabels: { display: false },
        },
      ];
  const scales = {
    x: {
      grid: { display: false },
      ticks: hep()
        ? { color: '#5b6b7a', font: { size: 9, weight: '600' }, maxRotation: 0, autoSkip: false, callback: (_v, i) => xuongDong(labels[i], labels.length > 5 ? 7 : 9) }
        : { color: '#5b6b7a', font: { size: 11, weight: '600' }, maxRotation: 0 },
      border: { display: false },
    },
    y: {
      type: 'linear',
      position: 'left',
      beginAtZero: true,
      grace: '8%',
      grid: { color: '#edf1f5' },
      ticks: { color: '#5b6b7a', font: { size: 10 }, callback: (v) => moneyShort(v) },
      border: { display: false },
    },
  };
  if (!noLine) {
    scales.yPct = {
      type: 'linear',
      position: 'right',
      min: 0,
      max: 100,
      grid: { drawOnChartArea: false },
      ticks: {
        color: COLORS.growth,
        font: { size: 10 },
        callback: (v) => `${Number(v).toFixed(0)}%`,
      },
      border: { display: false },
    };
  }
  canvas._chart = new Chart(canvas, {
    data: {
      labels,
      datasets,
    },
    options: bindChartClick(
      {
        animation: false,
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        layout: { padding: { top: 36, right: 8, left: 4, bottom: 4 } },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#1e293b',
            padding: 10,
            cornerRadius: 8,
            callbacks: {
              label: (c) => {
                if (c.dataset.yAxisID === 'yPct') {
                  if (c.raw == null) return `${lineLegend}: —`;
                  return `${lineLegend}: ${Number(c.raw).toFixed(1)}%`;
                }
                const share = shares[c.dataIndex];
                const tip = `${barLabel}: ${moneyTip(c.raw)}`;
                return share == null ? tip : `${tip} (${Number(share).toFixed(1)}%)`;
              },
            },
          },
          datalabels: {},
        },
        scales,
      },
      labels,
      opts
    ),
  });
}

export function doughnut(canvas, labels, values, colors, opts = {}) {
  destroyChart(canvas);
  if (!canvas) return;
  const sum = values.reduce((a, b) => a + Number(b || 0), 0);
  const sumSafe = sum || 1;
  const centerMain = opts.center || (opts.format === 'num' ? fmt.num(sum) : moneyShort(sum));
  const centerSub = opts.centerSub == null ? 'Tổng' : opts.centerSub;
  const outside = opts.labelOutside === true;
  const clean = opts.clean !== false && !outside;
  const minPct = opts.minLabelPct != null ? opts.minLabelPct : outside ? 4 : 3;
  canvas._chart = new Chart(canvas, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [
        {
          data: values,
          backgroundColor: colors || [COLORS.navy, COLORS.teal, COLORS.orange, COLORS.slate],
          borderWidth: 0,
          hoverOffset: 4,
        },
      ],
    },
    options: bindChartClick(
      {
        animation: false,
        responsive: true,
        maintainAspectRatio: false,
        cutout: opts.cutout || (outside ? '62%' : '52%'),
        layout: {
          padding: outside
            ? hep() && !opts.hideLegend
              ? { top: 18, right: 64, bottom: 2, left: 64 }
              : { top: 18, right: opts.hideLegend ? 10 : 6, bottom: 18, left: 10 }
            : { top: 2, right: opts.hideLegend ? 2 : 4, bottom: 2, left: 2 },
        },
        plugins: basePlugins({
          legend: {
            display: !opts.hideLegend,
            position: outside && hep() ? 'bottom' : 'right',
            title: { display: outside && hep(), text: ' ', font: { size: 14 } }, // chừa chỗ cho nhãn dưới donut
            align: 'center',
            onClick: (_e, item) => {
              if (!opts.onClick) return;
              opts.onClick(labels[item.index], item.index);
            },
            labels: {
              boxWidth: 8,
              boxHeight: 8,
              usePointStyle: true,
              pointStyle: 'circle',
              padding: 10,
              color: '#64748b',
              font: { size: 11 },
              generateLabels: (chart) => {
                const ds = chart.data.datasets[0];
                return chart.data.labels.map((label, i) => {
                  const text = opts.legendNamesOnly
                    ? String(label)
                    : `${label}  ${
                        opts.format === 'num' ? fmt.num(ds.data[i]) : moneyShort(ds.data[i])
                      } · ${((ds.data[i] / sumSafe) * 100).toFixed(1)}%`;
                  return {
                    text,
                    fillStyle: ds.backgroundColor[i],
                    strokeStyle: ds.backgroundColor[i],
                    hidden: false,
                    index: i,
                  };
                });
              },
            },
          },
          datalabels: outside
            ? {
                display: (ctx) => {
                  const v = Number(ctx.dataset.data[ctx.dataIndex]) || 0;
                  return (v / sumSafe) * 100 >= minPct;
                },
                color: '#64748b',
                font: { weight: '600', size: 10, family: "'Be Vietnam Pro', sans-serif" },
                anchor: 'end',
                align: 'end',
                offset: 6,
                clamp: false,
                clip: false,
                formatter: (v) => {
                  const pct = (v / sumSafe) * 100;
                  const main = opts.format === 'num' ? fmt.num(v) : moneyShort(v);
                  return `${main} (${pct.toFixed(2)}%)`;
                },
              }
            : clean
              ? {
                  color: '#fff',
                  font: { weight: '700', size: opts.labelSize || 11 },
                  formatter: (v) => {
                    const pct = (v / sumSafe) * 100;
                    if (pct < minPct) return '';
                    return `${pct.toFixed(0)}%`;
                  },
                  textAlign: 'center',
                  clamp: true,
                  display: 'auto',
                }
              : {
                  color: '#fff',
                  font: { weight: '700', size: 10 },
                  formatter: (v) => {
                    const pct = (v / sumSafe) * 100;
                    if (pct < 8) return '';
                    const main = opts.format === 'num' ? fmt.num(v) : moneyShort(v);
                    return `${main}\n${pct.toFixed(0)}%`;
                  },
                  textAlign: 'center',
                },
          tooltip: {
            callbacks: {
              label: (c) => {
                const pct = ((c.raw / sumSafe) * 100).toFixed(1);
                const val = opts.format === 'num' ? fmt.num(c.raw) : moneyTip(c.raw);
                return `${c.label}: ${val} (${pct}%)`;
              },
            },
          },
        }),
      },
      labels,
      opts
    ),
    plugins: [
      donutCenterPlugin(centerMain, centerSub),
      ...(outside
        ? [
            {
              id: 'donutLeaders',
              afterDatasetDraw(chart) {
                const meta = chart.getDatasetMeta(0);
                if (!meta?.data?.length) return;
                const { ctx } = chart;
                ctx.save();
                ctx.strokeStyle = '#cbd5e1';
                ctx.lineWidth = 1;
                meta.data.forEach((arc, i) => {
                  const v = Number(chart.data.datasets[0].data[i]) || 0;
                  if ((v / sumSafe) * 100 < minPct) return;
                  const { x, y, startAngle, endAngle, outerRadius } = arc.getProps(
                    ['x', 'y', 'startAngle', 'endAngle', 'outerRadius'],
                    true
                  );
                  const angle = (startAngle + endAngle) / 2;
                  const r0 = outerRadius;
                  const r1 = outerRadius + 12;
                  ctx.beginPath();
                  ctx.moveTo(x + Math.cos(angle) * r0, y + Math.sin(angle) * r0);
                  ctx.lineTo(x + Math.cos(angle) * r1, y + Math.sin(angle) * r1);
                  ctx.stroke();
                });
                ctx.restore();
              },
            },
          ]
        : []),
    ],
  });
}

/** Doanh thu theo ngày: kỳ dài → chỉ đỉnh/đáy (+ hover); kỳ ngắn mới gắn hết nhãn. */
/** Multi-series line. series = [{ label, values, color }]. */
export function multiLine(canvas, labels, series, opts = {}) {
  destroyChart(canvas);
  if (!canvas) return;
  const n = (labels || []).length;
  const dense = n > 14;
  const soft = !!opts.softFill;
  const dashStyles = [[], [6, 4], [2, 3]];
  const datasets = (series || []).map((s, i) => {
    const color = s.color || [COLORS.navy, COLORS.teal, COLORS.orange][i % 3];
    return {
      label: s.label || `Series ${i + 1}`,
      data: s.values || [],
      borderColor: color,
      backgroundColor: soft ? `${color}14` : 'transparent',
      fill: soft,
      tension: opts.tension ?? 0,
      borderDash: opts.varyDash === false ? [] : dashStyles[i % dashStyles.length],
      pointRadius: dense ? 2 : 3,
      pointHoverRadius: 6,
      pointBackgroundColor: color,
      pointBorderColor: '#fff',
      pointBorderWidth: 1.5,
      borderWidth: i === 0 ? 2.8 : 2.2,
      order: series.length - i,
      datalabels: { display: false },
    };
  });
  canvas._chart = new Chart(canvas, {
    type: 'line',
    data: { labels, datasets },
    options: bindChartClick(
      {
        animation: false,
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        layout: { padding: { top: 16, right: 8, left: 4, bottom: 4 } },
        plugins: {
          legend: {
            display: true,
            position: 'bottom',
            labels: {
              usePointStyle: true,
              pointStyle: 'circle',
              boxWidth: 8,
              boxHeight: 8,
              padding: 14,
              font: { size: 11 },
              color: '#475569',
            },
          },
          tooltip: {
            backgroundColor: '#1e293b',
            padding: 10,
            cornerRadius: 8,
            callbacks: {
              title: (items) => labels[items[0]?.dataIndex ?? 0] || '',
              label: (c) => `${c.dataset.label}: ${moneyTip(c.raw)}`,
            },
          },
          datalabels: { display: false },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: '#5b6b7a',
              font: { size: 10 },
              maxRotation: 0,
              autoSkip: true,
              maxTicksLimit: hep() ? 7 : dense ? 12 : 20,
              ...(hep() && { callback: (_v, i) => String(labels[i]).replace(/^\d{4}-(\d\d)-(\d\d)$/, '$2/$1') }),
            },
            border: { display: false },
          },
          y: {
            beginAtZero: true,
            min: 0,
            suggestedMin: 0,
            grid: { color: '#edf1f5' },
            ticks: { color: '#5b6b7a', font: { size: 10 }, callback: (v) => moneyShort(v) },
            border: { display: false },
          },
        },
      },
      labels,
      opts
    ),
  });
}

/** Funnel-style horizontal bars: values + optional grey drop overlay. */
export function funnelBars(canvas, labels, values, drops, opts = {}) {
  destroyChart(canvas);
  if (!canvas) return;
  const pcts = opts.pcts || [];
  canvas._chart = new Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Giữ',
          data: values,
          backgroundColor: COLORS.navy,
          borderRadius: 8,
          maxBarThickness: 42,
          stack: 'f',
        },
        {
          label: 'Rơi',
          data: drops || labels.map(() => 0),
          backgroundColor: '#cbd5e1',
          borderRadius: 8,
          maxBarThickness: 42,
          stack: 'f',
        },
      ],
    },
    options: {
      animation: false,
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { top: 8, right: 72, left: 4, bottom: 4 } },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (c) => `${c.dataset.label}: ${moneyTip(c.raw)}`,
            afterBody: (items) => {
              const i = items[0]?.dataIndex ?? 0;
              const p = pcts[i];
              return p == null ? [] : [`${(Number(p) * 100).toFixed(1)}% so với tầng trên`];
            },
          },
        },
        datalabels: {
          display: (ctx) => ctx.datasetIndex === 0,
          anchor: 'end',
          align: 'end',
          offset: 4,
          color: '#1e293b',
          font: { weight: '700', size: 11 },
          formatter: (v, ctx) => {
            const p = pcts[ctx.dataIndex];
            const money = moneyShort(v);
            if (p == null || ctx.dataIndex === 0) return money;
            return `${money} · ${(Number(p) * 100).toFixed(0)}%`;
          },
        },
      },
      scales: {
        x: {
          stacked: true,
          grid: { color: '#edf1f5' },
          ticks: { color: '#5b6b7a', callback: (v) => moneyShort(v) },
          border: { display: false },
        },
        y: {
          stacked: true,
          grid: { display: false },
          ticks: { color: '#1e293b', font: { size: 12, weight: '600' } },
          border: { display: false },
        },
      },
    },
  });
}

export function line(canvas, labels, values, benchmark, opts = {}) {
  destroyChart(canvas);
  if (!canvas) return;
  const n = (values || []).length;
  const dense = n > 14;
  const nums = (values || []).map((v) => Number(v) || 0);
  const maxV = nums.length ? Math.max(...nums) : 0;
  const minV = nums.length ? Math.min(...nums) : 0;
  const maxI = nums.indexOf(maxV);
  const minI = nums.lastIndexOf(minV);
  const datasets = [
    {
      label: 'Doanh thu',
      data: values,
      borderColor: COLORS.teal,
      backgroundColor: COLORS.soft,
      fill: true,
      tension: 0.3,
      pointRadius: dense ? 2 : 3,
      pointHoverRadius: 6,
      pointBackgroundColor: COLORS.teal,
      borderWidth: 2.5,
      datalabels: {
        display(ctx) {
          const i = ctx.dataIndex;
          return i === maxI || i === minI;
        },
        align(ctx) {
          return ctx.dataIndex === minI ? 'bottom' : 'top';
        },
        anchor: 'end',
        offset: 4,
        color: '#0f766e',
        font: { weight: '700', size: dense ? 11 : 10 },
        formatter: (v) => moneyShort(v),
        clamp: true,
      },
    },
  ];
  if (benchmark != null) {
    datasets.push({
      label: 'Benchmark DT/ngày',
      data: labels.map(() => benchmark),
      borderColor: COLORS.red,
      borderDash: [6, 4],
      borderWidth: 1.5,
      pointRadius: 0,
      pointHoverRadius: 4,
      fill: false,
      datalabels: { display: false },
    });
  }
  canvas._chart = new Chart(canvas, {
    type: 'line',
    data: { labels, datasets },
    options: bindChartClick(
      {
        animation: false,
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        layout: { padding: { top: dense ? 28 : 22, right: 8, left: 4, bottom: 4 } },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#1e293b',
            padding: 10,
            cornerRadius: 8,
            callbacks: {
              title: (items) => labels[items[0]?.dataIndex ?? 0] || '',
              label: (c) => `${c.dataset.label}: ${moneyTip(c.raw)}`,
            },
          },
          datalabels: {},
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: '#5b6b7a',
              font: { size: 10 },
              maxRotation: 0,
              autoSkip: true,
              maxTicksLimit: dense ? 12 : 20,
            },
            border: { display: false },
          },
          y: {
            grid: { color: '#edf1f5' },
            ticks: { color: '#5b6b7a', font: { size: 10 }, callback: (v) => moneyShort(v) },
            border: { display: false },
          },
        },
      },
      labels,
      opts
    ),
  });
}
