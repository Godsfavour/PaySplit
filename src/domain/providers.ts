export interface PaystackWebhookVerificationInput {
  rawBody: string;
  signatureHeader: string;
  secret: string;
}

/**
 * Pure WebCrypto/Node HMAC-SHA512 signature verification for Paystack webhooks.
 * Uses constant-time byte comparison.
 */
export async function verifyPaystackWebhookSignature(
  input: PaystackWebhookVerificationInput,
): Promise<boolean> {
  if (!input.rawBody || !input.signatureHeader || !input.secret) {
    return false;
  }

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(input.secret),
    { name: 'HMAC', hash: 'SHA-512' },
    false,
    ['sign'],
  );

  const signatureBuffer = await crypto.subtle.sign('HMAC', key, encoder.encode(input.rawBody));
  const computedHex = Array.from(new Uint8Array(signatureBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  const normalizedIncoming = input.signatureHeader.trim().toLowerCase();
  if (computedHex.length !== normalizedIncoming.length) {
    return false;
  }

  let mismatch = 0;
  for (let i = 0; i < computedHex.length; i += 1) {
    mismatch |= computedHex.charCodeAt(i) ^ normalizedIncoming.charCodeAt(i);
  }
  return mismatch === 0;
}

export async function signPaystackPayloadForTest(rawBody: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-512' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(rawBody));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export interface NormalizedProviderEvent {
  provider: 'paystack_sandbox' | 'assessment_demo';
  reference: string;
  eventId: string;
  amountKobo: number;
  status: 'Confirmed' | 'Pending' | 'Failed';
  customerEmail?: string;
}

/**
 * Provider adapter normalizing Paystack or assessment sandbox payloads into
 * PaySplit's internal event contract so core split logic is provider-agnostic.
 */
export function normalizePaystackEvent(payload: Record<string, unknown>): NormalizedProviderEvent | null {
  const event = typeof payload.event === 'string' ? payload.event : '';
  const data = (payload.data && typeof payload.data === 'object' ? payload.data : {}) as Record<string, unknown>;
  const reference = typeof data.reference === 'string' ? data.reference : '';
  const amount = typeof data.amount === 'number' ? Math.trunc(data.amount) : 0;

  if (!reference || amount <= 0) {
    return null;
  }

  const customer = (data.customer && typeof data.customer === 'object' ? data.customer : {}) as Record<string, unknown>;
  const customerEmail = typeof customer.email === 'string' ? customer.email : undefined;

  if (event === 'charge.success' || data.status === 'success') {
    return {
      provider: 'paystack_sandbox',
      reference,
      eventId: String(data.id ?? reference),
      amountKobo: amount,
      status: 'Confirmed',
      customerEmail,
    };
  }

  if (event === 'transfer.failed' || data.status === 'failed') {
    return {
      provider: 'paystack_sandbox',
      reference,
      eventId: String(data.id ?? reference),
      amountKobo: amount,
      status: 'Failed',
      customerEmail,
    };
  }

  return {
    provider: 'paystack_sandbox',
    reference,
    eventId: String(data.id ?? reference),
    amountKobo: amount,
    status: 'Pending',
    customerEmail,
  };
}
