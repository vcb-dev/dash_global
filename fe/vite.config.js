import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { host: '0.0.0.0', port: 5173, strictPort: true },
  // Vite 6 default = Safari/iOS ≥16.4 → iPhone cũ trắng màn hình.
  // Hạ target để Safari/iOS 13+ (còn native ESM) chạy được.
  build: {
    target: ['es2019', 'safari13', 'ios13'],
    cssTarget: ['safari13', 'ios13'],
    rollupOptions: {
      output: {
        // Tách vendor để cache riêng: react-dom và chart.js (nặng) thành chunk
        // riêng, dùng lại giữa các page-chunk lazy thay vì gộp vào bundle đầu.
        manualChunks: {
          react: ['react', 'react-dom'],
          chart: ['chart.js', 'chartjs-plugin-datalabels'],
        },
      },
    },
  },
});
