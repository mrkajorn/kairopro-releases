import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { marketApiPlugin } from './server/marketApi';

export default defineConfig({
  plugins: [react(), tailwindcss(), marketApiPlugin()],
  build: {
    chunkSizeWarningLimit: 750,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('react-dom') || id.includes('/react/')) return 'vendor-react';
          if (id.includes('framer-motion') || id.includes('motion-dom')) return 'vendor-motion';
          if (id.includes('lightweight-charts')) return 'vendor-charts';
          if (id.includes('tesseract')) return 'vendor-ocr';
          if (id.includes('qrcode')) return 'vendor-qr';
          if (id.includes('lucide-react')) return 'vendor-icons';
          if (id.includes('@mlc-ai/web-llm')) return 'vendor-webllm';
        },
      },
    },
  },
  server: {
    watch: {
      ignored: ['**/.universe-cache.json', '**/tsconfig.tsbuildinfo', '**/server/**'],
    },
  },
});
