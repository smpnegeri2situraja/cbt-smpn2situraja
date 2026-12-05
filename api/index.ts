import express from 'express';
import type { Request, Response } from 'express';
import { registerApiRoutes, getHealthStats } from '../src/server/registerRoutes.ts';

const app = express();

app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

app.use((req: Request, res: Response, next) => {
  const origin = req.headers.origin;
  if (
    origin &&
    (origin.includes('cbt-smpn2situraja.vercel.app') ||
      origin.endsWith('.vercel.app') ||
      origin.startsWith('http://localhost:') ||
      origin.startsWith('http://127.0.0.1:'))
  ) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  return next();
});

app.get(['/health', '/api/health'], (_req: Request, res: Response) => {
  res.json(getHealthStats());
});

const apiRouter = express.Router();
registerApiRoutes(apiRouter);
app.use(apiRouter);

export default app;
