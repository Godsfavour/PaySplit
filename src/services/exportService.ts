import { jsPDF } from 'jspdf';
import { formatKoboToNaira } from '../domain/currency.ts';
import type { SplitExecution, SplitExecutionItem, TransactionRecord, UserProfile } from '../domain/types.ts';

function formatTimestamp(ts: unknown): string {
  if (!ts) return new Date().toLocaleString('en-NG');
  if (typeof (ts as { toDate?: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate().toLocaleString('en-NG');
  }
  return new Date().toLocaleString('en-NG');
}

function downloadBlob(content: Blob, filename: string) {
  const url = URL.createObjectURL(content);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportTransactionsCsv(transactions: TransactionRecord[]) {
  const headers = [
    'Date',
    'Reference',
    'Category',
    'Direction',
    'Destination',
    'Amount (NGN)',
    'Status',
    'Provider Reference',
    'Narration',
  ];

  const rows = transactions.map((t) => [
    formatTimestamp(t.createdAt),
    t.reference,
    t.category,
    t.direction,
    t.destinationName,
    formatKoboToNaira(t.amountKobo),
    t.status,
    t.providerReference,
    t.narration,
  ]);

  const csvLines = [headers, ...rows]
    .map((row) => row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\n');

  downloadBlob(new Blob([csvLines], { type: 'text/csv;charset=utf-8;' }), `paysplit-statement-${Date.now()}.csv`);
}

export function exportStatementPdf(profile: UserProfile | null, transactions: TransactionRecord[]) {
  const pdf = new jsPDF();
  pdf.setFontSize(18);
  pdf.text('PaySplit Account Statement', 14, 20);
  pdf.setFontSize(10);
  pdf.text(`Account Holder: ${profile ? `${profile.firstName} ${profile.lastName}` : 'Customer'}`, 14, 28);
  pdf.text(`Email: ${profile?.email ?? ''}`, 14, 34);
  pdf.text(`Generated: ${new Date().toLocaleString('en-NG')}`, 14, 40);

  let y = 52;
  pdf.setFontSize(9);
  pdf.text('Reference', 14, y);
  pdf.text('Category', 55, y);
  pdf.text('Destination', 92, y);
  pdf.text('Amount', 142, y);
  pdf.text('Status', 176, y);
  y += 4;
  pdf.line(14, y, 196, y);
  y += 6;

  for (const tx of transactions.slice(0, 35)) {
    if (y > 275) {
      pdf.addPage();
      y = 20;
    }
    pdf.text(tx.reference.slice(0, 18), 14, y);
    pdf.text(tx.category.slice(0, 18), 55, y);
    pdf.text(tx.destinationName.slice(0, 22), 92, y);
    pdf.text(formatKoboToNaira(tx.amountKobo), 142, y);
    pdf.text(tx.status, 176, y);
    y += 7;
  }

  pdf.save(`paysplit-statement-${Date.now()}.pdf`);
}

export function exportDisbursementReceiptPdf(
  profile: UserProfile | null,
  tx: TransactionRecord,
  execution?: SplitExecution,
  items?: SplitExecutionItem[],
) {
  const pdf = new jsPDF();
  pdf.setFontSize(18);
  pdf.text('PaySplit Disbursement Receipt', 14, 22);
  pdf.setFontSize(10);
  pdf.text(`Reference: ${tx.reference}`, 14, 34);
  pdf.text(`Provider Reference: ${tx.providerReference || 'INTERNAL_LEDGER'}`, 14, 41);
  pdf.text(`Date: ${formatTimestamp(tx.createdAt)}`, 14, 48);
  pdf.text(`Account Holder: ${profile ? `${profile.firstName} ${profile.lastName}` : 'Customer'}`, 14, 55);
  pdf.text(`Destination: ${tx.destinationName}`, 14, 62);
  pdf.text(`Amount: ${formatKoboToNaira(tx.amountKobo)}`, 14, 69);
  pdf.text(`Status: ${tx.status}`, 14, 76);
  pdf.text(`Narration: ${tx.narration}`, 14, 83);

  if (execution && items && items.length > 0) {
    let y = 98;
    pdf.setFontSize(12);
    pdf.text(`Split Execution Breakdown (${execution.executionType})`, 14, y);
    y += 8;
    pdf.setFontSize(9);
    for (const item of items) {
      pdf.text(
        `P${item.priority} | ${item.ruleName} (${item.destinationName}) | Req: ${formatKoboToNaira(item.requestedKobo)} | Actual: ${formatKoboToNaira(item.actualKobo)} | ${item.status}`,
        14,
        y,
      );
      y += 7;
    }
  }

  pdf.save(`paysplit-receipt-${tx.reference}.pdf`);
}
