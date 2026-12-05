import express, { Request, Response, NextFunction } from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

dotenv.config();
process.env.DISABLE_HMR = 'true';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const portArgIndex = process.argv.indexOf('--port');
const hostArgIndex = process.argv.indexOf('--host');

const PORT =
  portArgIndex !== -1 && process.argv[portArgIndex + 1]
    ? parseInt(process.argv[portArgIndex + 1], 10)
    : process.env.DEFAULT_APP_PORT
    ? parseInt(process.env.DEFAULT_APP_PORT, 10)
    : 3000;

const HOST =
  hostArgIndex !== -1 && process.argv[hostArgIndex + 1]
    ? process.argv[hostArgIndex + 1]
    : '0.0.0.0';

app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

let healthProvider: (() => unknown) | null = null;

// Instant healthcheck endpoint — responds immediately even while routes & Vite warm up
app.get(['/health', '/api/health'], (_req: Request, res: Response) => {
  if (healthProvider) {
    return res.json(healthProvider());
  }
  return res.json({
    status: 'OPTIMAL',
    starting: true,
    uptimeSeconds: Math.round(process.uptime()),
  });
});

// Router populated once registerRoutes loads, and frontend handler populated once Vite/static loads
const apiRouter = express.Router();
let frontendHandler: ((req: Request, res: Response, next: NextFunction) => void) | null = null;

const isProduction = process.env.NODE_ENV === 'production';

const readyPromise: Promise<void> = (async () => {
  const routesTask = import('./src/server/registerRoutes.ts').then((mod) => {
    mod.registerApiRoutes(apiRouter);
    healthProvider = mod.getHealthStats;
  });

  const frontendTask = (async () => {
    if (!isProduction) {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true, hmr: false, ws: false },
        appType: 'spa',
      });

      const spaFallback = async (req: Request, res: Response, next: NextFunction) => {
        const url = req.originalUrl;
        if (url.startsWith('/api/') || url.includes('.')) {
          return next();
        }
        try {
          const indexPath = path.resolve(__dirname, 'index.html');
          let template = fs.readFileSync(indexPath, 'utf-8');
          template = await vite.transformIndexHtml(url, template);
          res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
        } catch (e) {
          next(e);
        }
      };

      frontendHandler = (req, res, next) => {
        vite.middlewares(req, res, (err?: unknown) => {
          if (err) return next(err);
          spaFallback(req, res, next);
        });
      };
    } else {
      const distPath = path.resolve(__dirname, 'dist');
      const staticMiddleware = express.static(distPath);
      frontendHandler = (req, res, next) => {
        staticMiddleware(req, res, (err?: unknown) => {
          if (err) return next(err);
          if (req.path.startsWith('/api/')) return next();
          res.sendFile(path.join(distPath, 'index.html'));
        });
      };
    }
  })();

  await Promise.all([routesTask, frontendTask]);
})();

// Hold non-health requests briefly until routes and Vite middleware finish mounting (prevents 404 during boot)
app.use((req: Request, res: Response, next: NextFunction) => {
  readyPromise
    .then(() => next())
    .catch((err) => {
      console.error('Initialization error:', err);
      res.status(500).json({ error: 'Server initialization failed' });
    });
});

app.use(apiRouter);

app.use((req: Request, res: Response, next: NextFunction) => {
  if (frontendHandler) {
    return frontendHandler(req, res, next);
  }
  return next();
});

// Immediately bind and listen on port 3000 so startup probes succeed in <1s
const tryListen = (attempt = 1) => {
  const server = app.listen(PORT, HOST, () => {
    console.log(`  ➜  Local:   http://localhost:${PORT}/`);
    console.log(`  ➜  Network: http://${HOST}:${PORT}/`);
    console.log(`CBT SmartGuard Server running on http://${HOST}:${PORT}`);
  });

  server.once('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' && attempt <= 10) {
      console.warn(`Port ${PORT} in use, retrying in 300ms (attempt ${attempt}/10)...`);
      setTimeout(() => tryListen(attempt + 1), 300);
    } else {
      console.error('Server listen error:', err);
      process.exit(1);
    }
  });

  const shutdown = () => {
    server.close(() => {
      process.exit(0);
    });
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
};

tryListen();
