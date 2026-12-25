import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Vendor splits: React (every page) stays apart from heavy, page-specific libraries so the landing page
// never downloads three.js / framer-motion / socket.io up front.
const VENDOR_GROUPS = [
  ['three', /node_modules\/(three|@react-three|react-reconciler|its-fine|suspend-react|zustand|use-sync-external-store)\//],
  ['react', /node_modules\/(react|react-dom|scheduler|react-router|react-router-dom|@remix-run)\//],
  ['motion', /node_modules\/(framer-motion|motion-dom|motion-utils)\//],
  ['socket', /node_modules\/(socket\.io-client|engine\.io-client|engine\.io-parser|socket\.io-parser|@socket\.io|xmlhttprequest-ssl|debug|ms)\//],
  ['pdf', /node_modules\/(pdf-lib|@pdf-lib|pako|tslib)\//],
  ['pdfjs', /node_modules\/pdfjs-dist\//],
  ['icons', /node_modules\/lucide-react\//],
  ['toast', /node_modules\/(react-hot-toast|goober)\//],
];

/**
 * The landing page is the most visited first load: preload its chunk (and the shared chunks it imports)
 * from index.html, so it downloads together with React instead of after it (saves a round trip on 3G).
 */
function preloadLanding() {
  return {
    name: 'dp-preload-landing',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        if (!ctx.bundle) return html;
        const chunks = Object.values(ctx.bundle).filter((c) => c.type === 'chunk');
        const landing = chunks.find((c) => c.facadeModuleId && c.facadeModuleId.replace(/\\/g, '/').endsWith('src/pages/Landing.jsx'));
        if (!landing) return html;
        const files = new Set();
        const walk = (c) => {
          if (!c || files.has(c.fileName)) return;
          files.add(c.fileName);
          c.imports.forEach((f) => walk(ctx.bundle[f]));
        };
        walk(landing);
        const tags = [...files].filter((f) => !html.includes(f)).map((f) => `<link rel="modulepreload" crossorigin href="/${f}">`);
        return html.replace('</head>', `    ${tags.join('\n    ')}\n  </head>`);
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), preloadLanding()],
  server: {
    port: 5173,
    host: true,
    proxy: { '/api': { target: 'http://localhost:5000', changeOrigin: true } },
  },
  build: {
    target: 'es2020',
    cssCodeSplit: true,
    chunkSizeWarningLimit: 900, // only the lazy three.js chunk (desktop hero) is this big
    modulePreload: { polyfill: true },
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          const hit = VENDOR_GROUPS.find(([, rx]) => rx.test(id));
          return hit ? hit[0] : 'vendor';
        },
      },
    },
  },
});
