import type { LedgerEntry, TransactionCategory } from './types.ts';

export interface DoubleEntryInput {
  id: string;
  uid: string;
  journalReference: string;
  transactionReference: string;
  debitAccountId: string;
  creditAccountId: string;
  amountKobo: number;
  entryType: TransactionCategory;
  description: string;
}

export function buildBalancedLedgerEntry(input: DoubleEntryInput): Omit<LedgerEntry, 'createdAt'> {
  if (!Number.isSafeInteger(input.amountKobo) || input.amountKobo <= 0) {
    throw new Error('Ledger entry amount must be a positive integer in Kobo.');
  }
  if (!input.debitAccountId || !input.creditAccountId || input.debitAccountId === input.creditAccountId) {
    throw new Error('Double-entry posting requires distinct debit and credit accounts.');
  }
  return {
    id: input.id,
    uid: input.uid,
    journalReference: input.journalReference,
    transactionReference: input.transactionReference,
    debitAccountId: input.debitAccountId,
    creditAccountId: input.creditAccountId,
    amountKobo: input.amountKobo,
    entryType: input.entryType,
    description: input.description,
  };
}

export function buildReversalLedgerEntry(
  original: Omit<LedgerEntry, 'createdAt'>,
  reversalId: string,
  reversalRef: string,
): Omit<LedgerEntry, 'createdAt'> {
  return buildBalancedLedgerEntry({
    id: reversalId,
    uid: original.uid,
    journalReference: `${reversalRef}_REV`,
    transactionReference: reversalRef,
    debitAccountId: original.creditAccountId,
    creditAccountId: original.debitAccountId,
    amountKobo: original.amountKobo,
    entryType: 'reversal',
    description: `Reversal of ${original.transactionReference}: ${original.description}`.slice(0, 200),
  });
}

export interface LedgerVerificationResult {
  balanced: boolean;
  totalDebitsKobo: number;
  totalCreditsKobo: number;
  netAccountSumKobo: number;
  accountBalances: Record<string, number>;
}

/**
 * Verifies the accounting invariant: across all double-entry postings,
 * total debits equal total credits and the sum of all account net deltas is 0.
 */
export function verifyDoubleEntryLedger(entries: Array<Pick<LedgerEntry, 'debitAccountId' | 'creditAccountId' | 'amountKobo'>>): LedgerVerificationResult {
  let totalDebitsKobo = 0;
  let totalCreditsKobo = 0;
  const accountBalances: Record<string, number> = {};

  for (const entry of entries) {
    if (!Number.isSafeInteger(entry.amountKobo) || entry.amountKobo <= 0) {
      return {
        balanced: false,
        totalDebitsKobo,
        totalCreditsKobo,
        netAccountSumKobo: -1,
        accountBalances,
      };
    }
    if (entry.debitAccountId === entry.creditAccountId) {
      return {
        balanced: false,
        totalDebitsKobo,
        totalCreditsKobo,
        netAccountSumKobo: -1,
        accountBalances,
      };
    }
    totalDebitsKobo += entry.amountKobo;
    totalCreditsKobo += entry.amountKobo;
    accountBalances[entry.debitAccountId] = (accountBalances[entry.debitAccountId] ?? 0) + entry.amountKobo;
    accountBalances[entry.creditAccountId] = (accountBalances[entry.creditAccountId] ?? 0) - entry.amountKobo;
  }

  const netAccountSumKobo = Object.values(accountBalances).reduce((sum, val) => sum + val, 0);

  return {
    balanced: totalDebitsKobo === totalCreditsKobo && netAccountSumKobo === 0,
    totalDebitsKobo,
    totalCreditsKobo,
    netAccountSumKobo,
    accountBalances,
  };
}
