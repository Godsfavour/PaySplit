import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiApp } from './serverApp.ts';

// Disable Vercel pre-parsing so Express receives the exact raw body bytes for Paystack HMAC-SHA512 webhook verification.
export const config = {
  api: {
    bodyParser: false,
  },
};

let cachedApp: ReturnType<typeof createApiApp> | null = null;

export default function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    if (!cachedApp) {
      cachedApp = createApiApp();
    }
    return cachedApp(req as Parameters<typeof cachedApp>[0], res as Parameters<typeof cachedApp>[1]);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server initialization error.';
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
    }
    res.end(JSON.stringify({ error: message }));
  }
}
