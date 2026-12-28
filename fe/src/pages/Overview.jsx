import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { api, getCurrentProject, peekApi } from '../lib/api';
import { useChartFilter } from '../lib/chartFilter';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import { bar, barLineShare, doughnut, line } from '../lib/charts';
import BadgePk from '../components/BadgePk';
import ChartCanvas from '../components/ChartCanvas';
import DataTable from '../components/DataTable';
import Kpi from '../components/Kpi';
import { tipMaTrungGian, subMaTrungGian } from '../lib/maTrungGian';
import SparkKpi from '../components/SparkKpi';
import { TIP_TB_DON } from '../lib/tips';
import PageLoading, { RefetchOverlay } from '../components/PageLoading';

const PK_COLORS = {
  'Tồn xấu': '#ef4444',
  'Bán chạy': '#22c55e',
  'Bán chậm': '#f59e0b',
  'Bán thường': '#3b82f6',
  'Hàng mới': '#38bdf8',
};

function sharePcts(values) {
  const vals = values.map((v) => Number(v) || 0);
  const tot = vals.reduce((a, b) => a + b, 0) || 1;
  return vals.map((v) => Math.round((v / tot) * 1000) / 10);
}

function pkTableRows(spuMeta) {
  return (spuMeta?.byPk || [])
    .filter((r) => r.tinh_vao_tong !== false)
    .filter((r) => {
      if (r.phan_khuc !== '(trống)') return true;
      return (Number(r.so_ma) || 0) > 0;
    })
    .slice()
    .sort((a, b) => (Number(b.so_ma) || 0) - (Number(a.so_ma) || 0));
}

const Ico = {
  box: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
    </svg>
  ),
  money: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v10M9.5 9.5c.8-1 4.5-1.5 4.5 1s-3 1.8-3 2.8 2.8 1.5 4 0" />
    </svg>
  ),
  cart: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="9" cy="20" r="1.5" />
      <circle cx="18" cy="20" r="1.5" />
      <path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.8a2 2 0 0 0 2-1.5L21 8H7" />
    </svg>
  ),
  tag: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M20 12 12 4H5v7l8 8 7-7z" />
      <circle cx="8.5" cy="8.5" r="1.2" />
    </svg>
  ),
  warn: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M12 3 2 20h20L12 3z" />
      <path d="M12 10v4M12 17h.01" />
    </svg>
  ),
  truck: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M3 7h11v10H3zM14 10h4l3 3v4h-7V10z" />
      <circle cx="7" cy="18" r="1.5" />
      <circle cx="17" cy="18" r="1.5" />
    </svg>
  ),
};

const MAU_MA = ['#1e3a8a', '#0f766e', '#64748b'];
const tyGon = (n) => `${fmt.num(n / 1e9, n % 1e9 ? 1 : 0)} tỷ`;

function Overview({ filters, onOpenHangDangVeQuaHan }) {
  const laDoDa = getCurrentProject() === 'do_da'; // file PO chưa có mã Đồ da
  const tipTbDon = laDoDa ? 'DT chốt ÷ Số đơn trên KPI (không đếm đơn chỉ có hộp, bảo hành, dịch vụ)' : TIP_TB_DON;
  const applyChartFilter = useChartFilter();
  const { data, error, loading, refreshing } = useApi('/api/overview', filters);
  const [lookup, setLookup] = useState('');
  const [lookupHtml, setLookupHtml] = useState(null);
  const [pkFocus, setPkFocus] = useState(null);
  const [pkDetail, setPkDetail] = useState(null);
  const [pkLoading, setPkLoading] = useState(false);
  const [pkError, setPkError] = useState('');

  const pkIn = useMemo(() => pkTableRows(data?.spuMeta), [data]);
  const pkGtTonRows = useMemo(
    () => pkIn.filter((r) => (Number(r.gt_ton) || 0) > 0),
    [pkIn]
  );
  const tonSl = useMemo(() => {
    if (data?.kpi?.sl_ton != null && data.kpi.sl_ton >= 0) return Number(data.kpi.sl_ton);
    return pkIn.reduce((s, r) => s + (Number(r.sl_ton) || 0), 0);
  }, [pkIn, data?.kpi?.sl_ton]);
  const gtTon = useMemo(() => {
    if (data?.kpi?.gt_ton != null && data.kpi.gt_ton >= 0) return Number(data.kpi.gt_ton);
    return pkIn.reduce((s, r) => s + (Number(r.gt_ton) || 0), 0);
  }, [pkIn, data?.kpi?.gt_ton]);
  const pkTot = useMemo(
    () =>
      pkIn.reduce(
        (acc, r) => {
          const trong = r.phan_khuc === '(trống)';
          acc.so_ma += Number(r.so_ma) || 0;
          if (!trong) {
            acc.dt += Number(r.dt) || 0;
            acc.sl_ban += Number(r.sl_ban) || 0;
          }
          acc.sl_ton += Number(r.sl_ton) || 0;
          acc.sl_dat += Number(r.sl_dat) || 0;
          acc.gt_ton += Number(r.gt_ton) || 0;
          return acc;
        },
        { so_ma: 0, dt: 0, sl_ban: 0, sl_ton: 0, sl_dat: 0, gt_ton: 0 }
      ),
    [pkIn]
  );
  const pkFooter = useMemo(
    () => [
      { content: 'Tổng' },
      { content: fmt.num(pkTot.so_ma), className: 'num' },
      { content: fmt.money(pkTot.dt), className: 'num' },
      { content: fmt.num(pkTot.sl_ban), className: 'num' },
      { content: fmt.num(pkTot.sl_ton), className: 'num' },
      { content: fmt.num(pkTot.sl_dat), className: 'num' },
      { content: fmt.money(pkTot.gt_ton), className: 'num' },
    ],
    [pkTot]
  );

  useEffect(() => {
    const q = lookup.trim();
    if (!q) {
      setLookupHtml(null);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await api(`/api/spu-check?key=${encodeURIComponent(q)}`, filters);
        if (!res.found) {
          setLookupHtml(
            <span>
              <b>{q}</b> — <span className="danger">không có trong dim_spu</span>
            </span>
          );
          return;
        }
        setLookupHtml(
          <span>
            {res.rows.map((r, i) => (
              <span key={r.spu_key || i}>
                {i ? <br /> : null}
                <b>{r.spu_key}</b> · {r.ten_san_pham || ''} · <BadgePk pk={r.phan_khuc} /> ·{' '}
                {r.tinh_vao_tong ? (
                  <span className="tag-ok">GIỮ trong Tổng SPU</span>
                ) : (
                  <span className="tag-danger">BỎ khỏi Tổng SPU</span>
                )}
                {r.bo_thu_cong ? ' (thủ công)' : ''}
              </span>
            ))}
          </span>
        );
      } catch (e) {
        setLookupHtml(String(e.message || e));
      }
    }, 250);
    return () => clearTimeout(t);
  }, [lookup, filters]);

  useEffect(() => {
    if (!pkFocus) {
      setPkDetail(null);
      setPkError('');
      setPkLoading(false);
      return;
    }
    let cancelled = false;
    const q = { ...filters, phan_khuc: pkFocus };
    const cached = peekApi('/api/spu-by-pk', q);
    setPkDetail(cached);
    setPkLoading(!cached);
    setPkError('');
    api('/api/spu-by-pk', q)
      .then((res) => {
        if (cancelled) return;
        setPkDetail(res);
        setPkLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setPkError(String(e.message || e));
        setPkLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pkFocus, filters]);

  const khoBar = useMemo(() => {
    const rows = data?.byKho || [];
    return {
      labels: rows.map((r) => r.kho.replace('KHO ', '')),
      values: rows.map((r) => r.dt),
    };
  }, [data?.byKho]);

  const drawKho = useCallback(
    (canvas) => {
      if (!khoBar.labels.length) return;
      bar(
        canvas,
        khoBar.labels,
        khoBar.values,
        {
          horizontal: true,
          color: '#252e80',
          thick: true,
          borderRadius: 6,
          maxBarThickness: 16,
          categoryPercentage: 0.66,
          barPercentage: 0.88,
          padTop: 6,
          padBottom: 2,
          padRight: 58,
          onClick: (label) => applyChartFilter({ kho: label }),
        }
      );
    },
    [khoBar, applyChartFilter]
  );
  const maDonut = useMemo(() => {
    const rows = data?.byMa || [];
    return { labels: rows.map((r) => r.ma_cu_moi), values: rows.map((r) => r.dt) };
  }, [data?.byMa]);

  const coMucTieu = Boolean(data?.muc_tieu?.muc_tieu);
  const drawMa = useCallback(
    (canvas) => {
      if (!maDonut.labels.length) return;
      doughnut(
        canvas,
        maDonut.labels,
        maDonut.values,
        MAU_MA,
        {
          legendNamesOnly: true,
          hideLegend: coMucTieu, // chú thích nằm ở cột mục tiêu để donut to hơn
          cutout: '52%',
          labelSize: 11,
          minLabelPct: 8,
          onClick: (label) => applyChartFilter({ ma_cu_moi: label }),
        }
      );
    },
    [maDonut, applyChartFilter, coMucTieu]
  );
  const dayLine = useMemo(() => {
    const rows = data?.daily || [];
    return {
      keys: rows.map((r) => r.ngay),
      labels: rows.map((r) => r.ngay.slice(8) + '/' + r.ngay.slice(5, 7)),
      values: rows.map((r) => r.dt),
      benchmark: data?.kpi?.benchmark,
    };
  }, [data?.daily, data?.kpi?.benchmark]);

  const drawDay = useCallback(
    (canvas) => {
      if (!dayLine.values.length) return;
      line(
        canvas,
        dayLine.labels,
        dayLine.values,
        dayLine.benchmark,
        { onClick: (_label, i) => applyChartFilter({ day: dayLine.keys[i] }) }
      );
    },
    [dayLine, applyChartFilter]
  );

  const drawPkLuongBanDt = useCallback(
    (canvas) => {
      const rows = (data?.pkLuongBan || [])
        .filter((r) => r.phan_khuc !== 'Tồn xấu' && (Number(r.dt) || 0) > 0)
        .slice()
        .sort((a, b) => (Number(b.dt) || 0) - (Number(a.dt) || 0));
      if (!rows.length) return;
      const dts = rows.map((r) => r.dt);
      barLineShare(
        canvas,
        rows.map((r) => r.phan_khuc),
        dts,
        sharePcts(dts),
        {
          lineMode: 'share',
          colors: rows.map((r) => PK_COLORS[r.phan_khuc] || '#94a3b8'),
        }
      );
    },
    [data]
  );

  const drawCoCauGtTon = useCallback(
    (canvas) => {
      const rows = pkGtTonRows.slice().sort((a, b) => (Number(b.gt_ton) || 0) - (Number(a.gt_ton) || 0));
      if (!rows.length) return;
      doughnut(
        canvas,
        rows.map((r) => (r.phan_khuc === '(trống)' ? 'Trống' : r.phan_khuc)),
        rows.map((r) => r.gt_ton),
        rows.map((r) => PK_COLORS[r.phan_khuc] || '#94a3b8'),
        {
          labelOutside: true,
          legendNamesOnly: true,
          center: fmt.money(gtTon),
          centerSub: '',
          minLabelPct: 4,
          onClick: (label) => {
            const pk = label === 'Trống' ? '(trống)' : label;
            setPkFocus((cur) => (cur === pk ? null : pk));
          },
        }
      );
    },
    [pkGtTonRows, gtTon]
  );

  const drawSpuPk = useCallback(
    (canvas) => {
      const rows = (data?.spuMeta?.byPk || []).filter((r) => r.tinh_vao_tong !== false);
      if (!rows.length) return;
      const total = rows.reduce((s, r) => s + (Number(r.so_ma) || 0), 0);
      doughnut(
        canvas,
        rows.map((r) => r.phan_khuc),
        rows.map((r) => r.so_ma),
        rows.map((r) => PK_COLORS[r.phan_khuc] || '#94a3b8'),
        {
          format: 'num',
          hideLegend: true,
          center: `${fmt.num(total)} SPU`,
          centerSub: '',
          minLabelPct: 4,
          labelSize: 8,
          cutout: '54%',
          onClick: (label) => setPkFocus((cur) => (cur === label ? null : label)),
        }
      );
    },
    [data]
  );

  if (error && !data) return <div className="error">{error}</div>;
  if (!data) {
    if (!loading) return <div className="loading">Không có dữ liệu.</div>;
    const slowHint =
      filters?.spu && filters.spu !== 'All'
        ? ''
        : '';
    return <PageLoading>Đang tải…{slowHint}</PageLoading>;
  }

  const k = data.kpi;
  const m = data.spuMeta || {};
  const mt = data.muc_tieu; // chỉ Global có
  const coMt = coMucTieu;
  // Giữ tốc độ bán trung bình từ đầu tháng thì cả tháng được bao nhiêu
  const mtDuKien = coMt
    ? (mt.dt / Number(mt.den.slice(8, 10))) * new Date(Number(mt.thang.slice(0, 4)), Number(mt.thang.slice(5)), 0).getDate()
    : 0;
  const trend = data.trend || {};
  const compareHint = trend.label || 'vs kỳ trước';
  const tonCompareHint = !data.ton_as_of_prev
    ? 'Chưa có snapshot tồn POS trong kỳ (kéo sync tồn)'
    : data.ton_compare_mode === 'in_period'
      ? 'so với đầu kỳ'
      : compareHint;

  return (
    <div className="page-stack overview-page page-refetch-host">
      <RefetchOverlay show={refreshing} />
      <div className={`kpi-row kpi-row-${laDoDa ? 8 : 9} overview-kpi-exec`}>
        <SparkKpi
          label="Tổng SPU"
          tip="Sản phẩm có bán hoặc tồn trong kỳ (theo phân khúc bảng SPU bên dưới)."
          icon={Ico.tag}
          value={fmt.num(k.so_spu)}
          color="#5b4cdb"
          delta={trend.so_spu?.delta}
          deltaSuffix="SPU"
          spark={trend.so_spu?.spark || []}
          compareHint={compareHint}
        />
        <SparkKpi
          label="DT chốt"
          tip="Theo ngày tạo đơn, để nguyên lúc chốt, không trừ đơn hủy / hoàn (riêng đơn TikTok Shop, Shopee Việt Nam hủy khi chưa gửi thì không tính), đơn đổi hàng chỉ tính đơn mới; gồm trang sức, Xi vàng và mã trung gian (card TG là phần tách để cảnh báo). Thành công / Xuất — xem Phễu DT."
          icon={Ico.money}
          value={fmt.money(k.dt)}
          color="#5b4cdb"
          pct={trend.dt?.pct}
          spark={trend.dt?.spark || []}
          compareHint={compareHint}
        />
        <SparkKpi
          label="Số đơn"
          icon={Ico.cart}
          value={fmt.num(k.don)}
          color="#3b82f6"
          pct={trend.don?.pct}
          spark={trend.don?.spark || []}
          compareHint={compareHint}
        />
        <SparkKpi
          label="Số sản phẩm"
          tip="Tổng số lượng SP bán trong kỳ (theo dòng đơn), không tính đơn hủy / hoàn."
          icon={Ico.tag}
          value={fmt.num(k.sl)}
          color="#0f766e"
          pct={trend.sl?.pct}
          spark={trend.sl?.spark || []}
          compareHint={compareHint}
        />
        <SparkKpi
          label="TB/đơn"
          tip={tipTbDon}
          icon={Ico.money}
          value={fmt.money(k.tb_don)}
          color="#0d9488"
          pct={trend.tb_don?.pct}
          spark={trend.tb_don?.spark || []}
          compareHint={compareHint}
        />
        <Kpi
          label="DT mã trung gian"
          tip={tipMaTrungGian(k.dt_trung_gian_ct, "Cảnh báo: doanh thu qua mã trung gian (SP mới / traffic, chưa gắn SPU) — đã nằm trong DT chốt.")}
          hoverTitle={k.dt_trung_gian_ct ? tipMaTrungGian(k.dt_trung_gian_ct) : undefined}
          sub={subMaTrungGian(k.dt_trung_gian_ct)}
          icon={Ico.money}
          value={fmt.money(k.dt_trung_gian)}
          tone="warn"
        />
        <SparkKpi
          label="Tổng SL tồn"
          tip={`${laDoDa ? 'Tồn đồ da' : 'Tồn trang sức'} (ngày ${data.ton_as_of || data.to}); loại hộp/DV/bộ đo ni. «Nhật có VAT» = POS «NHẬT BẢN CÓ VAT».`}
          icon={Ico.box}
          value={fmt.num(tonSl)}
          color="#6366f1"
          pct={trend.sl_ton?.pct}
          spark={trend.sl_ton?.spark || []}
          compareHint={tonCompareHint}
        />
        <SparkKpi
          label="Giá trị tồn"
          tip={`${laDoDa ? 'Tồn đồ da' : 'Tồn trang sức'} (ngày ${data.ton_as_of || data.to}); loại hộp/DV/bộ đo ni.`}
          icon={Ico.box}
          value={fmt.money(gtTon)}
          color="#7c3aed"
          pct={trend.gt_ton?.pct}
          spark={trend.gt_ton?.spark || []}
          compareHint={tonCompareHint}
        />
        {laDoDa ? null : (
          <Kpi
            label="Hàng đang về"
            tip="Bấm để mở Hàng đang về — chỉ PO quá hạn."
            value={fmt.num(k.hang_dang_ve)}
            tone="ok"
            icon={Ico.truck}
            onClick={() => onOpenHangDangVeQuaHan?.()}
          />
        )}
      </div>
      <div className="grid-3 overview-top-charts">
        <div className="card">
          <h2>Giá trị hàng bán theo phân nhóm lượng bán</h2>
          <ChartCanvas draw={drawPkLuongBanDt} />
        </div>
        <div className="card overview-ma-card">
          <h2>Tỷ trọng mã cũ và mã mới</h2>
          {coMt ? (
            <div className="ma-muc-tieu">
              <ChartCanvas draw={drawMa} />
              <div className="ma-cot-phai">
                <div className="ma-chu-thich">
                  {maDonut.labels.map((ten, i) => (
                    <button key={ten} type="button" onClick={() => applyChartFilter({ ma_cu_moi: ten })}>
                      <i style={{ background: MAU_MA[i] }} />
                      {ten}
                    </button>
                  ))}
                </div>
                <div
                  className={`muc-tieu${mtDuKien >= mt.muc_tieu ? '' : ' muc-tieu-hut'}`}
                  title="DT chốt từ mùng 1 đến ngày cuối bộ lọc, so với mục tiêu cả tháng. Dự kiến = trung bình mỗi ngày × số ngày của tháng; đủ mục tiêu thì xanh, không đủ thì đỏ. Lọc Kho thì lấy mục tiêu của thị trường đó; không đổi theo lọc phân khúc, phân nhóm, mã."
                >
                  <div className="muc-tieu-so">{fmt.money(mt.dt)}</div>
                  <div>
                    Mục tiêu T{Number(mt.thang.slice(5))}: {tyGon(mt.muc_tieu)}
                  </div>
                  <div className="muc-tieu-thanh">
                    <span style={{ width: `${Math.min(100, Math.max(0, (mt.dt / mt.muc_tieu) * 100))}%` }} />
                  </div>
                  <div>
                    <b>{fmt.pct(mt.ty_le)}</b> mục tiêu
                  </div>
                  <div className="muc-tieu-phu">Dự kiến: {fmt.money(mtDuKien)}</div>
                </div>
              </div>
            </div>
          ) : (
            <ChartCanvas draw={drawMa} />
          )}
        </div>
        <div className="card">
          <h2>Doanh thu theo ngày</h2>
          <ChartCanvas draw={drawDay} />
        </div>
      </div>
      <div className="grid-2 overview-ton-spu-row">
        <div className="card overview-cocau-card">
          <h2>Cơ cấu giá trị tồn kho</h2>
          <ChartCanvas draw={drawCoCauGtTon} className="overview-cocau-chart" />
        </div>
        <div className="card overview-spu-card">
          <h2>Phân khúc SPU</h2>
          <div className="overview-spu-split">
            <div className="overview-spu-table">
              <DataTable
                wrapClassName="overview-spu-pk-table"
                rows={pkIn}
                footer={pkFooter}
                onRowClick={(r) =>
                  setPkFocus((cur) => (cur === r.phan_khuc ? null : r.phan_khuc))
                }
                rowClassName={(r) => (pkFocus === r.phan_khuc ? 'row-on' : '')}
                columns={[
                  {
                    key: 'phan_khuc',
                    label: 'Phân khúc',
                    render: (r) =>
                      r.phan_khuc === '(trống)' ? (
                        <span title="Chưa gán phân khúc trên dim — bấm để xem mã cần gán, không phải nhóm doanh thu">
                          Trống
                        </span>
                      ) : (
                        r.phan_khuc
                      ),
                  },
                  {
                    key: 'so_ma',
                    label: 'SPU',
                    className: 'num',
                    sort: true,
                    sortValue: (r) => r.so_ma,
                    render: (r) => fmt.num(r.so_ma),
                  },
                  {
                    key: 'dt',
                    label: 'DT kỳ',
                    className: 'num',
                    sort: true,
                    sortValue: (r) => r.dt,
                    render: (r) =>
                      r.phan_khuc === '(trống)' ? (
                        <span className="muted" title="Phân khúc trống không gắn DT kỳ">
                          —
                        </span>
                      ) : (
                        fmt.money(r.dt)
                      ),
                  },
                  {
                    key: 'sl_ban',
                    label: 'Lượng bán',
                    className: 'num',
                    sort: true,
                    sortValue: (r) => r.sl_ban,
                    render: (r) =>
                      r.phan_khuc === '(trống)' ? (
                        <span className="muted">—</span>
                      ) : (
                        fmt.num(r.sl_ban)
                      ),
                  },
                  {
                    key: 'sl_ton',
                    label: 'Lượng tồn',
                    className: 'num',
                    sort: true,
                    sortValue: (r) => r.sl_ton,
                    render: (r) => fmt.num(r.sl_ton),
                  },
                  {
                    key: 'sl_dat',
                    label: 'Đang đặt',
                    className: 'num',
                    sort: true,
                    sortValue: (r) => r.sl_dat,
                    render: (r) => fmt.num(r.sl_dat),
                  },
                  {
                    key: 'gt_ton',
                    label: 'GT tồn',
                    className: 'num',
                    sort: true,
                    sortValue: (r) => r.gt_ton,
                    render: (r) => fmt.money(r.gt_ton),
                  },
                ]}
              />
            </div>
            <div className="overview-spu-donut">
              <ChartCanvas draw={drawSpuPk} />
            </div>
          </div>
        </div>
      </div>
      <div className="grid-2 overview-kho-row overview-tables">
        <div className="card">
          <h2>Doanh thu theo kho</h2>
          <ChartCanvas
            draw={drawKho}
            style={{ minHeight: `${Math.max(168, (data.byKho?.length || 0) * 24 + 28)}px` }}
          />
        </div>
        <div className="card">
          <h2>Chi tiết theo kho</h2>
          <DataTable
            wrapClassName="overview-kho-detail-table"
            rows={data.byKho}
            columns={[
              { key: 'kho', label: 'Kho' },
              {
                key: 'dt',
                label: 'Doanh thu',
                className: 'num',
                sort: true,
                sortValue: (r) => r.dt,
                render: (r) => fmt.money(r.dt),
              },
              {
                key: 'don',
                label: 'Số đơn',
                className: 'num',
                sort: true,
                sortValue: (r) => r.don,
                render: (r) => fmt.num(r.don),
              },
              {
                key: 'sl',
                label: 'Số SP',
                className: 'num',
                sort: true,
                sortValue: (r) => r.sl,
                render: (r) => fmt.num(r.sl),
              },
              {
                key: 'tb_don',
                label: 'TB/đơn',
                tip: tipTbDon,
                className: 'num',
                sort: true,
                sortValue: (r) => r.tb_don,
                render: (r) => fmt.money(r.tb_don),
              },
            ]}
          />
        </div>
      </div>

      {pkFocus ? (
        <div className="card overview-pk-detail">
          <div className="table-card-head">
            <h2>
              Danh sách SPU · <BadgePk pk={pkFocus} /> (
              {pkLoading && !pkDetail ? '…' : fmt.num(pkDetail?.rows?.length ?? pkDetail?.so_ma ?? 0)})
            </h2>
          </div>
          {pkError ? <div className="error">{pkError}</div> : null}
          {pkLoading && !pkDetail ? (
            <PageLoading inline>Đang tải danh sách SPU…</PageLoading>
          ) : null}
          {pkDetail ? (
            <DataTable
              searchPlaceholder="Tìm SPU…"
              rows={pkDetail.rows || []}
              columns={
                pkFocus === '(trống)'
                  ? [
                      {
                        key: 'spu_key',
                        label: 'SPU',
                        search: true,
                        sort: true,
                        sortValue: (r) => r.spu_key,
                      },
                      {
                        key: 'ten_san_pham',
                        label: 'Tên SP',
                        search: true,
                        sort: true,
                        sortValue: (r) => r.ten_san_pham || '',
                        render: (r) =>
                          (r.ten_san_pham && String(r.ten_san_pham).trim()) || '(chưa có tên)',
                      },
                      {
                        key: 'ton',
                        label: 'Tồn',
                        className: 'num',
                        sort: true,
                        sortValue: (r) => r.ton,
                        render: (r) => fmt.num(r.ton),
                      },
                      {
                        key: 'ngay_tao_ma',
                        label: 'Ngày tạo',
                        sort: true,
                        sortValue: (r) => r.ngay_tao_ma || '',
                        render: (r) => r.ngay_tao_ma || '—',
                      },
                      {
                        key: 'ngay_nhap_dau',
                        label: 'Ngày nhập',
                        sort: true,
                        sortValue: (r) => r.ngay_nhap_dau || '',
                        render: (r) => r.ngay_nhap_dau || '—',
                      },
                      { key: 'ly_do', label: 'Ghi chú' },
                    ]
                  : [
                      {
                        key: 'spu_key',
                        label: 'SPU',
                        search: true,
                        sort: true,
                        sortValue: (r) => r.spu_key,
                      },
                      {
                        key: 'ten_san_pham',
                        label: 'Tên SP',
                        render: (r) =>
                          (r.ten_san_pham && String(r.ten_san_pham).trim()) || '(chưa có tên)',
                      },
                      {
                        key: 'sl_30_ngay',
                        label: 'SL bán (30 ngày)',
                        className: 'num',
                        sort: true,
                        sortValue: (r) => r.sl_30_ngay,
                        render: (r) => fmt.num(r.sl_30_ngay),
                      },
                      {
                        key: 'ngay_nhap_dau',
                        label: 'Ngày nhập',
                        sort: true,
                        sortValue: (r) => r.ngay_nhap_dau || '',
                        render: (r) => r.ngay_nhap_dau || '—',
                      },
                      {
                        key: 'ngay_tao_ma',
                        label: 'Ngày tạo',
                        sort: true,
                        sortValue: (r) => r.ngay_tao_ma || '',
                        render: (r) => r.ngay_tao_ma || '—',
                      },
                      {
                        key: 'ton',
                        label: 'Tồn',
                        className: 'num',
                        sort: true,
                        sortValue: (r) => r.ton,
                        render: (r) => fmt.num(r.ton),
                      },
                      { key: 'ly_do', label: 'Tiêu chí xếp' },
                    ]
              }
            />
          ) : null}
        </div>
      ) : null}

      <div className="card overview-bo-card">
        <div className="overview-bo-head">
          <h2>
            Danh sách đang bỏ ({fmt.num((m.bo || []).length)})
          </h2>
          <div className="spu-lookup spu-lookup-inline">
            <label className="muted">Tra mã</label>
            <input
              type="text"
              placeholder="C500391"
              value={lookup}
              onChange={(e) => setLookup(e.target.value)}
            />
          </div>
        </div>
        {lookupHtml ? <div className="spu-lookup-result muted">{lookupHtml}</div> : null}
        <DataTable
          rows={m.bo || []}
          columns={[
            {
              key: 'spu_key',
              label: 'SPU',
              render: (r) => (
                <>
                  {r.spu_key}
                  {r.bo_thu_cong ? (
                    <>
                      {' '}
                      <span className="tag-danger">thủ công</span>
                    </>
                  ) : null}
                </>
              ),
            },
            { key: 'ten_san_pham', label: 'Tên' },
            { key: 'loai_ma', label: 'Loại mã' },
            {
              key: 'sl_ton',
              label: 'SL tồn',
              className: 'num',
              sort: true,
              sortValue: (r) => r.sl_ton,
              render: (r) => fmt.num(r.sl_ton),
            },
            {
              key: 'gt_ton',
              label: 'Giá trị tồn',
              className: 'num',
              sort: true,
              sortValue: (r) => r.gt_ton,
              render: (r) => fmt.money(r.gt_ton),
            },
            {
              key: 'dt',
              label: 'Doanh số',
              className: 'num',
              sort: true,
              sortValue: (r) => r.dt,
              render: (r) => fmt.money(r.dt),
            },
          ]}
        />
      </div>

      {(m.ngoai_le || []).length ? (
        <div className="card overview-ngoai-le-card">
          <h2>Mã ngoại lệ vẫn tính ({fmt.num(m.ngoai_le.length)})</h2>
          <p className="muted overview-ngoai-le-note">
            Mã trông như bị loại nhưng vẫn tính: mã Q (đồ bạc mẫu, đá rời — cửa hàng không dán lại mã được) tính
            doanh thu và tồn bình thường. Dòng đỏ: đá mới tạo mà mã không đầu G — báo phòng mua hàng.
          </p>
          <DataTable
            rows={m.ngoai_le}
            rowClassName={(r) => (r.canh_bao ? 'row-canh-bao' : '')}
            columns={[
              { key: 'spu_key', label: 'SPU' },
              { key: 'ten_san_pham', label: 'Tên' },
              { key: 'phan_khuc', label: 'Phân khúc' },
              { key: 'ly_do', label: 'Lý do' },
              { key: 'tinh_dt', label: 'Tính DT', render: (r) => (r.tinh_dt ? 'Có' : 'Không') },
              { key: 'tinh_ton', label: 'Tính tồn', render: (r) => (r.tinh_ton ? 'Có' : 'Không') },
              {
                key: 'sl_ton',
                label: 'SL tồn',
                className: 'num',
                sort: true,
                sortValue: (r) => r.sl_ton,
                render: (r) => fmt.num(r.sl_ton),
              },
              {
                key: 'gt_ton',
                label: 'Giá trị tồn',
                className: 'num',
                sort: true,
                sortValue: (r) => r.gt_ton,
                render: (r) => fmt.money(r.gt_ton),
              },
            ]}
          />
        </div>
      ) : null}

      {(m.sai_nhom || []).length ? (
        <div className="card overview-ngoai-le-card">
          <h2>Mã nằm sai nhóm, vẫn tính ({fmt.num(m.sai_nhom.length)})</h2>
          <p className="muted overview-ngoai-le-note">
            Nhóm đang xếp theo chữ cái đầu của mã nên không khớp tên gọi. Các mã này vẫn tính đủ doanh thu, tồn và
            phân khúc. Chỉ hiện mã còn tồn hoặc có bán trong kỳ; không gồm hộp, nước rửa, dịch vụ.
          </p>
          <DataTable
            rows={m.sai_nhom}
            columns={[
              { key: 'spu_key', label: 'SPU' },
              { key: 'ten_san_pham', label: 'Tên' },
              { key: 'chung_loai', label: 'Nhóm đang xếp' },
              { key: 'nhom_dung', label: 'Nhóm đúng theo tên' },
              { key: 'phan_khuc', label: 'Phân khúc' },
              {
                key: 'dt',
                label: 'Doanh thu kỳ',
                className: 'num',
                sort: true,
                sortValue: (r) => r.dt,
                render: (r) => fmt.money(r.dt),
              },
              {
                key: 'sl_ton',
                label: 'SL tồn',
                className: 'num',
                sort: true,
                sortValue: (r) => r.sl_ton,
                render: (r) => fmt.num(r.sl_ton),
              },
              {
                key: 'gt_ton',
                label: 'Giá trị tồn',
                className: 'num',
                sort: true,
                sortValue: (r) => r.gt_ton,
                render: (r) => fmt.money(r.gt_ton),
              },
            ]}
          />
        </div>
      ) : null}
    </div>
  );
}

export default memo(Overview);