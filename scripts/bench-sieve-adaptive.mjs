import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  server: {
    host: '127.0.0.1',
    port: 46932,
    strictPort: true,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
});
await server.listen();
server.printUrls();
