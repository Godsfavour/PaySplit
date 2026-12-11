import { describe, expect, it } from 'vitest';
import {
  formatBpsToPercent,
  formatKoboToNaira,
  maskAccountNumber,
  maskIdentityNumber,
  parseNairaInputToKobo,
  parsePercentInputToBps,
} from '../currency.ts';
import {
  buildBalancedLedgerEntry,
  buildReversalLedgerEntry,
  verifyDoubleEntryLedger,
} from '../ledger.ts';
import {
  normalizePaystackEvent,
  signPaystackPayloadForTest,
  verifyPaystackWebhookSignature,
} from '../providers.ts';
import { calculateSplitAllocation } from '../splitEngine.ts';
import type { SplitRule } from '../types.ts';

function makeRule(overrides: Partial<SplitRule>): SplitRule {
  return {
    id: overrides.id ?? 'rule_1',
    uid: 'user_1',
    name: overrides.name ?? 'Rule',
    destinationType: overrides.destinationType ?? 'wallet',
    destinationId: overrides.destinationId ?? 'dest_1',
    destinationName: overrides.destinationName ?? 'Destination',
    allocationMethod: overrides.allocationMethod ?? 'fixed',
    allocationValue: overrides.allocationValue ?? 100000,
    priority: overrides.priority ?? 1,
    status: overrides.status ?? 'active',
    createdAtMs: overrides.createdAtMs ?? 1000,
  };
}

describe('PaySplit Kobo Currency Utilities', () => {
  it('parses Naira inputs into exact integer Kobo without floating-point drift', () => {
    expect(parseNairaInputToKobo('600000')).toBe(60_000_000);
    expect(parseNairaInputToKobo('₦19.99')).toBe(1999);
    expect(parseNairaInputToKobo('1,250.5')).toBe(125_050);
    expect(formatKoboToNaira(60_000_000)).toBe('₦600,000.00');
    expect(formatKoboToNaira(24_000_000, { showDecimals: false })).toBe('₦240,000');
  });

  it('converts percentages to basis points and masks sensitive values', () => {
    expect(parsePercentInputToBps('10')).toBe(1000);
    expect(parsePercentInputToBps('12.5')).toBe(1250);
    expect(formatBpsToPercent(1250)).toBe('12.5%');
    expect(maskAccountNumber('0123456789')).toBe('******6789');
    expect(maskIdentityNumber('22334455667')).toBe('*******5667');
  });
});

describe('PaySplit Core Split Calculation Engine', () => {
  it('matches the PRD ₦600,000 scenario: 10% Wallet, ₦100,000 Beneficiary, ₦200,000 Wallet leaving ₦240,000', () => {
    const salaryKobo = parseNairaInputToKobo('600000'); // 60,000,000 kobo
    const rules: SplitRule[] = [
      makeRule({
        id: 'r3',
        name: 'House Rent Savings',
        destinationType: 'wallet',
        destinationId: 'w_rent',
        destinationName: 'Rent Wallet',
        allocationMethod: 'fixed',
        allocationValue: parseNairaInputToKobo('200000'),
        priority: 3,
      }),
      makeRule({
        id: 'r1',
        name: 'Emergency Reserve',
        destinationType: 'wallet',
        destinationId: 'w_emerg',
        destinationName: 'Emergency Wallet',
        allocationMethod: 'percentage',
        allocationValue: 1000, // 10%
        priority: 1,
      }),
      makeRule({
        id: 'r2',
        name: 'Family Support',
        destinationType: 'beneficiary',
        destinationId: 'b_fam',
        destinationName: 'Adaeze Okafor',
        allocationMethod: 'fixed',
        allocationValue: parseNairaInputToKobo('100000'),
        priority: 2,
      }),
    ];

    const result = calculateSplitAllocation({
      originalSalaryKobo: salaryKobo,
      availableFundsKobo: salaryKobo,
      rules,
    });

    expect(result.status).toBe('Successful');
    expect(result.items.map((i) => i.priority)).toEqual([1, 2, 3]);
    expect(result.items[0].requestedKobo).toBe(6_000_000); // ₦60,000
    expect(result.items[1].requestedKobo).toBe(10_000_000); // ₦100,000
    expect(result.items[2].requestedKobo).toBe(20_000_000); // ₦200,000
    expect(result.walletAllocatedKobo).toBe(26_000_000); // ₦260,000
    expect(result.beneficiaryAllocatedKobo).toBe(10_000_000); // ₦100,000
    expect(result.allocatedAmountKobo).toBe(36_000_000); // ₦360,000
    expect(result.remainingSalaryKobo).toBe(24_000_000); // ₦240,000
  });

  it('skips fixed-amount rule with Insufficient Funds without partial execution and continues to subsequent rules', () => {
    const salaryKobo = parseNairaInputToKobo('150000');
    const rules: SplitRule[] = [
      makeRule({
        id: 'r1',
        name: 'Priority 1 Fixed',
        allocationMethod: 'fixed',
        allocationValue: parseNairaInputToKobo('100000'),
        priority: 1,
      }),
      makeRule({
        id: 'r2',
        name: 'Too Large Fixed',
        allocationMethod: 'fixed',
        allocationValue: parseNairaInputToKobo('80000'), // Available is 50k -> skip!
        priority: 2,
      }),
      makeRule({
        id: 'r3',
        name: 'Affordable Subsequent Fixed',
        allocationMethod: 'fixed',
        allocationValue: parseNairaInputToKobo('40000'), // Available is 50k -> execute!
        priority: 3,
      }),
    ];

    const result = calculateSplitAllocation({
      originalSalaryKobo: salaryKobo,
      availableFundsKobo: salaryKobo,
      rules,
    });

    expect(result.status).toBe('Partially Completed');
    expect(result.items[0].status).toBe('Successful');
    expect(result.items[1].status).toBe('Skipped');
    expect(result.items[1].requestedKobo).toBe(8_000_000);
    expect(result.items[1].availableBeforeKobo).toBe(5_000_000);
    expect(result.items[1].actualKobo).toBe(0);
    expect(result.items[1].skipReason).toBe('Insufficient Funds');
    expect(result.items[2].status).toBe('Successful');
    expect(result.items[2].actualKobo).toBe(4_000_000);
    expect(result.remainingSalaryKobo).toBe(1_000_000); // ₦10,000 left
  });

  it('breaks priority ties by earlier creation timestamp and respects paused rules', () => {
    const salaryKobo = 10_000_000;
    const rules: SplitRule[] = [
      makeRule({ id: 'later', priority: 1, createdAtMs: 2000, allocationValue: 6_000_000 }),
      makeRule({ id: 'earlier', priority: 1, createdAtMs: 1000, allocationValue: 5_000_000 }),
      makeRule({ id: 'paused', priority: 1, createdAtMs: 500, status: 'paused', allocationValue: 5_000_000 }),
    ];

    const result = calculateSplitAllocation({
      originalSalaryKobo: salaryKobo,
      availableFundsKobo: salaryKobo,
      rules,
    });

    expect(result.items.map((i) => i.ruleId)).toEqual(['earlier', 'later']);
    expect(result.items[0].status).toBe('Successful');
    expect(result.items[1].status).toBe('Skipped');
    expect(result.items[1].skipReason).toBe('Insufficient Funds');
  });

  it('rounds percentage allocations down cleanly so total never exceeds available funds', () => {
    const salaryKobo = 101; // ₦1.01
    const rules: SplitRule[] = [
      makeRule({ id: 'a', priority: 1, allocationMethod: 'percentage', allocationValue: 3333 }),
      makeRule({ id: 'b', priority: 2, allocationMethod: 'percentage', allocationValue: 3333 }),
      makeRule({ id: 'c', priority: 3, allocationMethod: 'percentage', allocationValue: 3334 }),
    ];

    const result = calculateSplitAllocation({
      originalSalaryKobo: salaryKobo,
      availableFundsKobo: salaryKobo,
      rules,
    });

    expect(result.allocatedAmountKobo).toBeLessThanOrEqual(salaryKobo);
    expect(result.allocatedAmountKobo + result.remainingSalaryKobo).toBe(salaryKobo);
  });

  it('retains funds when external beneficiary transfer fails and reserves pending transfers', () => {
    const salaryKobo = 20_000_000;
    const rules: SplitRule[] = [
      makeRule({
        id: 'b_fail',
        destinationType: 'beneficiary',
        priority: 1,
        allocationValue: 10_000_000,
      }),
      makeRule({
        id: 'b_pending',
        destinationType: 'beneficiary',
        priority: 2,
        allocationValue: 5_000_000,
      }),
    ];

    const result = calculateSplitAllocation({
      originalSalaryKobo: salaryKobo,
      availableFundsKobo: salaryKobo,
      rules,
      transferOutcomeOverrides: {
        b_fail: 'Failed',
        b_pending: 'Pending',
      },
    });

    expect(result.status).toBe('Partially Completed');
    expect(result.items[0].status).toBe('Failed');
    expect(result.items[0].actualKobo).toBe(0);
    expect(result.items[1].status).toBe('Pending');
    expect(result.pendingReservedKobo).toBe(5_000_000);
    expect(result.remainingSalaryKobo).toBe(15_000_000);
  });
});

describe('Double-Entry Ledger & Reversal Safety', () => {
  it('maintains zero-sum balance across salary receipt, wallet allocation, beneficiary transfer, and reversal', () => {
    const salaryEntry = buildBalancedLedgerEntry({
      id: 'le_1',
      uid: 'u1',
      journalReference: 'JRN_1',
      transactionReference: 'TX_SAL_1',
      debitAccountId: 'salary_u1',
      creditAccountId: 'ext_clearing_u1',
      amountKobo: 60_000_000,
      entryType: 'salary_received',
      description: 'Confirmed salary deposit',
    });

    const walletEntry = buildBalancedLedgerEntry({
      id: 'le_2',
      uid: 'u1',
      journalReference: 'JRN_2',
      transactionReference: 'TX_WAL_1',
      debitAccountId: 'wallet_1',
      creditAccountId: 'salary_u1',
      amountKobo: 6_000_000,
      entryType: 'wallet_allocation',
      description: 'Emergency wallet split',
    });

    const benEntry = buildBalancedLedgerEntry({
      id: 'le_3',
      uid: 'u1',
      journalReference: 'JRN_3',
      transactionReference: 'TX_BEN_1',
      debitAccountId: 'ben_settlement_u1',
      creditAccountId: 'salary_u1',
      amountKobo: 10_000_000,
      entryType: 'beneficiary_transfer',
      description: 'Family support transfer',
    });

    const reversalEntry = buildReversalLedgerEntry(benEntry, 'le_4', 'TX_REV_1');

    const check = verifyDoubleEntryLedger([salaryEntry, walletEntry, benEntry, reversalEntry]);
    expect(check.balanced).toBe(true);
    expect(check.netAccountSumKobo).toBe(0);
    expect(check.accountBalances['salary_u1']).toBe(54_000_000);
    expect(check.accountBalances['wallet_1']).toBe(6_000_000);
    expect(check.accountBalances['ben_settlement_u1']).toBe(0);
  });
});

describe('Paystack Webhook Signature Verification & Adapter', () => {
  it('verifies valid HMAC-SHA512 webhook signatures and rejects tampered payloads', async () => {
    const secret = 'sk_test_paysplit_secret_123';
    const body = JSON.stringify({
      event: 'charge.success',
      data: { id: 9912, reference: 'PSK_REF_001', amount: 60_000_000, status: 'success' },
    });
    const validSig = await signPaystackPayloadForTest(body, secret);

    expect(
      await verifyPaystackWebhookSignature({ rawBody: body, signatureHeader: validSig, secret }),
    ).toBe(true);
    expect(
      await verifyPaystackWebhookSignature({
        rawBody: body.replace('60000000', '90000000'),
        signatureHeader: validSig,
        secret,
      }),
    ).toBe(false);

    const normalized = normalizePaystackEvent(JSON.parse(body));
    expect(normalized).toEqual({
      provider: 'paystack_sandbox',
      reference: 'PSK_REF_001',
      eventId: '9912',
      amountKobo: 60_000_000,
      status: 'Confirmed',
      customerEmail: undefined,
    });
  });
});
