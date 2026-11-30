import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

class RootErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('App crash', error, info);
  }

  render() {
    if (this.state.error) {
      const msg = this.state.error?.message || String(this.state.error);
      return (
        <div
          style={{
            minHeight: '100vh',
            padding: 24,
            fontFamily: 'system-ui, -apple-system, sans-serif',
            background: '#eef2f6',
            color: '#1b3a4b',
          }}
        >
          <h1 style={{ fontSize: 18, margin: '0 0 8px' }}>Không tải được trang</h1>
          <p style={{ margin: '0 0 12px', color: '#5b6b7a', fontSize: 14 }}>
            Thử tải lại. Nếu vẫn lỗi trên Safari, gửi ảnh màn hình hoặc nội dung lỗi bên dưới.
          </p>
          <pre
            style={{
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              background: '#fff',
              border: '1px solid #d8dee6',
              borderRadius: 10,
              padding: 12,
              fontSize: 12,
            }}
          >
            {msg}
          </pre>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              marginTop: 14,
              padding: '10px 14px',
              borderRadius: 10,
              border: '0',
              background: '#252e80',
              color: '#fff',
              fontWeight: 700,
            }}
          >
            Tải lại
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  </React.StrictMode>
);
