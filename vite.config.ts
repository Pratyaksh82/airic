import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { vivaApiDevPlugin } from './src/server/vivaApiPlugin';

export default defineConfig({
  plugins: [react(), vivaApiDevPlugin()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          vendor_react: ['react', 'react-dom', 'lucide-react'],
          vendor_vision: ['@mediapipe/tasks-vision'],
          vendor_pdf: ['jspdf', 'jspdf-autotable']
        }
      }
    }
  },
  server: {
    port: 5175,
    host: true
  }
});
