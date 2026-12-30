import { memo } from 'react';
import { getCurrentProject } from '../lib/api';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import Kpi from '../components/Kpi';
import { tipMaTrungGian, subMaTrungGian } from '../lib/maTrungGian';
import SparkKpi from '../components/SparkKpi';
import KpiGhiChu from '../components/KpiGhiChu';
import { KpiNhom80, KpiSpuCoBan, PhanKhucNhom, TopSpu } from '../components/SanPhamPhan';
import PageLoading, { RefetchOverlay } from '../components/PageLoading';

const Ico = {
  money: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v10M9.5 9.5c.8-1 4.5-1.5 4.5 1s-3 1.8-3 2.8 2.8 1.5 4 0" />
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

function SanPham({ filters, project }) {
  const isGlobal = project === 'global';
  const { data, error, loading, refreshing } = useApi('/api/san-pham', filters);
  // Ô DT đầu trang lấy thẳng từ Tổng quan để số tiền và % luôn trùng với «DT chốt» bên đó.
  const { data: tongQuan, error: loiTongQuan, refreshing: dangTaiTq } = useApi('/api/overview', filters);

  if (error && !data) return <div className="error">{error}</div>;
  if (!data) {
    if (loading) return <PageLoading />;
    return <div className="loading">Không có dữ liệu.</div>;
  }

  const k = data.kpi || {};
  const trend = data.trend || {};
  const laDoDa = getCurrentProject() === 'do_da';
  const compareHint = data.compare_label || trend.label || 'cùng kỳ tháng trước';
  const dtChot = tongQuan?.kpi?.dt;
  const pctXivang =
    trend.dt_xivang?.pct != null
      ? Number(trend.dt_xivang.pct)
      : pctVsPrev(k.dt_xivang, k.dt_xivang_truoc);

  return (
    <div className="page-stack sp-page page-refetch-host">
      <RefetchOverlay show={refreshing || dangTaiTq} />
      <div className={`kpi-row kpi-row-${laDoDa ? 4 : 5}`}>
        <SparkKpi
          label="DT chốt"
          tip="Trùng với DT chốt ở Tổng quan, gồm cả DT mã trung gian. Các bảng, biểu đồ bên dưới chỉ chia phần đã có mã sản phẩm (không gồm mã trung gian)."
          icon={Ico.money}
          value={dtChot != null ? fmt.money(dtChot) : loiTongQuan ? '—' : '…'}
          color="#5b4cdb"
          pct={tongQuan?.trend?.dt?.pct}
          spark={tongQuan?.trend?.dt?.spark || []}
          compareHint={compareHint}
        />
        <KpiSpuCoBan data={data} compareHint={compareHint} />
        {laDoDa ? null : (
          <Kpi
            label="DT mã trung gian"
            tip={tipMaTrungGian(k.dt_trung_gian_ct, "Đã nằm trong DT chốt, không nằm trong các bảng, biểu đồ bên dưới.")}
            hoverTitle={k.dt_trung_gian_ct ? tipMaTrungGian(k.dt_trung_gian_ct) : undefined}
            sub={subMaTrungGian(k.dt_trung_gian_ct)}
            icon={Ico.tag}
            tone="warn"
            value={fmt.money(k.dt_trung_gian)}
          />
        )}
        <SparkKpi
          label="DT XIVANGVANG"
          tip="Đã gồm trong DT chốt."
          icon={Ico.tag}
          value={fmt.money(k.dt_xivang)}
          color="#0f766e"
          pct={pctXivang}
          spark={trend.dt_xivang?.spark || []}
          compareHint={compareHint}
        />
        <KpiNhom80 data={data} compareHint={compareHint} />
      </div>
      <KpiGhiChu label={compareHint} />

      <PhanKhucNhom data={data} filters={filters} isGlobal={isGlobal} />

      <TopSpu data={data} isGlobal={isGlobal} />
    </div>
  );
}

export default memo(SanPham);
