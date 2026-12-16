/** Màn hình / khối đang tải — spinner tròn + dòng chữ. */
export default function PageLoading({ children = 'Đang tải…', inline = false, className = '' }) {
  const root = ['page-loading', inline ? 'page-loading-inline' : '', className].filter(Boolean).join(' ');
  return (
    <div className={root} role="status" aria-live="polite" aria-busy="true">
      <div className="page-loading-spinner" aria-hidden="true" />
      {children != null && children !== false ? (
        <p className="page-loading-msg">{children}</p>
      ) : null}
    </div>
  );
}