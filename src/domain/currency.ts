export const KOBO_PER_NAIRA = 100;

/**
 * Parse a decimal Naira string (e.g. "600000" or "600000.50") into exact integer Kobo
 * without floating-point arithmetic.
 */
export function parseNairaInputToKobo(rawInput: string): number {
  const cleaned = rawInput.replace(/[,₦\s]/g, '').trim();
  if (!cleaned) return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new Error('Enter a valid Naira amount with up to 2 decimal places.');
  }
  const [nairaPart, koboPart = ''] = cleaned.split('.');
  const nairaInt = Number.parseInt(nairaPart, 10);
  const koboInt = Number.parseInt(koboPart.padEnd(2, '0'), 10);
  const totalKobo = nairaInt * KOBO_PER_NAIRA + koboInt;
  if (!Number.isSafeInteger(totalKobo) || totalKobo < 0) {
    throw new Error('Amount exceeds safe precision limit.');
  }
  return totalKobo;
}

/**
 * Format integer Kobo as Nigerian Naira (e.g. 60000000 -> "₦600,000.00").
 */
export function formatKoboToNaira(kobo: number, options?: { showDecimals?: boolean }): string {
  const safeKobo = Math.trunc(Number.isFinite(kobo) ? kobo : 0);
  const isNegative = safeKobo < 0;
  const absKobo = Math.abs(safeKobo);
  const naira = Math.floor(absKobo / KOBO_PER_NAIRA);
  const remKobo = absKobo % KOBO_PER_NAIRA;
  const formattedNaira = naira.toLocaleString('en-NG');
  const showDecimals = options?.showDecimals ?? true;
  const prefix = isNegative ? '-₦' : '₦';
  if (!showDecimals && remKobo === 0) {
    return `${prefix}${formattedNaira}`;
  }
  return `${prefix}${formattedNaira}.${String(remKobo).padStart(2, '0')}`;
}

/**
 * Convert percentage string (e.g. "10" or "12.5") into integer basis points (1000 or 1250).
 */
export function parsePercentInputToBps(rawInput: string): number {
  const cleaned = rawInput.replace(/[%\s]/g, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new Error('Enter a valid percentage with up to 2 decimal places.');
  }
  const [wholePart, fracPart = ''] = cleaned.split('.');
  const bps = Number.parseInt(wholePart, 10) * 100 + Number.parseInt(fracPart.padEnd(2, '0'), 10);
  if (bps <= 0 || bps > 10000) {
    throw new Error('Percentage must be greater than 0% and at most 100%.');
  }
  return bps;
}

export function formatBpsToPercent(bps: number): string {
  const whole = Math.floor(bps / 100);
  const frac = bps % 100;
  if (frac === 0) return `${whole}%`;
  return `${whole}.${String(frac).padStart(2, '0').replace(/0$/, '')}%`;
}

export function maskAccountNumber(accountNumber: string): string {
  const digits = accountNumber.replace(/\s+/g, '');
  if (digits.length <= 4) return digits;
  return `${'*'.repeat(digits.length - 4)}${digits.slice(-4)}`;
}

export function maskIdentityNumber(identifier: string): string {
  const digits = identifier.replace(/\s+/g, '');
  if (digits.length <= 4) return '****';
  return `${'*'.repeat(digits.length - 4)}${digits.slice(-4)}`;
}
