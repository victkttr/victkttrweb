import 'dotenv/config';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createApiApp } from './server/app.js';

const PORT = Number(process.env['PORT'] || 3000);
const app = createApiApp({ mountApiNotFound: true });

async function startServer() {
  // Frontend Vite middleware in dev, static dist in standalone Node production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`victkttr server running on http://0.0.0.0:${PORT}`);
  });
}

// Only bind a listening socket outside Vercel Serverless runtime
if (!process.env['VERCEL']) {
  startServer().catch((err) => {
    console.error('Failed to start victkttr server:', err);
    process.exit(1);
  });
}

export default app;
