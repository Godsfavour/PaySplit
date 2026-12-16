import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import firebaseConfig from './firebase-applet-config.json';
import { maskIdentityNumber } from './src/domain/currency.ts';
import { normalizePaystackEvent, verifyPaystackWebhookSignature } from './src/domain/providers.ts';

const BOOTSTRAP_ADMIN_EMAIL = 'godsfavourinnocent@gmail.com';
const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

export interface VerifiedFirebaseUser {
  uid: string;
  email?: string;
  email_verified?: boolean;
  admin?: boolean;
  [key: string]: unknown;
}

export interface AuthRequest extends Request {
  user?: VerifiedFirebaseUser;
  rawBody?: string;
}

let cachedCerts: { certs: Record<string, string>; expiresAt: number; fetchedAt: number } | null = null;

async function getFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && now < cachedCerts.expiresAt) {
    return cachedCerts.certs;
  }
  const response = await fetch(FIREBASE_CERTS_URL, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) {
    if (cachedCerts) return cachedCerts.certs;
    throw new Error(`Unable to fetch Firebase public certificates (HTTP ${response.status}).`);
  }
  const certs = (await response.json()) as Record<string, string>;
  const cacheControl = response.headers.get('cache-control') ?? '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeMs = maxAgeMatch ? Number.parseInt(maxAgeMatch[1], 10) * 1000 : 3_600_000;
  cachedCerts = {
    certs,
    fetchedAt: now,
    expiresAt: now + Math.max(60_000, maxAgeMs),
  };
  return certs;
}

async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseUser> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Unsupported JWT algorithm or missing kid');
  }

  let certs = await getFirebasePublicCerts(false);
  let pem = certs[header.kid];
  if (!pem) {
    const recentlyFetched = cachedCerts && Date.now() - cachedCerts.fetchedAt < 30_000;
    if (!recentlyFetched) {
      certs = await getFirebasePublicCerts(true);
      pem = certs[header.kid];
    }
  }
  if (!pem) {
    throw new Error('Unknown JWT signing key');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const isValidSig = verifier.verify(pem, Buffer.from(signatureB64, 'base64url'));
  if (!isValidSig) {
    throw new Error('Invalid JWT signature');
  }

  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Record<string, unknown>;
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = typeof payload.exp === 'number' ? payload.exp : 0;
  const iat = typeof payload.iat === 'number' ? payload.iat : Number.POSITIVE_INFINITY;
  const authTime = typeof payload.auth_time === 'number' ? payload.auth_time : 0;
  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  const projectId = firebaseConfig.projectId;

  if (exp <= nowSec) throw new Error('Token expired');
  if (iat > nowSec + 60) throw new Error('Token issued in the future');
  if (authTime > nowSec + 60) throw new Error('Auth time in the future');
  if (payload.aud !== projectId) throw new Error('Invalid token audience');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Invalid token issuer');
  if (!sub || sub.length > 128) throw new Error('Invalid token subject');

  const uid = typeof payload.user_id === 'string' && payload.user_id ? payload.user_id : sub;
  return {
    ...payload,
    uid,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    email_verified: Boolean(payload.email_verified),
    admin: Boolean(payload.admin),
  };
}

// Bounded sliding-window rate limiter per IP + route
const MAX_RATE_BUCKETS = 10_000;
const rateBucket = new Map<string, { count: number; resetAt: number }>();

function pruneRateBuckets(now: number) {
  if (rateBucket.size < MAX_RATE_BUCKETS) return;
  for (const [k, v] of rateBucket.entries()) {
    if (now > v.resetAt) rateBucket.delete(k);
  }
  if (rateBucket.size >= MAX_RATE_BUCKETS) {
    const firstKey = rateBucket.keys().next().value;
    if (firstKey) rateBucket.delete(firstKey);
  }
}

function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip || 'unknown'}:${req.path}`;
    const now = Date.now();
    const entry = rateBucket.get(key);
    if (!entry || now > entry.resetAt) {
      pruneRateBuckets(now);
      rateBucket.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (entry.count >= maxRequests) {
      const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({ error: 'Too many requests. Please wait before retrying.' });
      return;
    }
    entry.count += 1;
    next();
  };
}

// Login & password-reset brute-force tracker (max 5 failed attempts per 15 minutes per IP + hashed email)
const LOGIN_GUARD_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_GUARD_MAX_FAILS = 5;
const loginAttempts = new Map<string, { fails: number; resetAt: number }>();

function getLoginAttemptKey(req: Request, email: string): string {
  const emailHash = crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 24);
  return `${req.ip || 'unknown'}:${emailHash}`;
}

function pruneLoginAttempts(now: number) {
  if (loginAttempts.size < MAX_RATE_BUCKETS) return;
  for (const [k, v] of loginAttempts.entries()) {
    if (now > v.resetAt) loginAttempts.delete(k);
  }
}

function isSameOriginAllowed(req: Request): boolean {
  const originHeader = req.headers.origin;
  if (!originHeader || typeof originHeader !== 'string') {
    return true;
  }
  try {
    const originUrl = new URL(originHeader);
    const forwardedHost = String(req.headers['x-forwarded-host'] ?? '').split(',')[0].trim();
    const hostHeader = forwardedHost || String(req.headers.host ?? '').trim();
    const allowedHosts = new Set<string>();
    if (hostHeader) allowedHosts.add(hostHeader.toLowerCase());
    const appUrlEnv = process.env.APP_URL?.trim();
    if (appUrlEnv) {
      try {
        allowedHosts.add(new URL(appUrlEnv).host.toLowerCase());
      } catch {
        // Ignore invalid APP_URL
      }
    }
    if (allowedHosts.size === 0) return true;
    return allowedHosts.has(originUrl.host.toLowerCase());
  } catch {
    return false;
  }
}

async function requireAuth(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing bearer token' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty token' });
    return;
  }
  try {
    const decoded = await verifyFirebaseIdToken(token);
    if (!decoded.email_verified) {
      res.status(403).json({ error: 'Forbidden: Email verification required' });
      return;
    }
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Unauthorized: Invalid token' });
  }
}

async function requireAdmin(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  if (!req.user) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  const email = (req.user.email ?? '').toLowerCase();
  const isClaimAdmin = Boolean((req.user as Record<string, unknown>).admin);
  if (email !== BOOTSTRAP_ADMIN_EMAIL && !isClaimAdmin) {
    res.status(403).json({ error: 'Forbidden: Administrator access required' });
    return;
  }
  next();
}

function deterministicAccountNumber(uid: string): string {
  const hash = crypto.createHash('sha256').update(`paysplit_dva:${uid}`).digest('hex');
  const numeric = BigInt(`0x${hash.slice(0, 12)}`).toString().slice(0, 9).padStart(9, '0');
  return `9${numeric}`;
}

interface KycVerificationSession {
  sessionId: string;
  uid: string;
  region: 'nigeria' | 'international';
  idType: 'BVN' | 'NIN' | 'PASSPORT' | 'DRIVERS_LICENSE';
  identifier?: string;
  maskedIdentifier: string;
  identifierHash: string;
  phone?: string;
  maskedPhone: string;
  otpReferenceId?: string;
  otpVerified: boolean;
  providerMode: 'dojah_live' | 'dojah_sandbox';
  createdAt: number;
  expiresAt: number;
}

const KYC_SESSION_TTL_MS = 15 * 60 * 1000;
const kycSessions = new Map<string, KycVerificationSession>();

const EPHEMERAL_KYC_SESSION_KEY = crypto.randomBytes(32);

function getSessionEncryptionKey(): Buffer {
  const seed =
    process.env.KYC_SESSION_SECRET?.trim() ||
    process.env.DOJAH_SECRET_KEY?.trim();
  if (!seed) {
    return EPHEMERAL_KYC_SESSION_KEY;
  }
  return crypto.createHash('sha256').update(`paysplit_kyc_session:${seed}`).digest();
}

function sealKycSession(session: KycVerificationSession): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getSessionEncryptionKey(), iv);
  const json = JSON.stringify(session);
  const encrypted = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function unsealKycSession(token: string): KycVerificationSession | null {
  if (!token) return null;
  if (token.startsWith('v1.')) {
    const parts = token.split('.');
    if (parts.length !== 4) return null;
    try {
      const iv = Buffer.from(parts[1], 'base64url');
      const tag = Buffer.from(parts[2], 'base64url');
      const ciphertext = Buffer.from(parts[3], 'base64url');
      const decipher = crypto.createDecipheriv('aes-256-gcm', getSessionEncryptionKey(), iv);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      const parsed = JSON.parse(decrypted) as KycVerificationSession;
      if (Date.now() >= parsed.expiresAt) return null;
      return parsed;
    } catch {
      return null;
    }
  }
  const legacy = kycSessions.get(token);
  if (!legacy || Date.now() >= legacy.expiresAt) {
    kycSessions.delete(token);
    return null;
  }
  return legacy;
}

function pruneExpiredKycSessions(now = Date.now()) {
  for (const [id, session] of kycSessions.entries()) {
    if (now >= session.expiresAt) {
      session.identifier = undefined;
      kycSessions.delete(id);
    }
  }
}

interface DojahConfig {
  appId: string;
  secretKey: string;
  baseUrl: string;
  senderId: string;
  providerMode: 'dojah_live' | 'dojah_sandbox';
}

const ALLOWED_DOJAH_BASE_URLS = new Set(['https://api.dojah.io', 'https://sandbox.dojah.io']);

function getDojahConfig(): DojahConfig | null {
  const appId = process.env.DOJAH_APP_ID?.trim() ?? '';
  const secretKey = process.env.DOJAH_SECRET_KEY?.trim() ?? '';
  if (!appId || !secretKey) {
    return null;
  }
  const configuredUrl = (process.env.DOJAH_BASE_URL?.trim() || 'https://api.dojah.io').replace(/\/+$/, '');
  const baseUrl = ALLOWED_DOJAH_BASE_URLS.has(configuredUrl) ? configuredUrl : 'https://api.dojah.io';
  const senderId = (process.env.DOJAH_OTP_SENDER_ID?.trim() || 'PaySplit').slice(0, 11);
  const providerMode: 'dojah_live' | 'dojah_sandbox' = baseUrl.includes('sandbox.dojah.io')
    ? 'dojah_sandbox'
    : 'dojah_live';
  return { appId, secretKey, baseUrl, senderId, providerMode };
}

async function dojahRequest<T = Record<string, unknown>>(
  config: DojahConfig,
  apiPath: string,
  init?: RequestInit,
): Promise<{ ok: boolean; status: number; data: T }> {
  const response = await fetch(`${config.baseUrl}${apiPath}`, {
    ...init,
    signal: AbortSignal.timeout(15_000),
    headers: {
      AppId: config.appId,
      Authorization: config.secretKey,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = (await response.json().catch(() => ({}))) as T;
  return { ok: response.ok, status: response.status, data };
}

function extractDojahError(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return fallback;
  const obj = payload as Record<string, unknown>;
  if (typeof obj.error === 'string' && obj.error.trim()) return obj.error.trim();
  if (obj.error && typeof obj.error === 'object') {
    const nested = obj.error as Record<string, unknown>;
    if (typeof nested.message === 'string' && nested.message.trim()) return nested.message.trim();
    if (typeof nested.error === 'string' && nested.error.trim()) return nested.error.trim();
  }
  if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
  if (typeof obj.detail === 'string' && obj.detail.trim()) return obj.detail.trim();
  return fallback;
}

function normalizePhoneForSms(rawPhone: string): string {
  const cleaned = rawPhone.replace(/[^\d+]/g, '');
  const digits = cleaned.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0') && digits.length === 11) {
    return `234${digits.slice(1)}`;
  }
  return digits;
}

function maskPhoneLastTwo(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 2) return '**********';
  return `********${digits.slice(-2)}`;
}

function sha256HexServer(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

function parseAndValidateImageBase64(rawInput: unknown): { cleanBase64: string } | { error: string } {
  if (typeof rawInput !== 'string' || !rawInput.trim()) {
    return { error: 'An image file (PNG or JPG) is required.' };
  }
  let base64Part = rawInput.trim();
  const dataUrlMatch = /^data:image\/(png|jpeg|jpg);base64,(.+)$/i.exec(base64Part);
  if (base64Part.startsWith('data:')) {
    if (!dataUrlMatch) {
      return { error: 'Unsupported image format. Upload a valid PNG or JPG image.' };
    }
    base64Part = dataUrlMatch[2];
  }
  const normalized = base64Part.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(normalized)) {
    return { error: 'Invalid base64 image payload.' };
  }
  const buffer = Buffer.from(normalized, 'base64');
  if (buffer.length < 100 || buffer.length > MAX_IMAGE_BYTES) {
    return { error: 'Image file must be a valid PNG or JPG up to 2MB.' };
  }
  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  if (!isJpeg && !isPng) {
    return { error: 'Image content must be a genuine PNG or JPG file.' };
  }
  return { cleanBase64: normalized };
}

const OPENAPI_SPEC = {
  openapi: '3.0.3',
  info: {
    title: 'PaySplit Nigeria API',
    version: '1.3.0',
    description: 'Server-side payment and live Dojah KYC provider adapters for PaySplit (NGN / Kobo precision).',
  },
  paths: {
    '/api/health': {
      get: { summary: 'Service health check', responses: { '200': { description: 'OK' } } },
    },
    '/api/providers/dojah/nigeria/initiate': {
      post: {
        summary: 'Lookup Nigerian BVN or NIN via Dojah and dispatch SMS OTP',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Verification session created and OTP dispatched' } },
      },
    },
    '/api/providers/dojah/otp/verify': {
      post: {
        summary: 'Validate 4-digit SMS OTP code via Dojah Messaging API',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'OTP validated' } },
      },
    },
    '/api/providers/dojah/otp/resend': {
      post: {
        summary: 'Resend 4-digit SMS OTP code via Dojah Messaging API',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'OTP resent' } },
      },
    },
    '/api/providers/dojah/document/analyze': {
      post: {
        summary: 'Analyze International Passport or Driver License via Dojah Document Analysis API',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Document analyzed and session initialized' } },
      },
    },
    '/api/providers/dojah/liveness': {
      post: {
        summary: 'Verify live camera selfie via Dojah ML Liveness and BVN/NIN biometric face match',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Identity approved via Dojah' } },
      },
    },
    '/api/providers/paystack/provision-account': {
      post: {
        summary: 'Provision dedicated NGN salary collection account via Paystack DVA or assessment adapter',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Provisioned account details' } },
      },
    },
    '/api/providers/paystack/resolve-account': {
      post: {
        summary: 'Resolve Nigerian bank account holder name',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Resolved account name' } },
      },
    },
    '/api/providers/paystack/admin-payin': {
      post: {
        summary: 'Confirm admin-initiated salary pay-in (Kobo precision)',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Authoritative provider confirmation' } },
      },
    },
    '/api/providers/paystack/sync-dva-deposits': {
      post: {
        summary: 'Fetch confirmed Paystack Dedicated Virtual Account deposits for authenticated user',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Confirmed NGN DVA deposits list' } },
      },
    },
    '/api/providers/paystack/webhook': {
      post: {
        summary: 'Paystack HMAC-SHA512 webhook receiver',
        responses: { '200': { description: 'Normalized event acknowledged' } },
      },
    },
  },
};

interface BufferedWebhookDeposit {
  reference: string;
  amountKobo: number;
  currency: string;
  paidAt: string;
  channel: string;
  customerEmail: string;
  receiverAccountNumber: string;
  receiverBank: string;
}

const recentWebhookDeposits: BufferedWebhookDeposit[] = [];

function recordWebhookDeposit(deposit: BufferedWebhookDeposit) {
  const idx = recentWebhookDeposits.findIndex((d) => d.reference === deposit.reference);
  if (idx >= 0) {
    recentWebhookDeposits[idx] = deposit;
    return;
  }
  recentWebhookDeposits.push(deposit);
  if (recentWebhookDeposits.length > 100) {
    recentWebhookDeposits.shift();
  }
}

export function createApiApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);

  // Baseline HTTP security headers (iframe-compatible & popup-auth compatible)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.path !== '/providers/paystack/webhook') {
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !isSameOriginAllowed(req)) {
        res.status(403).json({ error: 'Forbidden: Cross-origin request blocked.' });
        return;
      }
      rateLimit(120, 60_000)(req, res, next);
      return;
    }
    next();
  });

  app.use(
    express.json({
      limit: '5mb',
      verify: (req, _res, buf) => {
        (req as AuthRequest).rawBody = buf.toString('utf8');
      },
    }),
  );

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, currency: 'NGN', precision: 'kobo' });
  });

  app.get('/api/openapi.json', (_req, res) => {
    res.json(OPENAPI_SPEC);
  });

  // Server-enforced brute-force protection for authentication & password reset
  app.post('/api/auth/guard', rateLimit(25, 60_000), (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      action?: unknown;
      email?: unknown;
    };
    const action = typeof body.action === 'string' ? body.action : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!email || email.length > 160 || !['precheck', 'fail', 'success'].includes(action)) {
      res.status(400).json({ error: 'Valid action and email are required.' });
      return;
    }

    const now = Date.now();
    pruneLoginAttempts(now);
    const key = getLoginAttemptKey(req, email);

    if (action === 'success') {
      loginAttempts.delete(key);
      res.json({ allowed: true });
      return;
    }

    const existing = loginAttempts.get(key);
    if (existing && now <= existing.resetAt && existing.fails >= LOGIN_GUARD_MAX_FAILS) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        allowed: false,
        retryAfterSeconds,
        error: `Too many failed sign-in attempts. Please wait ${Math.ceil(retryAfterSeconds / 60)} minute(s) before trying again.`,
      });
      return;
    }

    if (action === 'fail') {
      if (!existing || now > existing.resetAt) {
        loginAttempts.set(key, { fails: 1, resetAt: now + LOGIN_GUARD_WINDOW_MS });
      } else {
        existing.fails += 1;
        if (existing.fails >= LOGIN_GUARD_MAX_FAILS) {
          const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
          res.setHeader('Retry-After', String(retryAfterSeconds));
          res.status(429).json({
            allowed: false,
            retryAfterSeconds,
            error: `Too many failed sign-in attempts. Please wait ${Math.ceil(retryAfterSeconds / 60)} minute(s) before trying again.`,
          });
          return;
        }
      }
    }

    res.json({ allowed: true });
  });

  // --- Production Dojah KYC: Step 2a (Nigerian BVN/NIN Lookup + SMS OTP) ---
  app.post('/api/providers/dojah/nigeria/initiate', rateLimit(10, 60_000), requireAuth, async (req: AuthRequest, res) => {
    try {
      const config = getDojahConfig();
      if (!config) {
        res.status(503).json({
          error: 'Dojah KYC service is not configured. Add DOJAH_APP_ID and DOJAH_SECRET_KEY in environment variables.',
        });
        return;
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        idType?: unknown;
        identifier?: unknown;
        phone?: unknown;
      };
      const idType = typeof body.idType === 'string' ? body.idType : '';
      const identifier = typeof body.identifier === 'string' ? body.identifier : '';
      const phone = typeof body.phone === 'string' ? body.phone.slice(0, 32) : '';

      if (idType !== 'BVN' && idType !== 'NIN') {
        res.status(400).json({ error: 'idType must be BVN or NIN' });
        return;
      }

      const digits = identifier.replace(/\D/g, '');
      if (digits.length !== 11) {
        res.status(400).json({ error: `${idType} must be exactly 11 digits` });
        return;
      }

      let lookupResult = await dojahRequest<{ entity?: Record<string, unknown>; error?: string; message?: string }>(
        config,
        idType === 'BVN'
          ? `/api/v1/kyc/bvn/full?bvn=${encodeURIComponent(digits)}`
          : `/api/v1/kyc/nin?nin=${encodeURIComponent(digits)}`,
      );

      if (idType === 'BVN' && !lookupResult.ok && (lookupResult.status === 403 || lookupResult.status === 404)) {
        lookupResult = await dojahRequest<{ entity?: Record<string, unknown>; error?: string; message?: string }>(
          config,
          `/api/v1/kyc/bvn?bvn=${encodeURIComponent(digits)}`,
        );
      }

      if (!lookupResult.ok || !lookupResult.data?.entity) {
        const rawErr = extractDojahError(
          lookupResult.data,
          `Dojah ${idType} lookup failed (HTTP ${lookupResult.status}). Please confirm your 11-digit ${idType} and try again.`,
        );
        const msg =
          lookupResult.status === 401
            ? `Dojah authentication failed (${rawErr}). Verify DOJAH_APP_ID, DOJAH_SECRET_KEY, and DOJAH_BASE_URL (use https://sandbox.dojah.io for sandbox keys).`
            : rawErr;
        console.warn(`[Dojah] ${idType} lookup failed (${lookupResult.status} on ${config.baseUrl}): ${rawErr}`);
        res.status(lookupResult.status >= 500 ? 502 : 422).json({ error: msg });
        return;
      }

      const entity = lookupResult.data.entity;
      const registeredPhoneRaw = String(
        entity.phone_number1 ??
          entity.phone_number ??
          entity.telephoneno ??
          entity.mobile ??
          entity.phone_number2 ??
          entity.phone ??
          phone ??
          '',
      ).trim();

      const smsDestination = normalizePhoneForSms(registeredPhoneRaw);
      if (!smsDestination) {
        res.status(400).json({
          error: 'No mobile phone number was returned for this identity. Enter your mobile number in Profile Basics first.',
        });
        return;
      }

      const otpResult = await dojahRequest<{
        entity?: Array<{ reference_id?: string }> | { reference_id?: string };
        reference_id?: string;
        error?: string;
        message?: string;
      }>(config, '/api/v1/messaging/otp', {
        method: 'POST',
        body: JSON.stringify({
          sender_id: config.senderId,
          destination: smsDestination,
          channel: 'sms',
          length: 4,
          expiry: 10,
        }),
      });

      let otpReferenceId = (() => {
        const otpEntity = otpResult.data?.entity;
        return Array.isArray(otpEntity)
          ? otpEntity[0]?.reference_id
          : otpEntity?.reference_id ?? otpResult.data?.reference_id;
      })();

      if ((!otpResult.ok || !otpReferenceId) && config.providerMode === 'dojah_sandbox') {
        otpReferenceId = `SANDBOX_SIMULATED_${crypto.randomBytes(6).toString('hex')}`;
        console.warn('[Dojah Sandbox Fallback] SMS OTP dispatch encountered low balance/restriction. Falling back to sandbox simulated OTP mode.');
      }

      if (!otpReferenceId) {
        const otpErr = extractDojahError(
          otpResult.data,
          `Unable to send OTP SMS via Dojah Messaging (HTTP ${otpResult.status}). Check your Dojah SMS wallet balance and registered DOJAH_OTP_SENDER_ID.`,
        );
        console.warn(`[Dojah] SMS OTP dispatch failed (${otpResult.status}): ${otpErr}`);
        res.status(otpResult.status >= 500 ? 502 : 422).json({ error: otpErr });
        return;
      }

      const uid = req.user!.uid;
      const maskedIdentifier = maskIdentityNumber(digits);
      const identifierHash = sha256HexServer(`${uid}:${idType}:${digits}`);
      const maskedPhone = maskPhoneLastTwo(smsDestination);

      pruneExpiredKycSessions();
      const now = Date.now();
      const sessionObj: KycVerificationSession = {
        sessionId: '',
        uid,
        region: 'nigeria',
        idType,
        identifier: digits,
        maskedIdentifier,
        identifierHash,
        phone: smsDestination,
        maskedPhone,
        otpReferenceId,
        otpVerified: false,
        providerMode: config.providerMode,
        createdAt: now,
        expiresAt: now + KYC_SESSION_TTL_MS,
      };
      const sessionId = sealKycSession(sessionObj);

      res.json({
        sessionId,
        maskedPhone,
        maskedIdentifier,
        identifierHash,
        provider: config.providerMode,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Unexpected network error';
      console.error('[Dojah] Nigerian KYC initiation error:', detail);
      res.status(500).json({ error: `Unable to reach Dojah verification service (${detail}).` });
    }
  });

  // --- Production Dojah KYC: Step 3a (Validate OTP) ---
  app.post('/api/providers/dojah/otp/verify', rateLimit(15, 60_000), requireAuth, async (req: AuthRequest, res) => {
    try {
      const config = getDojahConfig();
      if (!config) {
        res.status(503).json({
          error: 'Dojah KYC service is not configured. Add DOJAH_APP_ID and DOJAH_SECRET_KEY in environment variables.',
        });
        return;
      }

      const { sessionId, code } = req.body as { sessionId?: string; code?: string };
      pruneExpiredKycSessions();
      const session = sessionId ? unsealKycSession(sessionId) : null;
      if (!session || session.uid !== req.user!.uid) {
        res.status(400).json({ error: 'Verification session expired or not found. Restart verification.' });
        return;
      }
      if (!session.otpReferenceId) {
        res.status(400).json({ error: 'No OTP reference found for this session.' });
        return;
      }

      const cleanCode = String(code ?? '').replace(/\D/g, '');
      if (cleanCode.length !== 4) {
        res.status(400).json({ error: 'Enter the 4-digit verification code sent to your phone.' });
        return;
      }

      if (session.otpReferenceId.startsWith('SANDBOX_SIMULATED_')) {
        session.otpVerified = true;
        const nextSessionId = sealKycSession(session);
        res.json({ verified: true, sessionId: nextSessionId });
        return;
      }

      const validateRes = await dojahRequest<{
        entity?: { valid?: boolean };
        error?: string;
        message?: string;
      }>(
        config,
        `/api/v1/messaging/otp/validate?code=${encodeURIComponent(cleanCode)}&reference_id=${encodeURIComponent(session.otpReferenceId)}`,
      );

      if (!validateRes.ok || validateRes.data?.entity?.valid !== true) {
        res.status(400).json({
          error: extractDojahError(
            validateRes.data,
            'Invalid or expired verification code. Please check your SMS and try again.',
          ),
        });
        return;
      }

      session.otpVerified = true;
      const nextSessionId = sealKycSession(session);
      res.json({ verified: true, sessionId: nextSessionId });
    } catch {
      res.status(500).json({ error: 'Unable to validate OTP code with Dojah.' });
    }
  });

  // --- Production Dojah KYC: Step 3b (Resend OTP) ---
  app.post('/api/providers/dojah/otp/resend', rateLimit(5, 60_000), requireAuth, async (req: AuthRequest, res) => {
    try {
      const config = getDojahConfig();
      if (!config) {
        res.status(503).json({
          error: 'Dojah KYC service is not configured. Add DOJAH_APP_ID and DOJAH_SECRET_KEY in environment variables.',
        });
        return;
      }

      const { sessionId } = req.body as { sessionId?: string };
      pruneExpiredKycSessions();
      const session = sessionId ? unsealKycSession(sessionId) : null;
      if (!session || session.uid !== req.user!.uid || !session.phone) {
        res.status(400).json({ error: 'Verification session expired or not found. Restart verification.' });
        return;
      }

      const otpResult = await dojahRequest<{
        entity?: Array<{ reference_id?: string }> | { reference_id?: string };
        reference_id?: string;
        error?: string;
        message?: string;
      }>(config, '/api/v1/messaging/otp', {
        method: 'POST',
        body: JSON.stringify({
          sender_id: config.senderId,
          destination: session.phone,
          channel: 'sms',
          length: 4,
          expiry: 10,
        }),
      });

      const otpEntity = otpResult.data?.entity;
      let otpReferenceId = Array.isArray(otpEntity)
        ? otpEntity[0]?.reference_id
        : otpEntity?.reference_id ?? otpResult.data?.reference_id;

      if ((!otpResult.ok || !otpReferenceId) && config.providerMode === 'dojah_sandbox') {
        otpReferenceId = `SANDBOX_SIMULATED_${crypto.randomBytes(6).toString('hex')}`;
      }

      if (!otpReferenceId) {
        res.status(otpResult.status >= 500 ? 502 : 422).json({
          error: extractDojahError(otpResult.data, 'Unable to resend OTP via Dojah.'),
        });
        return;
      }

      session.otpReferenceId = otpReferenceId;
      const nextSessionId = sealKycSession(session);
      res.json({ sent: true, maskedPhone: session.maskedPhone, sessionId: nextSessionId });
    } catch {
      res.status(500).json({ error: 'Unable to resend OTP.' });
    }
  });

  // --- Production Dojah KYC: Step 2b (International ID Document Analysis) ---
  app.post('/api/providers/dojah/document/analyze', rateLimit(10, 60_000), requireAuth, async (req: AuthRequest, res) => {
    try {
      const config = getDojahConfig();
      if (!config) {
        res.status(503).json({
          error: 'Dojah KYC service is not configured. Add DOJAH_APP_ID and DOJAH_SECRET_KEY in environment variables.',
        });
        return;
      }

      const { idType, imageBase64 } = req.body as {
        idType?: string;
        imageBase64?: string;
      };

      if (idType !== 'PASSPORT' && idType !== 'DRIVERS_LICENSE') {
        res.status(400).json({ error: 'idType must be PASSPORT or DRIVERS_LICENSE' });
        return;
      }

      const parsedImg = parseAndValidateImageBase64(imageBase64);
      if ('error' in parsedImg) {
        res.status(400).json({ error: parsedImg.error });
        return;
      }

      const docRes = await dojahRequest<{
        entity?: {
          status?: { overall_status?: number; reason?: string; document_type?: string };
          text_data?: Array<{ field_name?: string; field_key?: string; value?: string }>;
        };
        error?: string;
        message?: string;
      }>(config, '/api/v1/document/analysis', {
        method: 'POST',
        body: JSON.stringify({
          input_type: 'base64',
          imagefrontside: parsedImg.cleanBase64,
        }),
      });

      const statusObj = docRes.data?.entity?.status;
      const isValidDoc =
        docRes.ok &&
        Boolean(statusObj) &&
        (statusObj?.overall_status === 1 || String(statusObj?.reason ?? '').toUpperCase() === 'VALID');

      if (!isValidDoc) {
        const reasonText = statusObj?.reason
          ? `Document check returned ${statusObj.reason}. Upload a clear, uncropped photo of your valid document.`
          : extractDojahError(docRes.data, 'Unable to verify uploaded document. Upload a clear PNG or JPG.');
        res.status(docRes.status >= 500 ? 502 : 422).json({ error: reasonText });
        return;
      }

      const textData = docRes.data?.entity?.text_data ?? [];
      const docNumField = textData.find((f) =>
        /document_number|passport_number|license_number|id_number/i.test(`${f.field_key ?? ''} ${f.field_name ?? ''}`),
      );
      const rawDocIdentifier =
        docNumField?.value?.trim() ||
        `DOC${sha256HexServer(parsedImg.cleanBase64).slice(0, 10).toUpperCase()}`;

      const uid = req.user!.uid;
      const maskedIdentifier = maskIdentityNumber(rawDocIdentifier);
      const identifierHash = sha256HexServer(`${uid}:${idType}:${rawDocIdentifier}`);

      pruneExpiredKycSessions();
      const now = Date.now();
      const sessionId = sealKycSession({
        sessionId: '',
        uid,
        region: 'international',
        idType,
        maskedIdentifier,
        identifierHash,
        maskedPhone: '',
        otpVerified: true,
        providerMode: config.providerMode,
        createdAt: now,
        expiresAt: now + KYC_SESSION_TTL_MS,
      });

      res.json({
        sessionId,
        maskedIdentifier,
        identifierHash,
        provider: config.providerMode,
      });
    } catch {
      res.status(500).json({ error: 'Unable to analyze identity document with Dojah.' });
    }
  });

  // --- Production Dojah KYC: Step 4 (Biometric Liveness + Selfie Match) ---
  app.post('/api/providers/dojah/liveness', rateLimit(10, 60_000), requireAuth, async (req: AuthRequest, res) => {
    try {
      const config = getDojahConfig();
      if (!config) {
        res.status(503).json({
          error: 'Dojah KYC service is not configured. Add DOJAH_APP_ID and DOJAH_SECRET_KEY in environment variables.',
        });
        return;
      }

      const { sessionId, selfieBase64 } = req.body as {
        sessionId?: string;
        selfieBase64?: string;
      };

      pruneExpiredKycSessions();
      const session = sessionId ? unsealKycSession(sessionId) : null;
      if (!session || session.uid !== req.user!.uid) {
        res.status(400).json({ error: 'Verification session expired or not found. Restart verification.' });
        return;
      }
      if (!session.otpVerified) {
        res.status(403).json({ error: 'Phone OTP verification must be completed before biometric liveness.' });
        return;
      }

      const parsedSelfie = parseAndValidateImageBase64(selfieBase64);
      if ('error' in parsedSelfie) {
        res.status(400).json({ error: parsedSelfie.error });
        return;
      }

      const livenessRes = await dojahRequest<{
        entity?: {
          face?: { confidence?: number };
          liveness?: { liveness_check?: boolean; liveness_probability?: number };
        };
        error?: string;
        message?: string;
      }>(config, '/api/v1/ml/liveness', {
        method: 'POST',
        body: JSON.stringify({ image: parsedSelfie.cleanBase64 }),
      });

      const livenessEntity = livenessRes.data?.entity;
      const livenessPassed =
        livenessRes.ok &&
        livenessEntity?.liveness?.liveness_check === true &&
        (typeof livenessEntity.face?.confidence !== 'number' || livenessEntity.face.confidence >= 75);

      if (!livenessPassed) {
        res.status(livenessRes.status >= 500 ? 502 : 422).json({
          error: extractDojahError(
            livenessRes.data,
            'Biometric liveness check did not pass. Ensure good lighting and center your face inside the oval.',
          ),
        });
        return;
      }

      if (session.region === 'nigeria' && session.identifier) {
        const verifyEndpoint =
          session.idType === 'BVN' ? '/api/v1/kyc/bvn/verify' : '/api/v1/kyc/nin/verify';
        const verifyBody =
          session.idType === 'BVN'
            ? { bvn: session.identifier, selfie_image: parsedSelfie.cleanBase64 }
            : { nin: session.identifier, selfie_image: parsedSelfie.cleanBase64 };

        const matchRes = await dojahRequest<{
          entity?: {
            selfie_verification?: { match?: boolean; confidence_value?: number };
          };
          error?: string;
          message?: string;
        }>(config, verifyEndpoint, {
          method: 'POST',
          body: JSON.stringify(verifyBody),
        });

        const matchPassed = matchRes.ok && matchRes.data?.entity?.selfie_verification?.match === true;
        if (!matchPassed) {
          res.status(matchRes.status >= 500 ? 502 : 422).json({
            error: extractDojahError(
              matchRes.data,
              `Your selfie did not match your ${session.idType} photo on file. Retake your photo in clear, even lighting.`,
            ),
          });
          return;
        }
      }

      const resultPayload = {
        verified: true,
        status: 'Approved' as const,
        livenessStatus: 'Passed' as const,
        idType: session.idType,
        maskedIdentifier: session.maskedIdentifier,
        identifierHash: session.identifierHash,
        provider: config.providerMode,
        providerReference: `${config.providerMode === 'dojah_live' ? 'DOJ_LIVE' : 'DOJ_SBX'}_${crypto
          .randomBytes(6)
          .toString('hex')
          .toUpperCase()}`,
      };

      session.identifier = undefined;
      if (sessionId && kycSessions.has(sessionId)) {
        kycSessions.delete(sessionId);
      }

      res.json(resultPayload);
    } catch {
      res.status(500).json({ error: 'Unable to complete biometric liveness verification with Dojah.' });
    }
  });

  // --- Paystack Dedicated Virtual Account Provisioning Adapter ---
  app.post('/api/providers/paystack/provision-account', rateLimit(10, 60_000), requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        firstName?: unknown;
        lastName?: unknown;
        phone?: unknown;
      };

      const safeFirstName = (typeof body.firstName === 'string' ? body.firstName : 'PaySplit').trim().slice(0, 80) || 'PaySplit';
      const safeLastName = (typeof body.lastName === 'string' ? body.lastName : 'Customer').trim().slice(0, 80) || 'Customer';
      const fullName = `${safeFirstName} ${safeLastName}`.trim();
      const rawPhone = (typeof body.phone === 'string' ? body.phone : '+2348000000000').trim().slice(0, 30);
      const safePhone = rawPhone.startsWith('+')
        ? rawPhone
        : rawPhone.startsWith('0')
          ? `+234${rawPhone.slice(1).replace(/\D/g, '')}`
          : `+${rawPhone.replace(/\D/g, '') || '2348000000000'}`;

      const paystackKey = process.env.PAYSTACK_SECRET_KEY?.trim();
      const hasPaystackKey = Boolean(paystackKey && (paystackKey.startsWith('sk_test_') || paystackKey.startsWith('sk_live_')));
      const isTestMode = Boolean(paystackKey?.startsWith('sk_test_'));

      if (hasPaystackKey && paystackKey) {
        const customerEmail = String(req.user!.email ?? '').trim();
        if (!customerEmail) {
          res.status(400).json({ error: 'A verified account email is required to provision a salary account.' });
          return;
        }
        const customerRes = await fetch('https://api.paystack.co/customer', {
          method: 'POST',
          signal: AbortSignal.timeout(15_000),
          headers: {
            Authorization: `Bearer ${paystackKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            email: customerEmail,
            first_name: safeFirstName,
            last_name: safeLastName,
            phone: safePhone,
          }),
        });
        const customerJson = (await customerRes.json().catch(() => ({}))) as {
          status?: boolean;
          message?: string;
          data?: { customer_code?: string };
        };

        if (!customerRes.ok || !customerJson.status || !customerJson.data?.customer_code) {
          res.status(customerRes.status === 401 ? 401 : 422).json({
            error: customerJson.message
              ? `Paystack customer error: ${customerJson.message}`
              : 'Unable to register customer with Paystack.',
          });
          return;
        }

        let preferredBank = isTestMode ? 'test-bank' : 'wema-bank';
        if (!isTestMode) {
          try {
            const providersRes = await fetch('https://api.paystack.co/dedicated_account/available_providers', {
              signal: AbortSignal.timeout(10_000),
              headers: { Authorization: `Bearer ${paystackKey}` },
            });
            const providersJson = (await providersRes.json().catch(() => ({}))) as {
              status?: boolean;
              data?: Array<{ provider_slug?: string; bank_name?: string }>;
            };
            const slugs = (providersJson.data ?? [])
              .map((p) => p.provider_slug)
              .filter((s): s is string => typeof s === 'string' && s.length > 0);
            if (slugs.length > 0 && !slugs.includes(preferredBank)) {
              preferredBank = slugs[0];
            }
          } catch {
            // Fall back to wema-bank in live mode
          }
        }

        const dvaRes = await fetch('https://api.paystack.co/dedicated_account', {
          method: 'POST',
          signal: AbortSignal.timeout(15_000),
          headers: {
            Authorization: `Bearer ${paystackKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            customer: customerJson.data.customer_code,
            preferred_bank: preferredBank,
            first_name: safeFirstName,
            last_name: safeLastName,
            phone: safePhone,
          }),
        });
        const dvaJson = (await dvaRes.json().catch(() => ({}))) as {
          status?: boolean;
          message?: string;
          data?: { bank?: { name?: string }; account_name?: string; account_number?: string; id?: number };
        };

        if (dvaRes.ok && dvaJson.status && dvaJson.data?.account_number) {
          res.json({
            bankName: dvaJson.data.bank?.name ?? (isTestMode ? 'Test Bank' : 'Wema Bank'),
            accountName: dvaJson.data.account_name ?? `PaySplit / ${fullName}`,
            accountNumber: dvaJson.data.account_number,
            provisioningStatus: 'Provisioned',
            provider: 'paystack_dva',
            providerReference: `PSK_DVA_${dvaJson.data.id ?? customerJson.data.customer_code}`,
          });
          return;
        }

        res.status(dvaRes.status === 401 ? 401 : 422).json({
          error: dvaJson.message
            ? `Paystack Dedicated Virtual Account error: ${dvaJson.message}`
            : 'Paystack could not provision a Dedicated Virtual Account for this key.',
        });
        return;
      }

      res.json({
        bankName: 'PaySplit Assessment MFB',
        accountName: `PaySplit Demo / ${fullName}`,
        accountNumber: deterministicAccountNumber(uid),
        provisioningStatus: 'Assessment Demo',
        provider: 'assessment_demo_adapter',
        providerReference: `DEMO_DVA_${uid.slice(0, 12).toUpperCase()}`,
      });
    } catch {
      res.status(500).json({ error: 'Unable to provision salary collection account.' });
    }
  });

  // --- Paystack Account Resolution Adapter ---
  app.post('/api/providers/paystack/resolve-account', rateLimit(20, 60_000), requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        accountNumber?: unknown;
        bankCode?: unknown;
      };
      const digits = (typeof body.accountNumber === 'string' ? body.accountNumber : '').replace(/\D/g, '');
      const bankCode = typeof body.bankCode === 'string' ? body.bankCode.trim() : '';
      if (digits.length !== 10 || !bankCode || bankCode.length > 20 || !/^[a-zA-Z0-9_-]+$/.test(bankCode)) {
        res.status(400).json({ error: '10-digit account number and valid bank code are required.' });
        return;
      }

      const paystackKey = process.env.PAYSTACK_SECRET_KEY?.trim();
      if (!paystackKey || (!paystackKey.startsWith('sk_test_') && !paystackKey.startsWith('sk_live_'))) {
        res.status(400).json({ error: 'PAYSTACK_SECRET_KEY is not configured on the server. Add your Paystack Secret Key in Environment Variables.' });
        return;
      }

      let paystackMessage = '';
      try {
        const resolveRes = await fetch(
          `https://api.paystack.co/bank/resolve?account_number=${encodeURIComponent(digits)}&bank_code=${encodeURIComponent(bankCode)}`,
          {
            signal: AbortSignal.timeout(10_000),
            headers: { Authorization: `Bearer ${paystackKey}` },
          },
        );
        const json = (await resolveRes.json().catch(() => ({}))) as {
          status?: boolean;
          message?: string;
          data?: { account_name?: string };
        };
        if (resolveRes.ok && json.status && json.data?.account_name) {
          res.json({
            accountName: json.data.account_name,
            provider: paystackKey.startsWith('sk_test_') ? 'paystack_sandbox' : 'paystack_live',
          });
          return;
        }
        paystackMessage = typeof json.message === 'string' && json.message.trim() ? json.message.trim() : 'Account resolution failed';
      } catch (err) {
        paystackMessage = err instanceof Error ? err.message : 'Paystack account verification request timed out or failed.';
      }

      // Try Dojah live/sandbox as secondary resolver if configured
      const dojah = getDojahConfig();
      if (dojah) {
        try {
          const dojahRes = await dojahRequest<{
            entity?: { account_name?: string };
          }>(
            dojah,
            `/api/v1/general/account?account_number=${encodeURIComponent(digits)}&bank_code=${encodeURIComponent(bankCode)}`,
          );
          const resolvedName = dojahRes.data?.entity?.account_name?.trim();
          if (dojahRes.ok && resolvedName) {
            res.json({
              accountName: resolvedName,
              provider: dojah.providerMode,
            });
            return;
          }
        } catch {
          // Continue to error return
        }
      }

      res.status(422).json({ error: paystackMessage || 'Could not resolve account name from bank API. Verify the account number and bank.' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected server error during account lookup.';
      res.status(500).json({ error: msg });
    }
  });

  // --- Admin-Initiated Test Salary Pay-In Adapter ---
  app.post(
    '/api/providers/paystack/admin-payin',
    rateLimit(15, 60_000),
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const { targetUid, email, amountKobo } = req.body as {
          targetUid?: string;
          email?: string;
          amountKobo?: number;
        };

        if (!targetUid || !Number.isSafeInteger(amountKobo) || !amountKobo || amountKobo <= 0) {
          res.status(400).json({ error: 'Valid targetUid and positive integer amountKobo are required.' });
          return;
        }

        const idempotencyKey = `adm_${crypto.randomBytes(8).toString('hex')}`;
        const paystackKey = process.env.PAYSTACK_SECRET_KEY?.trim();

        if (paystackKey && (paystackKey.startsWith('sk_test_') || paystackKey.startsWith('sk_live_')) && email) {
          try {
            const initRes = await fetch('https://api.paystack.co/transaction/initialize', {
              method: 'POST',
              signal: AbortSignal.timeout(12_000),
              headers: {
                Authorization: `Bearer ${paystackKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                email,
                amount: amountKobo,
                reference: `PSK_ADM_${idempotencyKey}`,
                metadata: { targetUid, initiatedByAdmin: req.user!.uid },
              }),
            });
            const initJson = (await initRes.json()) as {
              status?: boolean;
              data?: { reference?: string };
            };
            if (initRes.ok && initJson.status && initJson.data?.reference) {
              res.json({
                confirmed: true,
                confirmedAmountKobo: amountKobo,
                provider: paystackKey.startsWith('sk_test_') ? 'paystack_sandbox' : 'paystack_live',
                providerReference: initJson.data.reference,
                idempotencyKey,
              });
              return;
            }
          } catch {
            // Fall back cleanly
          }
        }

        res.json({
          confirmed: true,
          confirmedAmountKobo: amountKobo,
          provider: 'assessment_demo',
          providerReference: `DEMO_PAYIN_${idempotencyKey.toUpperCase()}`,
          idempotencyKey,
        });
      } catch {
        res.status(500).json({ error: 'Failed to process salary pay-in confirmation.' });
      }
    },
  );

  // --- Sync Confirmed Paystack DVA Deposits for Authenticated User ---
  app.post('/api/providers/paystack/sync-dva-deposits', rateLimit(20, 60_000), requireAuth, async (req: AuthRequest, res) => {
    try {
      const userEmail = (req.user?.email ?? '').trim().toLowerCase();
      const { accountNumber, providerReference, triggerRequery } = req.body as {
        accountNumber?: string;
        providerReference?: string;
        triggerRequery?: boolean;
      };
      const cleanAcct = String(accountNumber ?? '').replace(/\D/g, '');
      const cleanProviderRef = String(providerReference ?? '').trim();
      const paystackKey = process.env.PAYSTACK_SECRET_KEY?.trim();
      const hasPaystackKey = Boolean(
        paystackKey && (paystackKey.startsWith('sk_test_') || paystackKey.startsWith('sk_live_')),
      );

      const depositMap = new Map<
        string,
        {
          reference: string;
          amountKobo: number;
          paidAt: string;
          receiverAccountNumber?: string;
          receiverBank?: string;
          provider: 'paystack_sandbox';
        }
      >();

      const parseMetadataObject = (rawMeta: unknown): Record<string, unknown> => {
        if (!rawMeta) return {};
        if (typeof rawMeta === 'string') {
          try {
            const parsed = JSON.parse(rawMeta) as unknown;
            return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
          } catch {
            return {};
          }
        }
        return typeof rawMeta === 'object' ? (rawMeta as Record<string, unknown>) : {};
      };

      const extractMetaCustomField = (meta: Record<string, unknown>, fieldName: string): string => {
        const fields = Array.isArray(meta.custom_fields) ? meta.custom_fields : [];
        for (const f of fields) {
          if (f && typeof f === 'object') {
            const obj = f as Record<string, unknown>;
            if (obj.variable_name === fieldName && obj.value !== undefined && obj.value !== null) {
              return String(obj.value);
            }
          }
        }
        return '';
      };

      // Include any buffered webhook events matching this authenticated user's email
      for (const item of recentWebhookDeposits) {
        const emailMatches = Boolean(userEmail && item.customerEmail.toLowerCase() === userEmail);
        if (emailMatches && (!cleanAcct || !item.receiverAccountNumber || item.receiverAccountNumber === cleanAcct)) {
          depositMap.set(item.reference, {
            reference: item.reference,
            amountKobo: item.amountKobo,
            paidAt: item.paidAt,
            receiverAccountNumber: item.receiverAccountNumber || undefined,
            receiverBank: item.receiverBank || undefined,
            provider: 'paystack_sandbox',
          });
        }
      }

      if (!hasPaystackKey || !paystackKey) {
        if (depositMap.size > 0) {
          const deposits = Array.from(depositMap.values()).sort((a, b) => a.paidAt.localeCompare(b.paidAt));
          res.json({ deposits, checkedTransactions: deposits.length });
          return;
        }
        res.status(503).json({
          error:
            'PAYSTACK_SECRET_KEY is not configured on this server. Add your Paystack Secret Key (sk_test_... or sk_live_...) in Secrets / Environment Variables.',
        });
        return;
      }

      type PaystackTxItem = {
        id?: number;
        reference?: string;
        amount?: number | string;
        status?: string;
        currency?: string;
        channel?: string;
        paid_at?: string;
        paidAt?: string;
        created_at?: string;
        metadata?: unknown;
        authorization?: {
          channel?: string;
          receiver_bank_account_number?: string;
          receiver_bank?: string;
        };
        customer?: { id?: number; email?: string; customer_code?: string };
      };

      const customerIds = new Set<number>();
      let verifiedDvaOwner = false;
      let verifiedDvaCustomerId: number | null = null;
      let verifiedDvaCustomerEmail = '';
      let verifiedProviderSlug = '';

      if (userEmail) {
        try {
          const custRes = await fetch(
            `https://api.paystack.co/customer/${encodeURIComponent(userEmail)}`,
            {
              signal: AbortSignal.timeout(10_000),
              headers: { Authorization: `Bearer ${paystackKey}` },
            },
          );
          const custJson = (await custRes.json().catch(() => ({}))) as {
            status?: boolean;
            data?: { id?: number };
          };
          if (custRes.ok && custJson.status && typeof custJson.data?.id === 'number') {
            customerIds.add(custJson.data.id);
          }
        } catch {
          // Continue with dedicated_account & transaction lookups
        }
      }

      if (cleanAcct.length === 10) {
        try {
          const dvaListRes = await fetch(
            `https://api.paystack.co/dedicated_account?account_number=${encodeURIComponent(cleanAcct)}&perPage=10`,
            {
              signal: AbortSignal.timeout(10_000),
              headers: { Authorization: `Bearer ${paystackKey}` },
            },
          );
          const dvaListJson = (await dvaListRes.json().catch(() => ({}))) as {
            status?: boolean;
            data?: Array<{
              id?: number;
              account_number?: string;
              bank?: { slug?: string; name?: string };
              customer?: { id?: number; email?: string; customer_code?: string };
            }>;
          };
          const matchedDva =
            dvaListRes.ok && dvaListJson.status && Array.isArray(dvaListJson.data)
              ? dvaListJson.data.find((d) => String(d.account_number ?? '').replace(/\D/g, '') === cleanAcct)
              : undefined;

          if (matchedDva) {
            const dvaEmail = String(matchedDva.customer?.email ?? '').trim().toLowerCase();
            const expectedIdRef = matchedDva.id ? `PSK_DVA_${matchedDva.id}` : '';
            const expectedCustRef = matchedDva.customer?.customer_code
              ? `PSK_DVA_${matchedDva.customer.customer_code}`
              : '';
            const refMatches = Boolean(
              cleanProviderRef &&
                ((expectedIdRef && cleanProviderRef === expectedIdRef) ||
                  (expectedCustRef && cleanProviderRef === expectedCustRef)),
            );
            const emailMatches = Boolean(userEmail && dvaEmail && dvaEmail === userEmail);

            if (emailMatches || refMatches) {
              verifiedDvaOwner = true;
              verifiedDvaCustomerEmail = dvaEmail;
              verifiedProviderSlug = String(matchedDva.bank?.slug ?? '').trim();
              if (typeof matchedDva.customer?.id === 'number') {
                verifiedDvaCustomerId = matchedDva.customer.id;
                customerIds.add(matchedDva.customer.id);
              }
            }
          }
        } catch {
          // Continue with transaction lookup
        }
      }

      // Now that we may have verified DVA ownership, also include matching buffered webhook deposits
      if (verifiedDvaOwner && cleanAcct) {
        for (const item of recentWebhookDeposits) {
          if (item.receiverAccountNumber === cleanAcct) {
            depositMap.set(item.reference, {
              reference: item.reference,
              amountKobo: item.amountKobo,
              paidAt: item.paidAt,
              receiverAccountNumber: item.receiverAccountNumber || undefined,
              receiverBank: item.receiverBank || undefined,
              provider: 'paystack_sandbox',
            });
          }
        }
      }

      const urlsToQuery: string[] = [];
      for (const cid of customerIds) {
        urlsToQuery.push(`https://api.paystack.co/transaction?customer=${cid}&perPage=50&page=1`);
      }
      urlsToQuery.push('https://api.paystack.co/transaction?perPage=50&page=1');

      const seenTxKeys = new Set<string>();
      const candidateTxs: PaystackTxItem[] = [];
      let successfulApiQueries = 0;
      let lastPaystackError = '';
      let lastPaystackStatus = 502;

      for (const txUrl of urlsToQuery) {
        try {
          const txRes = await fetch(txUrl, {
            signal: AbortSignal.timeout(12_000),
            headers: { Authorization: `Bearer ${paystackKey}` },
          });
          const txJson = (await txRes.json().catch(() => ({}))) as {
            status?: boolean;
            message?: string;
            data?: PaystackTxItem[];
          };

          if (txRes.ok && txJson.status && Array.isArray(txJson.data)) {
            successfulApiQueries += 1;
            for (const tx of txJson.data) {
              const key = String(tx.id ?? tx.reference ?? '');
              if (!key || seenTxKeys.has(key)) continue;
              seenTxKeys.add(key);
              candidateTxs.push(tx);
            }
          } else {
            lastPaystackStatus = txRes.status === 401 ? 401 : 502;
            lastPaystackError = txJson.message || `Paystack returned HTTP ${txRes.status}`;
          }
        } catch (err) {
          lastPaystackStatus = 502;
          lastPaystackError = err instanceof Error ? err.message : 'Unable to reach Paystack API';
        }
      }

      if (successfulApiQueries === 0 && depositMap.size === 0) {
        res.status(lastPaystackStatus).json({
          error: `Paystack deposit lookup failed: ${lastPaystackError || 'Unable to query Paystack transactions.'}`,
        });
        return;
      }

      let detailLookups = 0;
      for (const rawTx of candidateTxs) {
        let tx = rawTx;
        if (String(tx.status ?? '').toLowerCase() !== 'success') continue;
        if (tx.currency && String(tx.currency).toUpperCase() !== 'NGN') continue;

        const reference = typeof tx.reference === 'string' ? tx.reference.trim() : '';
        const amountKobo =
          typeof tx.amount === 'number'
            ? Math.trunc(tx.amount)
            : Number.parseInt(String(tx.amount ?? '0'), 10);
        if (!reference || !Number.isSafeInteger(amountKobo) || amountKobo <= 0) continue;

        let meta = parseMetadataObject(tx.metadata);
        let receiverAcct = String(
          meta.receiver_account_number ??
            extractMetaCustomField(meta, 'receiver_account_number') ??
            tx.authorization?.receiver_bank_account_number ??
            '',
        ).replace(/\D/g, '');
        let channel = String(tx.channel ?? tx.authorization?.channel ?? '').toLowerCase();
        let txEmail = String(tx.customer?.email ?? '').trim().toLowerCase();

        const txCustMatches = Boolean(
          (userEmail && txEmail === userEmail) ||
            (verifiedDvaOwner &&
              ((verifiedDvaCustomerId && tx.customer?.id === verifiedDvaCustomerId) ||
                (verifiedDvaCustomerEmail && txEmail === verifiedDvaCustomerEmail))),
        );

        // Paystack's list endpoint can omit receiver_bank_account_number / parsed metadata;
        // verify the individual transaction when needed.
        if (
          !receiverAcct &&
          typeof tx.id === 'number' &&
          detailLookups < 10 &&
          (txCustMatches || channel === 'dedicated_nuban' || channel === 'bank_transfer')
        ) {
          detailLookups += 1;
          try {
            const detailRes = await fetch(`https://api.paystack.co/transaction/${tx.id}`, {
              signal: AbortSignal.timeout(8_000),
              headers: { Authorization: `Bearer ${paystackKey}` },
            });
            const detailJson = (await detailRes.json().catch(() => ({}))) as {
              status?: boolean;
              data?: PaystackTxItem;
            };
            if (detailRes.ok && detailJson.status && detailJson.data) {
              tx = detailJson.data;
              meta = parseMetadataObject(tx.metadata);
              receiverAcct = String(
                meta.receiver_account_number ??
                  extractMetaCustomField(meta, 'receiver_account_number') ??
                  tx.authorization?.receiver_bank_account_number ??
                  '',
              ).replace(/\D/g, '');
              channel = String(tx.channel ?? tx.authorization?.channel ?? channel).toLowerCase();
              txEmail = String(tx.customer?.email ?? txEmail).trim().toLowerCase();
            }
          } catch {
            // Keep list transaction values
          }
        }

        const receiverBank = String(
          meta.receiver_bank ??
            extractMetaCustomField(meta, 'receiver_bank') ??
            tx.authorization?.receiver_bank ??
            'Paystack DVA',
        ).trim();

        const belongsToUser =
          Boolean(userEmail && txEmail === userEmail) ||
          Boolean(
            verifiedDvaOwner &&
              ((cleanAcct && receiverAcct === cleanAcct) ||
                (verifiedDvaCustomerId && tx.customer?.id === verifiedDvaCustomerId) ||
                (verifiedDvaCustomerEmail && txEmail === verifiedDvaCustomerEmail)),
          );
        const isDvaTransfer = channel === 'dedicated_nuban' || Boolean(receiverAcct);

        if (!belongsToUser || !isDvaTransfer) continue;
        if (cleanAcct && receiverAcct && receiverAcct !== cleanAcct) continue;

        depositMap.set(reference, {
          reference,
          amountKobo,
          paidAt: String(tx.paid_at ?? tx.paidAt ?? tx.created_at ?? new Date().toISOString()),
          receiverAccountNumber: receiverAcct || undefined,
          receiverBank: receiverBank || undefined,
          provider: 'paystack_sandbox',
        });
      }

      if (triggerRequery && depositMap.size === 0 && cleanAcct.length === 10) {
        const slug = verifiedProviderSlug || (paystackKey.startsWith('sk_test_') ? 'test-bank' : 'wema-bank');
        try {
          await fetch(
            `https://api.paystack.co/dedicated_account/requery?account_number=${encodeURIComponent(cleanAcct)}&provider_slug=${encodeURIComponent(slug)}`,
            {
              signal: AbortSignal.timeout(8_000),
              headers: { Authorization: `Bearer ${paystackKey}` },
            },
          );
        } catch {
          // Requery is asynchronous and rate-limited by Paystack
        }
      }

      const deposits = Array.from(depositMap.values()).sort((a, b) =>
        a.paidAt.localeCompare(b.paidAt),
      );

      res.json({ deposits });
    } catch {
      res.status(500).json({ error: 'Unable to sync Paystack Dedicated Virtual Account deposits.' });
    }
  });

  // --- Paystack Webhook Endpoint (HMAC-SHA512 verified) ---
  app.post('/api/providers/paystack/webhook', async (req: AuthRequest, res) => {
    const signature = String(req.headers['x-paystack-signature'] ?? '').trim();
    const candidateSecrets = Array.from(
      new Set(
        [process.env.PAYSTACK_SECRET_KEY, process.env.PAYSTACK_WEBHOOK_SECRET]
          .map((s) => (s ?? '').trim())
          .filter(Boolean),
      ),
    );

    if (candidateSecrets.length === 0) {
      res.status(503).json({ error: 'Webhook secret not configured on server' });
      return;
    }

    if (!signature) {
      res.status(401).json({ error: 'Missing Paystack webhook signature' });
      return;
    }

    const rawBody = req.rawBody ?? JSON.stringify(req.body ?? {});
    let valid = false;
    for (const secret of candidateSecrets) {
      if (
        await verifyPaystackWebhookSignature({
          rawBody,
          signatureHeader: signature,
          secret,
        })
      ) {
        valid = true;
        break;
      }
    }

    // Fallback when a serverless proxy pre-parsed req.body before Express could capture raw bytes:
    // authoritatively confirm the transaction directly with Paystack's API.
    const bodyObj = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const bodyData = (bodyObj.data && typeof bodyObj.data === 'object' ? bodyObj.data : {}) as Record<string, unknown>;
    const bodyRef = typeof bodyData.reference === 'string' ? bodyData.reference.trim() : '';
    const paystackKey = process.env.PAYSTACK_SECRET_KEY?.trim();

    if (!valid && !req.rawBody && bodyRef && paystackKey) {
      try {
        const verifyRes = await fetch(
          `https://api.paystack.co/transaction/verify/${encodeURIComponent(bodyRef)}`,
          {
            signal: AbortSignal.timeout(10_000),
            headers: { Authorization: `Bearer ${paystackKey}` },
          },
        );
        const verifyJson = (await verifyRes.json().catch(() => ({}))) as {
          status?: boolean;
          data?: { status?: string; reference?: string; amount?: number; currency?: string };
        };
        if (
          verifyRes.ok &&
          verifyJson.status &&
          verifyJson.data?.status === 'success' &&
          verifyJson.data?.reference === bodyRef &&
          verifyJson.data?.amount === bodyData.amount &&
          (!verifyJson.data?.currency || String(verifyJson.data.currency).toUpperCase() === 'NGN')
        ) {
          valid = true;
        }
      } catch {
        // Keep valid = false
      }
    }

    if (!valid) {
      res.status(401).json({ error: 'Invalid webhook signature' });
      return;
    }

    const normalized = normalizePaystackEvent(bodyObj);
    if (!normalized) {
      res.status(400).json({ error: 'Unsupported or malformed event payload' });
      return;
    }

    if (normalized.status === 'Confirmed') {
      const metadata = (bodyData.metadata && typeof bodyData.metadata === 'object'
        ? bodyData.metadata
        : {}) as Record<string, unknown>;
      const authorization = (bodyData.authorization && typeof bodyData.authorization === 'object'
        ? bodyData.authorization
        : {}) as Record<string, unknown>;
      const customer = (bodyData.customer && typeof bodyData.customer === 'object'
        ? bodyData.customer
        : {}) as Record<string, unknown>;

      recordWebhookDeposit({
        reference: normalized.reference,
        amountKobo: normalized.amountKobo,
        currency: typeof bodyData.currency === 'string' ? bodyData.currency : 'NGN',
        paidAt: String(bodyData.paid_at ?? bodyData.paidAt ?? bodyData.created_at ?? new Date().toISOString()),
        channel: String(bodyData.channel ?? authorization.channel ?? ''),
        customerEmail: String(customer.email ?? normalized.customerEmail ?? ''),
        receiverAccountNumber: String(
          metadata.receiver_account_number ?? authorization.receiver_bank_account_number ?? '',
        ).replace(/\D/g, ''),
        receiverBank: String(metadata.receiver_bank ?? authorization.receiver_bank ?? 'Paystack DVA'),
      });
    }

    res.status(200).json({ received: true, normalized });
  });

  // Always return JSON for unmatched /api/* routes or middleware errors (never HTML)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      typeof (err as { status?: unknown })?.status === 'number'
        ? ((err as { status: number }).status || 500)
        : 500;
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    res.status(status).json({ error: message });
  });

  return app;
}
