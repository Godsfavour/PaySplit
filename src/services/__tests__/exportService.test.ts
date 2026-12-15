import { describe, expect, it } from 'vitest';
import type { SplitExecution, SplitExecutionItem, TransactionRecord, UserProfile } from '../../domain/types.ts';
import {
  buildDisbursementReceiptPdfDocument,
  buildStatementPdfDocument,
} from '../exportService.ts';

const sampleProfile: UserProfile = {
  uid: 'user_123',
  firstName: 'Godsfavour',
  lastName: 'Innocent',
  email: 'godsfavourinnocent@gmail.com',
  phone: '+234 801 234 5678',
  country: 'Nigeria',
  onboardingCompleted: true,
  kycStatus: 'Approved',
};

function makeTx(index: number): TransactionRecord {
  return {
    id: `tx_${index}`,
    uid: 'user_123',
    executionId: `exec_${index}`,
    paymentId: `pay_${index}`,
    reference: `PSK_REF_${1000 + index}`,
    idempotencyKey: `idem_${index}`,
    category: index % 3 === 0 ? 'salary_received' : index % 2 === 0 ? 'wallet_allocation' : 'beneficiary_transfer',
    direction: index % 3 === 0 ? 'credit' : 'debit',
    destinationType: index % 3 === 0 ? 'salary_account' : index % 2 === 0 ? 'wallet' : 'beneficiary',
    destinationId: `dest_${index}`,
    destinationName: index % 3 === 0 ? 'PaySplit Salary Account' : `Destination ${index} - Long Description Bank`,
    amountKobo: 1500000 + index * 25000,
    status: 'Successful',
    providerReference: `PROV_${index}`,
    narration: 'Automated salary split transfer',
    createdAt: new Date(Date.UTC(2026, 11, 14, 10, index % 60)),
  };
}

describe('exportService PDF generation', () => {
  it('builds a multi-page statement PDF containing the account owner name and table output', async () => {
    const transactions = Array.from({ length: 42 }, (_, i) => makeTx(i + 1));
    const pdf = await buildStatementPdfDocument(sampleProfile, transactions);

    expect(pdf.getNumberOfPages()).toBeGreaterThanOrEqual(2);
    const rawPdf = pdf.output('datauristring');
    expect(rawPdf.startsWith('data:application/pdf')).toBe(true);

    // Inspect page 1 stream text to confirm bold owner name, brand header, and NGN formatting
    const page1Content = (pdf.internal as unknown as { pages: string[][] }).pages[1].join('\n');
    expect(page1Content).toContain('Paysplit');
    expect(page1Content).toContain('ACCOUNT STATEMENT');
    expect(page1Content).toContain('Godsfavour Innocent');
    expect(page1Content).toContain('NGN');
    expect(page1Content).not.toContain('₦');
  });

  it('builds a disbursement receipt PDF with split execution breakdown table', async () => {
    const tx = makeTx(1);
    const execution: SplitExecution = {
      id: 'exec_1',
      uid: 'user_123',
      salaryPaymentId: 'sal_1',
      executionType: 'automatic',
      idempotencyKey: 'exec_idem_1',
      originalSalaryKobo: 30000000,
      allocatedAmountKobo: 15000000,
      walletAllocatedKobo: 10000000,
      beneficiaryAllocatedKobo: 5000000,
      remainingSalaryKobo: 15000000,
      status: 'Successful',
    };
    const items: SplitExecutionItem[] = [
      {
        id: 'item_1',
        uid: 'user_123',
        executionId: 'exec_1',
        ruleId: 'rule_1',
        ruleName: 'Rent Reserve',
        destinationType: 'wallet',
        destinationId: 'wal_1',
        destinationName: 'Rent Wallet',
        priority: 1,
        allocationMethod: 'fixed',
        allocationValue: 10000000,
        requestedKobo: 10000000,
        actualKobo: 10000000,
        availableBeforeKobo: 30000000,
        availableAfterKobo: 20000000,
        status: 'Successful',
        skipReason: '',
        transactionReference: tx.reference,
      },
    ];

    const pdf = await buildDisbursementReceiptPdfDocument(sampleProfile, tx, execution, items);
    expect(pdf.getNumberOfPages()).toBe(1);
    const page1Content = (pdf.internal as unknown as { pages: string[][] }).pages[1].join('\n');
    expect(page1Content).toContain('TRANSACTION RECEIPT');
    expect(page1Content).toContain('Godsfavour Innocent');
    expect(page1Content).toContain('Split Execution Breakdown');
    expect(page1Content).toContain('Rent Reserve');
  });
});
