import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const localHost = '127.0.0.1';
const localPort = 5173;
const localOrigin = `https://${localHost}:${localPort}`;
const apiPrefix = '/api/v1';
const apiMatch = '^/api/v1(?:/|\\?|$)';
const apiPath = new RegExp(apiMatch);
const allowedMethods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

function awsLocalOptions() {
  const upstream = process.env.ECOCLASS_API_UPSTREAM;
  const key = process.env.ECOCLASS_TLS_KEY;
  const cert = process.env.ECOCLASS_TLS_CERT;
  if (!upstream || !/^https:\/\/k8fpj06e37\.execute-api\.us-east-1\.amazonaws\.com$/.test(upstream)) {
    throw new Error('ECOCLASS_API_UPSTREAM phải là origin HTTPS chính thức của EcoClass.');
  }
  if (!key || !cert) {
    throw new Error('Cần ECOCLASS_TLS_KEY và ECOCLASS_TLS_CERT để chạy HTTPS cục bộ.');
  }
  return { upstream, https: { key: readFileSync(key), cert: readFileSync(cert) } };
}

function guardLocalApi(upstream: string): Plugin {
  return {
    name: 'ecoclass-local-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? '';
        if (req.headers.host !== `${localHost}:${localPort}` || !url.startsWith('/') || url.startsWith('//')) {
          res.writeHead(400, { 'Cache-Control': 'no-store' }).end();
          return;
        }
        if (!apiPath.test(url)) {
          next();
          return;
        }

        const path = url.split('?', 1)[0];
        if (path.includes('//') || /\\|%(?:2e|2f|5c|25)|(?:^|\/)\.{1,2}(?:\/|$)/i.test(path)) {
          res.writeHead(400, { 'Cache-Control': 'no-store' }).end();
          return;
        }
        const method = req.method ?? '';
        if (!allowedMethods.has(method)) {
          res.writeHead(405, { 'Cache-Control': 'no-store' }).end();
          return;
        }

        const origin = req.headersDistinct.origin;
        if ((origin || method !== 'GET') && (origin?.length !== 1 || origin[0] !== localOrigin)) {
          res.writeHead(403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({
            code: 'ORIGIN_FORBIDDEN',
            message: 'Origin không được phép tại proxy cục bộ.',
            correlationId: 'local-api-origin',
          }));
          return;
        }

        // Chỉ chuyển Origin đã xác minh sang hostname mà API chính thức chấp nhận.
        // Cookie và CSRF do trình duyệt gửi vẫn được backend kiểm tra.
        if (origin) req.headers.origin = upstream;
        next();
      });
    },
  };
}

export default defineConfig(({ command, mode, isPreview }) => {
  const localAws = command === 'serve' && !isPreview && mode === 'aws-local' ? awsLocalOptions() : undefined;
  return {
    plugins: [react(), tailwindcss(), ...(localAws ? [guardLocalApi(localAws.upstream)] : [])],
    define: localAws ? {
      'import.meta.env.VITE_API_MODE': JSON.stringify('aws'),
      'import.meta.env.VITE_API_BASE_URL': JSON.stringify(apiPrefix),
    } : undefined,
    server: {
      port: localPort,
      strictPort: Boolean(localAws),
      ...(localAws && {
        host: localHost,
        https: localAws.https,
        cors: false,
        proxy: {
          [apiMatch]: {
            target: localAws.upstream,
            changeOrigin: true,
            secure: true,
            timeout: 20_000,
            proxyTimeout: 15_000,
            configure(proxy) {
              proxy.on('proxyReq', (outgoing, incoming) => {
                const deadline = setTimeout(() => {
                  outgoing.destroy(Object.assign(new Error('AWS API timeout'), { code: 'ETIMEDOUT' }));
                }, 15_000);
                outgoing.once('response', () => clearTimeout(deadline));
                outgoing.once('close', () => clearTimeout(deadline));
                incoming.once('aborted', () => outgoing.destroy());
              });
              proxy.on('error', (error, _request, response) => {
                if (!response || !('writeHead' in response) || response.headersSent || response.writableEnded) return;
                const timedOut = (error as NodeJS.ErrnoException).code === 'ETIMEDOUT';
                response.writeHead(timedOut ? 504 : 502, {
                  'Content-Type': 'application/json',
                  'Cache-Control': 'no-store',
                });
                response.end(JSON.stringify({
                  code: timedOut ? 'AWS_UPSTREAM_TIMEOUT' : 'AWS_UPSTREAM_UNAVAILABLE',
                  message: 'Proxy cục bộ không nhận được phản hồi hợp lệ từ API AWS.',
                  correlationId: 'local-api-upstream',
                }));
              });
              proxy.on('proxyRes', (response) => {
                response.headers['cache-control'] = 'no-store';
              });
            },
          },
        },
      }),
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            'react-vendor': ['react', 'react-dom', 'react-router-dom'],
            'charts-vendor': ['recharts'],
            'icons-vendor': ['lucide-react'],
          },
        },
      },
    },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      css: true,
    },
  };
});
