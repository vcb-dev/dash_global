import { useDeferredValue, useMemo, useState } from 'react';

// Chỉ vẽ từng đợt dòng; tìm kiếm / sắp xếp vẫn chạy trên toàn bộ dữ liệu.
const PAGE_SIZE = 100;
const COLLATOR = new Intl.Collator('vi');

export default function DataTable({
  columns,
  rows,
  searchPlaceholder = 'Tìm…',
  footer,
  wrapClassName = '',
  onRowClick,
  rowClassName,
  pageSize = PAGE_SIZE,
}) {
  const [sort, setSort] = useState({ key: null, dir: 'desc' });
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(pageSize);
  // Ô nhập phản hồi ngay, việc lọc bảng chạy sau.
  const deferredQ = useDeferredValue(q);
  // columns thường truyền inline (mảng mới mỗi lần render) — chỉ lọc/sắp lại khi cấu hình cột thực sự đổi.
  const colSig = columns.map((c) => `${c.key}:${c.search ? 1 : 0}:${c.sort ? 1 : 0}`).join('|');

  const visible = useMemo(() => {
    let list = rows || [];
    const query = deferredQ.trim().toUpperCase();
    const searchCols = columns.filter((c) => c.search);
    if (query && searchCols.length) {
      list = list.filter((row) =>
        searchCols.some((c) => String(c.searchValue ? c.searchValue(row) : row[c.key] || '').toUpperCase().includes(query))
      );
    }
    if (sort.key) {
      const col = columns.find((c) => c.key === sort.key);
      const dir = sort.dir === 'asc' ? 1 : -1;
      list = [...list].sort((a, b) => {
        const va = col?.sortValue ? col.sortValue(a) : a[sort.key];
        const vb = col?.sortValue ? col.sortValue(b) : b[sort.key];
        const na = Number(va);
        const nb = Number(vb);
        if (Number.isFinite(na) && Number.isFinite(nb)) return (na - nb) * dir;
        return COLLATOR.compare(String(va ?? ''), String(vb ?? '')) * dir;
      });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, deferredQ, sort, colSig]);

  function toggleSort(col) {
    if (!col.sort) return;
    setLimit(pageSize);
    setSort((s) =>
      s.key === col.key ? { key: col.key, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { key: col.key, dir: 'desc' }
    );
  }

  return (
    <div className={`table-wrap ${wrapClassName}`.trim()}>
      <table className="data">
        <thead>
          <tr>
            {columns.map((col) => {
              const sorted = sort.key === col.key;
              const className = [col.className, col.sort ? 'th-sort' : '', sorted ? `sorted ${sort.dir}` : '']
                .filter(Boolean)
                .join(' ');
              return (
                <th
                  key={col.key}
                  className={className}
                  title={col.tip || undefined}
                  onClick={() => toggleSort(col)}
                >
                  {col.search ? (
                    <div className="th-search-wrap">
                      <span className="th-label" title={col.tip || undefined}>
                        {col.sort ? <span className="sort-ind" aria-hidden="true" /> : null}
                        {col.label}
                      </span>
                      <input
                        className="th-search-input"
                        type="search"
                        placeholder={searchPlaceholder}
                        value={q}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          setQ(e.target.value);
                          setLimit(pageSize);
                        }}
                      />
                    </div>
                  ) : (
                    <>
                      {col.headIcon || (col.sort ? <span className="sort-ind" aria-hidden="true" /> : null)}
                      <span className="th-label" title={col.tip || undefined}>
                        {col.label}
                        {col.tip ? <span className="th-tip"> ⓘ</span> : null}
                      </span>
                    </>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {!visible.length ? (
            <tr>
              <td colSpan={columns.length} style={{ textAlign: 'center', padding: 14, color: '#5b6b7a' }}>
                Không có dòng phù hợp
              </td>
            </tr>
          ) : (
            visible.slice(0, limit).map((row, i) => (
              <tr
                key={row._key || i}
                className={[onRowClick ? 'row-click' : '', rowClassName ? rowClassName(row) : '']
                  .filter(Boolean)
                  .join(' ') || undefined}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={col.className || ''}
                    style={col.cellStyle ? col.cellStyle(row) : undefined}
                  >
                    {col.render ? col.render(row) : row[col.key]}
                  </td>
                ))}
              </tr>
            ))
          )}
          {visible.length > limit ? (
            <tr className="row-more">
              <td colSpan={columns.length}>
                <button type="button" onClick={() => setLimit((n) => n + PAGE_SIZE)}>
                  Xem thêm ({limit}/{visible.length} dòng)
                </button>
              </td>
            </tr>
          ) : null}
        </tbody>
        {footer ? (
          <tfoot>
            <tr className="row-total">
              {footer.map((cell, i) => (
                <td key={i} className={cell.className || ''} colSpan={cell.colSpan || undefined}>
                  {cell.content}
                </td>
              ))}
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}
