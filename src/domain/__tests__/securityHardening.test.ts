import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { createApiApp } from '../../../serverApp.ts';
import { sanitizeAvatarUrl } from '../../lib/safeUrl.ts';
import { validateStrongPassword } from '../passwordPolicy.ts';

async function withTestServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
  const app = createApiApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

describe('Security Hardening & Auth Protection', () => {
  it('enforces strong password policy', () => {
    expect(validateStrongPassword('short')).toBeTruthy();
    expect(validateStrongPassword('alllowercase1')).toBeTruthy();
    expect(validateStrongPassword('ALLUPPERCASE1')).toBeTruthy();
    expect(validateStrongPassword('NoDigitsHere')).toBeTruthy();
    expect(validateStrongPassword('Paysplit2026!')).toBeNull();
  });

  it('sanitizes avatar URLs and blocks dangerous schemes', () => {
    expect(sanitizeAvatarUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeAvatarUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe('');
    expect(sanitizeAvatarUrl('http://example.com/avatar.png')).toBe('');
    expect(sanitizeAvatarUrl('https://lh3.googleusercontent.com/a/avatar')).toBe(
      'https://lh3.googleusercontent.com/a/avatar',
    );
    expect(sanitizeAvatarUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg==')).toBe(
      'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    );
  });

  it('sets hardened response headers and blocks cross-origin mutating requests', async () => {
    await withTestServer(async (baseUrl) => {
      const healthRes = await fetch(`${baseUrl}/api/health`);
      expect(healthRes.status).toBe(200);
      expect(healthRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(healthRes.headers.get('cache-control')).toBe('no-store');
      expect(healthRes.headers.get('cross-origin-opener-policy')).toBe('same-origin-allow-popups');
      expect(healthRes.headers.get('x-powered-by')).toBeNull();

      const crossOriginRes = await fetch(`${baseUrl}/api/auth/guard`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil-attacker.example',
        },
        body: JSON.stringify({ action: 'precheck', email: 'victim@example.com' }),
      });
      expect(crossOriginRes.status).toBe(403);
    });
  });

  it('locks out repeated failed login attempts after 5 failures and clears on success', async () => {
    await withTestServer(async (baseUrl) => {
      const testEmail = `guard-check-${Date.now()}@example.com`;
      for (let i = 0; i < 4; i += 1) {
        const res = await fetch(`${baseUrl}/api/auth/guard`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'fail', email: testEmail }),
        });
        expect(res.status).toBe(200);
      }

      const fifthRes = await fetch(`${baseUrl}/api/auth/guard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'fail', email: testEmail }),
      });
      expect(fifthRes.status).toBe(429);
      expect(Number(fifthRes.headers.get('retry-after'))).toBeGreaterThan(0);

      const blockedPrecheck = await fetch(`${baseUrl}/api/auth/guard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'precheck', email: testEmail }),
      });
      expect(blockedPrecheck.status).toBe(429);

      const clearRes = await fetch(`${baseUrl}/api/auth/guard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'success', email: testEmail }),
      });
      expect(clearRes.status).toBe(200);

      const afterReset = await fetch(`${baseUrl}/api/auth/guard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'precheck', email: testEmail }),
      });
      expect(afterReset.status).toBe(200);
    });
  });

  it('rejects unauthenticated access to protected provider routes', async () => {
    await withTestServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/providers/paystack/provision-account`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ firstName: 'Test', lastName: 'User' }),
      });
      expect(res.status).toBe(401);
    });
  });

  it('uses Paystack-compatible Nigerian bank codes for MFBs and commercial banks', async () => {
    const { NIGERIAN_BANKS } = await import('../types.ts');
    const byName = new Map(NIGERIAN_BANKS.map((b) => [b.name, b.code]));
    expect(byName.get('Moniepoint MFB')).toBe('50515');
    expect(byName.get('PalmPay')).toBe('999991');
    expect(byName.get('Globus Bank')).toBe('00103');
    expect(byName.get('Rubies Microfinance Bank')).toBe('125');
    expect(byName.get('Sparkle Microfinance Bank')).toBe('51310');
  });
});
