import { jsPDF } from 'jspdf';
import type { SplitExecution, SplitExecutionItem, TransactionRecord, UserProfile } from '../domain/types.ts';

const BRAND_LOGO_URL = '/assets/aistudio/paysplit_icon_c7e426d8.png';
const PAGE_MARGIN_X = 14;
const CONTENT_WIDTH = 182; // A4 width (210mm) - 2 * 14mm
const PAGE_BOTTOM_LIMIT = 278;

let cachedLogoDataUrl: string | null | undefined;

function toDateObj(ts: unknown): Date | null {
  if (!ts) return null;
  if (ts instanceof Date) return Number.isNaN(ts.getTime()) ? null : ts;
  if (typeof (ts as { toDate?: () => Date }).toDate === 'function') {
    const d = (ts as { toDate: () => Date }).toDate();
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof (ts as { seconds?: unknown }).seconds === 'number') {
    const d = new Date((ts as { seconds: number }).seconds * 1000);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof ts === 'number' || typeof ts === 'string') {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function formatTimestamp(ts: unknown): string {
  const d = toDateObj(ts) ?? new Date();
  const datePart = d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const timePart = d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  return `${datePart}, ${timePart}`;
}

function sanitizePdfText(value: unknown): string {
  return String(value ?? '')
    .replace(/₦/g, 'NGN ')
    .replace(/→/g, '->')
    .replace(/[—–]/g, '-')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatKoboForPdf(kobo: number, options?: { signedDirection?: 'credit' | 'debit' }): string {
  const safeKobo = Math.trunc(Number.isFinite(kobo) ? kobo : 0);
  const absKobo = Math.abs(safeKobo);
  const naira = Math.floor(absKobo / 100);
  const remKobo = absKobo % 100;
  const formatted = `${naira.toLocaleString('en-US')}.${String(remKobo).padStart(2, '0')}`;
  if (options?.signedDirection === 'credit') {
    return `+NGN ${formatted}`;
  }
  if (options?.signedDirection === 'debit' || safeKobo < 0) {
    return `-NGN ${formatted}`;
  }
  return `NGN ${formatted}`;
}

function getCategoryLabel(category: TransactionRecord['category']): string {
  switch (category) {
    case 'salary_received':
      return 'Salary Deposit';
    case 'wallet_allocation':
      return 'Savings Wallet';
    case 'beneficiary_transfer':
      return 'Beneficiary';
    case 'wallet_to_salary':
      return 'Wallet Return';
    case 'reversal':
      return 'Reversal';
    default:
      return String(category);
  }
}

function getAccountOwnerName(profile: UserProfile | null): string {
  if (!profile) return 'Account Owner';
  const fullName = `${profile.firstName ?? ''} ${profile.lastName ?? ''}`.trim();
  return sanitizePdfText(fullName || profile.email || 'Account Owner');
}

async function loadBrandLogoDataUrl(): Promise<string | null> {
  if (cachedLogoDataUrl !== undefined) {
    return cachedLogoDataUrl;
  }
  if (typeof window === 'undefined' || typeof Image === 'undefined' || typeof document === 'undefined') {
    cachedLogoDataUrl = null;
    return null;
  }

  try {
    const dataUrl = await new Promise<string | null>((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const timer = window.setTimeout(() => resolve(null), 2000);

      img.onload = () => {
        window.clearTimeout(timer);
        try {
          const canvas = document.createElement('canvas');
          canvas.width = 128;
          canvas.height = 128;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.drawImage(img, 0, 0, 128, 128);
          resolve(canvas.toDataURL('image/png'));
        } catch {
          resolve(null);
        }
      };

      img.onerror = () => {
        window.clearTimeout(timer);
        resolve(null);
      };

      img.src = BRAND_LOGO_URL;
    });
    cachedLogoDataUrl = dataUrl;
    return dataUrl;
  } catch {
    cachedLogoDataUrl = null;
    return null;
  }
}

function drawTopLeftLogo(pdf: jsPDF, logoDataUrl: string | null, x = PAGE_MARGIN_X, y = 12) {
  if (logoDataUrl) {
    pdf.addImage(logoDataUrl, 'PNG', x, y, 9.5, 9.5);
  } else {
    // Crisp vector fallback matching the Paysplit mark
    pdf.setFillColor(51, 167, 245);
    pdf.roundedRect(x, y, 9.5, 9.5, 2, 2, 'F');
    pdf.setDrawColor(255, 255, 255);
    pdf.setLineWidth(1.1);
    pdf.line(x + 2, y + 7.5, x + 7.5, y + 2);
  }

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(16);
  pdf.setTextColor(15, 23, 42);
  pdf.text('Paysplit', x + 12, y + 5.8);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.8);
  pdf.setTextColor(100, 116, 139);
  pdf.text('Automated Salary Split & Disbursement', x + 12, y + 9.6);
}

function drawDocumentHeader(
  pdf: jsPDF,
  logoDataUrl: string | null,
  title: string,
  subtitleRight: string,
  generatedLabel: string,
  compact = false,
): number {
  drawTopLeftLogo(pdf, logoDataUrl, PAGE_MARGIN_X, compact ? 10 : 12);

  const rightX = PAGE_MARGIN_X + CONTENT_WIDTH;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(compact ? 10.5 : 13);
  pdf.setTextColor(15, 23, 42);
  pdf.text(title, rightX, compact ? 15 : 16.5, { align: 'right' });

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(71, 85, 105);
  pdf.text(subtitleRight, rightX, compact ? 19.5 : 21.2, { align: 'right' });
  if (!compact) {
    pdf.text(`Generated: ${generatedLabel}`, rightX, 25.4, { align: 'right' });
  }

  const lineY = compact ? 23 : 29;
  pdf.setDrawColor(51, 167, 245);
  pdf.setLineWidth(0.6);
  pdf.line(PAGE_MARGIN_X, lineY, PAGE_MARGIN_X + CONTENT_WIDTH, lineY);

  return lineY + 5;
}

function drawAccountOwnerBox(
  pdf: jsPDF,
  y: number,
  ownerName: string,
  profile: UserProfile | null,
  extraRightLabel?: string,
  extraRightValue?: string,
): number {
  const boxHeight = 20;
  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(148, 163, 184);
  pdf.setLineWidth(0.35);
  pdf.rect(PAGE_MARGIN_X, y, CONTENT_WIDTH, boxHeight, 'FD');

  // Vertical divider inside box
  const splitX = PAGE_MARGIN_X + 114;
  pdf.setDrawColor(203, 213, 225);
  pdf.setLineWidth(0.25);
  pdf.line(splitX, y, splitX, y + boxHeight);

  // Left: Account Owner in BOLD letters
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.2);
  pdf.setTextColor(100, 116, 139);
  pdf.text('ACCOUNT OWNER', PAGE_MARGIN_X + 4, y + 5.2);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(13);
  pdf.setTextColor(15, 23, 42);
  const clippedName = pdf.splitTextToSize(ownerName, 106)[0] || ownerName;
  pdf.text(clippedName, PAGE_MARGIN_X + 4, y + 11.4);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(71, 85, 105);
  const contactParts = [profile?.email, profile?.phone].filter(Boolean).map(sanitizePdfText);
  pdf.text(contactParts.join('  |  ') || 'Verified PaySplit Account', PAGE_MARGIN_X + 4, y + 16.8);

  // Right: Account metadata
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.2);
  pdf.setTextColor(100, 116, 139);
  pdf.text(extraRightLabel ?? 'STATEMENT CURRENCY', splitX + 4, y + 5.2);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text(extraRightValue ?? 'NGN (Nigerian Naira)', splitX + 4, y + 11.2);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(71, 85, 105);
  const kycText = profile?.kycStatus ? `KYC Status: ${sanitizePdfText(profile.kycStatus)}` : 'PaySplit Nigeria';
  pdf.text(kycText, splitX + 4, y + 16.8);

  return y + boxHeight + 5;
}

interface TableColumn {
  header: string;
  width: number;
  align?: 'left' | 'center' | 'right';
}

interface TableCellStyle {
  textColor?: [number, number, number];
  bold?: boolean;
}

function drawBorderedTable(params: {
  pdf: jsPDF;
  startY: number;
  columns: TableColumn[];
  rows: string[][];
  cellStyles?: (rowIdx: number, colIdx: number) => TableCellStyle | undefined;
  headerFill?: [number, number, number];
  headerTextColor?: [number, number, number];
  onPageBreak?: () => number;
}): number {
  const {
    pdf,
    columns,
    rows,
    cellStyles,
    headerFill = [15, 23, 42],
    headerTextColor = [255, 255, 255],
    onPageBreak,
  } = params;
  let y = params.startY;
  const headerHeight = 8.5;
  const lineHeight = 3.8;
  const padX = 2.2;
  const padY = 2.4;

  const drawHeaderRow = (curY: number): number => {
    let x = PAGE_MARGIN_X;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.8);

    for (const col of columns) {
      pdf.setFillColor(headerFill[0], headerFill[1], headerFill[2]);
      pdf.setDrawColor(51, 65, 85);
      pdf.setLineWidth(0.3);
      pdf.rect(x, curY, col.width, headerHeight, 'FD');

      pdf.setTextColor(headerTextColor[0], headerTextColor[1], headerTextColor[2]);
      const align = col.align ?? 'left';
      const textX =
        align === 'right'
          ? x + col.width - padX
          : align === 'center'
            ? x + col.width / 2
            : x + padX;
      pdf.text(col.header, textX, curY + 5.6, { align });
      x += col.width;
    }

    // Crisp outer border around header row
    pdf.setDrawColor(15, 23, 42);
    pdf.setLineWidth(0.4);
    pdf.rect(PAGE_MARGIN_X, curY, CONTENT_WIDTH, headerHeight, 'S');
    return curY + headerHeight;
  };

  y = drawHeaderRow(y);

  for (let rowIdx = 0; rowIdx < rows.length; rowIdx += 1) {
    const row = rows[rowIdx];
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.8);

    const wrappedCells = columns.map((col, colIdx) => {
      const style = cellStyles?.(rowIdx, colIdx);
      pdf.setFont('helvetica', style?.bold ? 'bold' : 'normal');
      const maxTextWidth = Math.max(4, col.width - padX * 2);
      const rawText = sanitizePdfText(row[colIdx] ?? '-');
      return pdf.splitTextToSize(rawText || '-', maxTextWidth) as string[];
    });

    const maxLines = Math.max(1, ...wrappedCells.map((lines) => lines.length));
    const rowHeight = Math.max(7.5, maxLines * lineHeight + padY * 2);

    if (y + rowHeight > PAGE_BOTTOM_LIMIT) {
      pdf.addPage();
      y = onPageBreak ? onPageBreak() : 16;
      y = drawHeaderRow(y);
    }

    const isEven = rowIdx % 2 === 1;
    let x = PAGE_MARGIN_X;

    for (let colIdx = 0; colIdx < columns.length; colIdx += 1) {
      const col = columns[colIdx];
      const style = cellStyles?.(rowIdx, colIdx);
      const lines = wrappedCells[colIdx];

      if (isEven) {
        pdf.setFillColor(248, 250, 252);
      } else {
        pdf.setFillColor(255, 255, 255);
      }
      pdf.setDrawColor(180, 192, 208);
      pdf.setLineWidth(0.28);
      pdf.rect(x, y, col.width, rowHeight, 'FD');

      pdf.setFont('helvetica', style?.bold ? 'bold' : 'normal');
      pdf.setFontSize(7.8);
      const tc = style?.textColor ?? [30, 41, 59];
      pdf.setTextColor(tc[0], tc[1], tc[2]);

      const align = col.align ?? 'left';
      const textX =
        align === 'right'
          ? x + col.width - padX
          : align === 'center'
            ? x + col.width / 2
            : x + padX;
      const startTextY = y + padY + 2.7;

      for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
        pdf.text(lines[lineIdx], textX, startTextY + lineIdx * lineHeight, { align });
      }

      x += col.width;
    }

    y += rowHeight;
  }

  return y;
}

function addPageFooters(pdf: jsPDF, ownerName: string) {
  const totalPages = pdf.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    pdf.setPage(p);
    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.25);
    pdf.line(PAGE_MARGIN_X, 283, PAGE_MARGIN_X + CONTENT_WIDTH, 283);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(100, 116, 139);
    pdf.text(`PaySplit Nigeria  |  Account Owner: ${ownerName}`, PAGE_MARGIN_X, 287.5);
    pdf.text(`Page ${p} of ${totalPages}`, PAGE_MARGIN_X + CONTENT_WIDTH, 287.5, { align: 'right' });
  }
}

export async function buildStatementPdfDocument(
  profile: UserProfile | null,
  transactions: TransactionRecord[],
): Promise<jsPDF> {
  const logoDataUrl = await loadBrandLogoDataUrl();
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const ownerName = getAccountOwnerName(profile);
  const generatedAt = formatTimestamp(new Date());

  let y = drawDocumentHeader(
    pdf,
    logoDataUrl,
    'ACCOUNT STATEMENT',
    `Transactions Export (${transactions.length} record${transactions.length === 1 ? '' : 's'})`,
    generatedAt,
  );

  y = drawAccountOwnerBox(pdf, y, ownerName, profile);

  // Bordered Summary Table
  let totalCreditsKobo = 0;
  let totalDebitsKobo = 0;
  for (const tx of transactions) {
    if (tx.status === 'Failed' || tx.status === 'Reversed') continue;
    if (tx.direction === 'credit') {
      totalCreditsKobo += tx.amountKobo;
    } else {
      totalDebitsKobo += tx.amountKobo;
    }
  }
  const netKobo = totalCreditsKobo - totalDebitsKobo;

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text('Statement Summary', PAGE_MARGIN_X, y + 1);
  y += 3.5;

  y = drawBorderedTable({
    pdf,
    startY: y,
    columns: [
      { header: 'Total Entries', width: 32, align: 'center' },
      { header: 'Total Credits (Inflow)', width: 50, align: 'right' },
      { header: 'Total Debits (Outflow)', width: 50, align: 'right' },
      { header: 'Net Movement', width: 50, align: 'right' },
    ],
    rows: [
      [
        String(transactions.length),
        formatKoboForPdf(totalCreditsKobo, { signedDirection: 'credit' }),
        formatKoboForPdf(totalDebitsKobo, { signedDirection: 'debit' }),
        formatKoboForPdf(netKobo),
      ],
    ],
    headerFill: [30, 41, 59],
    cellStyles: (_r, c) => {
      if (c === 1) return { bold: true, textColor: [21, 128, 61] };
      if (c === 2) return { bold: true, textColor: [185, 28, 28] };
      return { bold: true, textColor: [15, 23, 42] };
    },
  });

  y += 6;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text('Transaction & Split History', PAGE_MARGIN_X, y);
  y += 3;

  const txColumns: TableColumn[] = [
    { header: '#', width: 8, align: 'center' },
    { header: 'Date & Time', width: 29, align: 'left' },
    { header: 'Reference', width: 33, align: 'left' },
    { header: 'Destination', width: 38, align: 'left' },
    { header: 'Category', width: 25, align: 'left' },
    { header: 'Status', width: 19, align: 'center' },
    { header: 'Amount (NGN)', width: 30, align: 'right' },
  ];

  const txRows: string[][] =
    transactions.length === 0
      ? [['-', '-', 'No transactions recorded', '-', '-', '-', 'NGN 0.00']]
      : transactions.map((tx, idx) => [
          String(idx + 1),
          formatTimestamp(tx.createdAt),
          tx.reference,
          tx.destinationName,
          getCategoryLabel(tx.category),
          tx.status,
          formatKoboForPdf(tx.amountKobo, { signedDirection: tx.direction }),
        ]);

  drawBorderedTable({
    pdf,
    startY: y,
    columns: txColumns,
    rows: txRows,
    cellStyles: (rowIdx, colIdx) => {
      const tx = transactions[rowIdx];
      if (!tx) return undefined;
      if (colIdx === 5) {
        if (tx.status === 'Successful') return { bold: true, textColor: [21, 128, 61] };
        if (tx.status === 'Failed') return { bold: true, textColor: [185, 28, 28] };
        if (tx.status === 'Pending') return { bold: true, textColor: [180, 83, 9] };
      }
      if (colIdx === 6) {
        return {
          bold: true,
          textColor: tx.direction === 'credit' ? [21, 128, 61] : [15, 23, 42],
        };
      }
      return undefined;
    },
    onPageBreak: () => {
      const nextY = drawDocumentHeader(
        pdf,
        logoDataUrl,
        'ACCOUNT STATEMENT (CONTINUED)',
        `Account Owner: ${ownerName}`,
        generatedAt,
        true,
      );
      return nextY;
    },
  });

  addPageFooters(pdf, ownerName);
  return pdf;
}

export async function buildDisbursementReceiptPdfDocument(
  profile: UserProfile | null,
  tx: TransactionRecord,
  execution?: SplitExecution,
  items?: SplitExecutionItem[],
): Promise<jsPDF> {
  const logoDataUrl = await loadBrandLogoDataUrl();
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const ownerName = getAccountOwnerName(profile);
  const generatedAt = formatTimestamp(new Date());

  let y = drawDocumentHeader(
    pdf,
    logoDataUrl,
    'TRANSACTION RECEIPT',
    `Ref: ${sanitizePdfText(tx.reference)}`,
    generatedAt,
  );

  y = drawAccountOwnerBox(
    pdf,
    y,
    ownerName,
    profile,
    'TRANSACTION AMOUNT',
    formatKoboForPdf(tx.amountKobo, { signedDirection: tx.direction }),
  );

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text('Transaction Details', PAGE_MARGIN_X, y + 1);
  y += 3.5;

  const detailRows: string[][] = [
    ['Account Owner', ownerName],
    ['Reference', tx.reference],
    ['Provider Reference', tx.providerReference || 'INTERNAL_LEDGER'],
    ['Date & Time', formatTimestamp(tx.createdAt)],
    ['Category', getCategoryLabel(tx.category)],
    ['Direction', tx.direction === 'credit' ? 'Credit (Inflow)' : 'Debit (Outflow)'],
    ['Destination', tx.destinationName],
    ['Amount', formatKoboForPdf(tx.amountKobo, { signedDirection: tx.direction })],
    ['Status', tx.status],
    ['Narration', tx.narration || '-'],
  ];

  y = drawBorderedTable({
    pdf,
    startY: y,
    columns: [
      { header: 'Field', width: 52, align: 'left' },
      { header: 'Details', width: 130, align: 'left' },
    ],
    rows: detailRows,
    cellStyles: (rowIdx, colIdx) => {
      if (colIdx === 0) return { bold: true, textColor: [51, 65, 85] };
      if (rowIdx === 0 || rowIdx === 7) return { bold: true, textColor: [15, 23, 42] };
      if (rowIdx === 8) {
        if (tx.status === 'Successful') return { bold: true, textColor: [21, 128, 61] };
        if (tx.status === 'Failed') return { bold: true, textColor: [185, 28, 28] };
      }
      return undefined;
    },
  });

  if (execution && items && items.length > 0) {
    y += 7;
    if (y > 240) {
      pdf.addPage();
      y = drawDocumentHeader(
        pdf,
        logoDataUrl,
        'TRANSACTION RECEIPT (CONTINUED)',
        `Account Owner: ${ownerName}`,
        generatedAt,
        true,
      );
    }

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text(`Split Execution Breakdown (${sanitizePdfText(execution.executionType)})`, PAGE_MARGIN_X, y);
    y += 3.5;

    const itemRows = items.map((item) => [
      `P${item.priority}`,
      item.ruleName,
      item.destinationName,
      formatKoboForPdf(item.requestedKobo),
      formatKoboForPdf(item.actualKobo),
      item.status,
    ]);

    drawBorderedTable({
      pdf,
      startY: y,
      columns: [
        { header: 'Priority', width: 16, align: 'center' },
        { header: 'Rule', width: 38, align: 'left' },
        { header: 'Destination', width: 46, align: 'left' },
        { header: 'Requested', width: 30, align: 'right' },
        { header: 'Actual', width: 30, align: 'right' },
        { header: 'Status', width: 22, align: 'center' },
      ],
      rows: itemRows,
      cellStyles: (rowIdx, colIdx) => {
        const item = items[rowIdx];
        if (!item) return undefined;
        if (colIdx === 4) return { bold: true, textColor: [15, 23, 42] };
        if (colIdx === 5) {
          if (item.status === 'Successful') return { bold: true, textColor: [21, 128, 61] };
          if (item.status === 'Failed') return { bold: true, textColor: [185, 28, 28] };
        }
        return undefined;
      },
      onPageBreak: () =>
        drawDocumentHeader(
          pdf,
          logoDataUrl,
          'TRANSACTION RECEIPT (CONTINUED)',
          `Account Owner: ${ownerName}`,
          generatedAt,
          true,
        ),
    });
  }

  addPageFooters(pdf, ownerName);
  return pdf;
}

export async function exportStatementPdf(
  profile: UserProfile | null,
  transactions: TransactionRecord[],
): Promise<void> {
  const pdf = await buildStatementPdfDocument(profile, transactions);
  pdf.save(`paysplit-statement-${Date.now()}.pdf`);
}

export async function exportDisbursementReceiptPdf(
  profile: UserProfile | null,
  tx: TransactionRecord,
  execution?: SplitExecution,
  items?: SplitExecutionItem[],
): Promise<void> {
  const pdf = await buildDisbursementReceiptPdfDocument(profile, tx, execution, items);
  pdf.save(`paysplit-receipt-${tx.reference}.pdf`);
}
