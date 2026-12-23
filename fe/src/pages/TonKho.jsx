import { memo, useEffect, useMemo, useState } from 'react';
import { api, peekApi } from '../lib/api';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import BadgePk from '../components/BadgePk';
import DataTable from '../components/DataTable';
import SparkKpi from '../components/SparkKpi';
import PageLoading, { RefetchOverlay } from '../components/PageLoading';

const PK_ORDER = ['Bán chạy', 'Bán thường', 'Bán chậm', 'Tồn xấu', 'Hàng mới'];

const Ico = {
  money: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v10M9.5 9.5c.8-1 4.5-1.5 4.5 1s-3 1.8-3 2.8 2.8 1.5 4 0" />
    </svg>
  ),
  box: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
    </svg>
  ),
  warn: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M12 3 2 20h20L12 3z" />
      <path d="M12 10v4M12 17h.01" />
    </svg>
  ),
  tag: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M20 12 12 4H5v7l8 8 7-7z" />
      <circle cx="8.5" cy="8.5" r="1.2" />
    </svg>
  ),
};

function pctVsPrev(cur, prev) {
  const a = Number(cur);
  const b = Number(prev);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return 0;
  return (a - b) / b;
}

function heatStyle(rows, key, rgb) {
  const vals = (rows || []).map((r) => Number(r[key]) || 0);
  const min = vals.length ? Math.min(...vals) : 0;
  const max = vals.length ? Math.max(...vals) : 0;
  const span = max - min || 1;
  const [r, g, b] = rgb;
  return (row) => {
    const t = ((Number(row[key]) || 0) - min) / span;
    const a = 0.1 + t * 0.48;
    return { background: `rgba(${r},${g},${b},${a})` };
  };
}

function khoShort(kho) {
  return String(kho || '').replace(/^KHO\s+/i, '') || '—';
}

function TonKho({ filters }) {
  const { data, error, loading, refreshing } = useApi('/api/ton-kho', filters);
  const [cellFocus, setCellFocus] = useState(null);
  const [cellDetail, setCellDetail] = useState(null);
  const [cellLoading, setCellLoading] = useState(false);
  const [cellError, setCellError] = useState('');

  const pks = useMemo(() => {
    if (!data?.matrix?.length) return [];
    const set = new Set(data.matrix.map((r) => r.phan_khuc));
    const ordered = PK_ORDER.filter((p) => set.has(p));
    for (const p of set) if (!ordered.includes(p)) ordered.push(p);
    return ordered;
  }, [data]);
  const khos = useMemo(() => (data ? [...new Set(data.matrix.map((r) => r.kho))] : []), [data]);
  const tonXau = data?.tonXau || [];
  const topBan = data?.topBanChay || [];
  const gop = Boolean(data?.gop_kho);
  const khoCol = gop ? [] : [{ key: 'kho', label: 'Kho', render: (r) => khoShort(r.kho) }];
  const banHeat = useMemo(() => heatStyle(topBan, 'sl_30', [22, 163, 74]), [topBan]);
  const gtHeat = useMemo(() => heatStyle(tonXau, 'gt', [220, 38, 38]), [tonXau]);

  useEffect(() => {
    if (!cellFocus) {
      setCellDetail(null);
      setCellError('');
      setCellLoading(false);
      return undefined;
    }
    let cancelled = false;
    const q = { ...filters, kho: cellFocus.kho, kho_loc: filters?.kho || 'All', phan_khuc: cellFocus.phan_khuc };
    const cached = peekApi('/api/ton-kho-chitiet', q);
    setCellDetail(cached);
    setCellLoading(!cached);
    setCellError('');
    api('/api/ton-kho-chitiet', q)
      .then((res) => {
        if (cancelled) return;
        setCellDetail(res);
        setCellLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setCellError(String(e.message || e));
        setCellLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cellFocus, filters]);

  if (error && !data) return <div className="error">{error}</div>;
  if (!data) {
    if (loading) return <PageLoading />;
    return <div className="loading">Không có dữ liệu.</div>;
  }

  const k = data.kpi || {};
  const trend = data.trend || {};
  const hasPrev = Boolean(data.asOfPrev);
  const compareHint =
    data.ton_compare_mode === 'in_period'
      ? `đầu → cuối kỳ tồn (${data.asOfPrev} → ${data.asOf})`
      : hasPrev
        ? data.compare_label || trend.label || 'cùng kỳ tháng trước'
        : null;
  const cell = (kho, pk) => data.matrix.find((r) => r.kho === kho && r.phan_khuc === pk);
  const pctGt = hasPrev ? pctVsPrev(k.gt, k.gt_truoc) : null;
  const pctSl = hasPrev ? pctVsPrev(k.sl, k.sl_truoc) : null;
  const pctXauShare = hasPrev
    ? pctVsPrev(k.pct_gt_xau, k.gt_truoc > 0 ? k.gt_xau_truoc / k.gt_truoc : 0)
    : null;
  const pctMaXau = hasPrev ? pctVsPrev(k.so_ma_xau, k.so_ma_xau_truoc) : null;

  return (
    <div className="page-stack tk-page page-refetch-host">
      <RefetchOverlay show={refreshing} />
      {k.ton_dau_ky != null ? (
        <div className="kpi-row kpi-row-3">
          <SparkKpi
            label="Tồn đầu kỳ"
            tip="Tồn đầu ngày snapshot đầu tiên trong kỳ · lọc dim Sản phẩm (bỏ TG/DV/Hàng mới/hộp)."
            icon={Ico.box}
            value={fmt.num(k.ton_dau_ky)}
            color="#64748b"
            spark={[]}
          />
          <SparkKpi
            label="Nhập trong kỳ"
            tip="Sum import_qty trong kỳ · cùng lọc dim."
            icon={Ico.box}
            value={fmt.num(k.nhap_trong_ky)}
            color="#0f766e"
            spark={[]}
          />
          <SparkKpi
            label="Xuất trong kỳ"
            tip="Sum xuất POS trong kỳ · cùng lọc dim."
            icon={Ico.box}
            value={fmt.num(Math.abs(k.xuat_trong_ky || 0))}
            color="#c2410c"
            spark={[]}
          />
        </div>
      ) : null}
      <div className="kpi-row kpi-row-4">
        <SparkKpi
          label="GT tồn cuối kỳ"
          icon={Ico.money}
          value={fmt.money(k.gt)}
          color="#5b4cdb"
          pct={pctGt}
          spark={trend.gt?.spark || []}
          compareHint={compareHint}
        />
        <SparkKpi
          label="SL tồn cuối kỳ"
          icon={Ico.box}
          value={fmt.num(k.sl)}
          color="#3b82f6"
          pct={pctSl}
          spark={trend.sl?.spark || []}
          compareHint={compareHint}
        />
        <SparkKpi
          label="% GT tồn xấu"
          tip="GT tồn xấu / GT tồn cuối kỳ (phân khúc theo SL bán 30 ngày; chế tác 60 ngày)."
          icon={Ico.warn}
          tone="warn"
          value={fmt.pct(k.pct_gt_xau)}
          color="#ea580c"
          pct={pctXauShare}
          spark={trend.gt?.spark || []}
          compareHint={compareHint}
        />
        <SparkKpi
          label={gop ? 'Số mã tồn xấu' : 'SPU × kho tồn xấu'}
          tip={
            gop
              ? 'Số SPU còn tồn mà không bán được ở kho nào trong 30 ngày (chế tác 60 ngày). Mã mới tạo chưa đủ số ngày đó nằm ở «Hàng mới».'
              : 'Số cặp SPU × kho phân loại Tồn xấu (cùng SPU ở 2 kho đếm 2).'
          }
          icon={Ico.tag}
          value={fmt.num(k.so_ma_xau)}
          color="#dc2626"
          pct={pctMaXau}
          spark={[]}
          compareHint={compareHint}
        />
      </div>

      <div className="card">
        <h2>{gop ? 'Phân khúc tồn (gộp tất cả kho)' : 'Phân khúc theo kho'}</h2>
        <div className="table-wrap tk-matrix">
          <table className="data">
            <thead>
              <tr>
                <th>Kho</th>
                {pks.map((p) => (
                  <th key={p} className="num">
                    {p}
                  </th>
                ))}
                <th className="num">Tổng SL</th>
                <th className="num">Tổng GT</th>
              </tr>
            </thead>
            <tbody>
              {khos.map((kho) => {
                let sumSl = 0;
                let sumGt = 0;
                return (
                  <tr key={kho}>
                    <td>{gop && filters?.kho && filters.kho !== 'All' ? khoShort(filters.kho) : khoShort(kho)}</td>
                    {pks.map((pk) => {
                      const c = cell(kho, pk);
                      const sl = c ? Number(c.sl) : 0;
                      const gt = c ? Number(c.gt) : 0;
                      sumSl += sl;
                      sumGt += gt;
                      const on = cellFocus?.kho === kho && cellFocus?.phan_khuc === pk;
                      return (
                        <td key={pk} className="num">
                          {c ? (
                            <button
                              type="button"
                              className={`tk-cell${on ? ' on' : ''}`}
                              onClick={() =>
                                setCellFocus((cur) =>
                                  cur?.kho === kho && cur?.phan_khuc === pk ? null : { kho, phan_khuc: pk }
                                )
                              }
                            >
                              {fmt.num(c.sl)}
                              <span className="muted">{fmt.money(c.gt)}</span>
                              {gop && c.so_ma != null ? <span className="muted">{fmt.num(c.so_ma)} mã</span> : null}
                            </button>
                          ) : (
                            '—'
                          )}
                        </td>
                      );
                    })}
                    <td className="num">
                      <b>{fmt.num(sumSl)}</b>
                    </td>
                    <td className="num">
                      <b>{fmt.money(sumGt)}</b>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {cellFocus ? (
        <div className="card">
          <div className="table-card-head">
            <h2>
              SPU · {khoShort(cellFocus.kho)} · <BadgePk pk={cellFocus.phan_khuc} /> (
              {cellLoading && !cellDetail ? '…' : fmt.num(cellDetail?.rows?.length ?? cellDetail?.so_ma ?? 0)})
            </h2>
          </div>
          {cellError ? <div className="error">{cellError}</div> : null}
          {cellLoading && !cellDetail ? (
            <PageLoading inline>Đang tải danh sách SPU…</PageLoading>
          ) : null}
          {cellDetail ? (
            <DataTable
              searchPlaceholder="Tìm SPU…"
              wrapClassName="tk-detail-table"
              rows={cellDetail.rows || []}
              columns={[
                {
                  key: 'spunew',
                  label: 'SPU',
                  search: true,
                  searchValue: (r) => r.spunew || r.spu_key || '',
                  render: (r) => r.spunew || r.spu_key || '',
                },
                { key: 'ten_san_pham', label: 'Tên sản phẩm' },
                { key: 'chung_loai', label: 'Phân nhóm' },
                {
                  key: 'sl',
                  label: 'SL tồn',
                  className: 'num',
                  sort: true,
                  sortValue: (r) => r.sl,
                  render: (r) => fmt.num(r.sl),
                },
                {
                  key: 'gt',
                  label: 'GT tồn',
                  className: 'num',
                  sort: true,
                  sortValue: (r) => r.gt,
                  render: (r) => fmt.moneyFull(r.gt),
                },
                {
                  key: 'dang_ve',
                  label: 'Đang về',
                  className: 'num',
                  sort: true,
                  sortValue: (r) => r.dang_ve,
                  render: (r) => fmt.num(r.dang_ve),
                },
                {
                  key: 'ton_du_kien',
                  label: 'Tồn dự kiến',
                  className: 'num',
                  sort: true,
                  sortValue: (r) => r.ton_du_kien,
                  render: (r) => fmt.num(r.ton_du_kien),
                },
              ]}
            />
          ) : null}
        </div>
      ) : null}

      <div className="tk-top-grid">
      <div className="card">
        <h2>Top bán chạy (bán 30 ngày)</h2>
        <DataTable
          searchPlaceholder="Tìm SPU…"
          wrapClassName="tk-xau-table"
          rows={topBan}
          columns={[
            {
              key: 'spunew',
              label: 'SPU',
              search: true,
              searchValue: (r) => r.spunew || r.spu_key || '',
              render: (r) => r.spunew || r.spu_key || '',
            },
            { key: 'ten_san_pham', label: 'Tên sản phẩm' },
            ...khoCol,
            {
              key: 'sl_30',
              label: 'Bán 30N',
              className: 'num heat-cell',
              sort: true,
              cellStyle: banHeat,
              render: (r) => fmt.num(r.sl_30),
            },
            {
              key: 'sl',
              label: 'SL tồn',
              className: 'num',
              sort: true,
              render: (r) => (r.sl > 0 ? fmt.num(r.sl) : <b style={{ color: 'var(--danger)' }}>Hết</b>),
            },
            { key: 'gt', label: 'GT tồn', className: 'num', sort: true, render: (r) => fmt.money(r.gt) },
            { key: 'dang_ve', label: 'Đang về', className: 'num', sort: true, render: (r) => fmt.num(r.dang_ve) },
          ]}
        />
      </div>
      <div className="card">
        <h2>Top tồn xấu (giá trị tồn cao nhất)</h2>
        <DataTable
          searchPlaceholder="Tìm SPU…"
          wrapClassName="tk-xau-table"
          rows={tonXau}
          columns={[
            {
              key: 'spunew',
              label: 'SPU',
              search: true,
              searchValue: (r) => r.spunew || r.spu_key || '',
              render: (r) => r.spunew || r.spu_key || '',
            },
            { key: 'ten_san_pham', label: 'Tên sản phẩm' },
            ...khoCol,
            {
              key: 'sl',
              label: 'SL tồn',
              className: 'num',
              sort: true,
              sortValue: (r) => r.sl,
              render: (r) => fmt.num(r.sl),
            },
            {
              key: 'gt',
              label: 'GT tồn',
              className: 'num heat-cell',
              sort: true,
              sortValue: (r) => r.gt,
              cellStyle: gtHeat,
              render: (r) => fmt.moneyFull(r.gt),
            },
            {
              key: 'dang_ve',
              label: 'Đang về',
              className: 'num',
              sort: true,
              sortValue: (r) => r.dang_ve,
              render: (r) => fmt.num(r.dang_ve),
            },
          ]}
        />
      </div>
      </div>
    </div>
  );
}

export default memo(TonKho);
