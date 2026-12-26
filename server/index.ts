import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './app.ts';
import { closeDb, getDb } from './db/connection.ts';
import { seedDatabase } from './db/seed.ts';

const port = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';
const distDir = path.resolve(process.cwd(), 'dist');

async function startServer(): Promise<void> {
  const db = getDb();
  seedDatabase(db);

  let viteClose: (() => Promise<void>) | null = null;
  let viteMiddlewares: express.RequestHandler | null = null;

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    viteClose = () => vite.close();
    viteMiddlewares = vite.middlewares;
  }

  const app = createApp({
    db,
    mountFrontend: (expressApp) => {
      if (isProduction) {
        if (fs.existsSync(distDir)) {
          expressApp.use(express.static(distDir, { index: false }));
          expressApp.get('*', (req, res, next) => {
            if (
              req.path.startsWith('/api/') ||
              req.path === '/api' ||
              req.path.startsWith('/mcp') ||
              req.path === '/health'
            ) {
              next();
              return;
            }
            const indexPath = path.join(distDir, 'index.html');
            if (fs.existsSync(indexPath)) {
              res.sendFile(indexPath);
            } else {
              res.status(404).send('Frontend build not found. Run npm run build first.');
            }
          });
        } else {
          expressApp.get('*', (req, res, next) => {
            if (
              req.path.startsWith('/api/') ||
              req.path === '/api' ||
              req.path.startsWith('/mcp') ||
              req.path === '/health'
            ) {
              next();
              return;
            }
            res.status(503).send('Frontend build missing. Run npm run build first.');
          });
        }
      } else if (viteMiddlewares) {
        expressApp.use((req, res, next) => {
          if (
            req.path.startsWith('/api/') ||
            req.path === '/api' ||
            req.path.startsWith('/mcp') ||
            req.path === '/health'
          ) {
            next();
            return;
          }
          viteMiddlewares!(req, res, next);
        });
      }
    },
  });

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(
      `Twiggy Genie server (${isProduction ? 'production' : 'development'}) listening on http://localhost:${port}`,
    );
  });

  function shutdown() {
    server.close(async () => {
      if (typeof app.locals.closeMcpSessions === 'function') {
        await app.locals.closeMcpSessions();
      }
      if (viteClose) {
        await viteClose();
      }
      closeDb();
      process.exit(0);
    });
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start Twiggy Genie server:', err);
  process.exit(1);
});
