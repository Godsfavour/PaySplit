import { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Search,
  Wallet as WalletIcon,
  Building2,
  ArrowDownLeft,
  RotateCcw,
} from 'lucide-react';
import { formatKoboToNaira } from '../domain/currency.ts';
import type {
  LedgerEntry,
  SplitExecution,
  SplitExecutionItem,
  TransactionRecord,
  UserProfile,
} from '../domain/types.ts';
import { exportStatementPdf, exportTransactionsCsv } from '../services/exportService.ts';
import { TransactionDetailsModal } from './TransactionDetailsModal.tsx';

interface HistoryAndReceiptsViewProps {
  uid: string;
  profile: UserProfile | null;
  executions: SplitExecution[];
  executionItems: SplitExecutionItem[];
  transactions: TransactionRecord[];
  ledgerEntries: LedgerEntry[];
  onNavigateDashboard: () => void;
  onRefresh: () => Promise<void>;
}

const PAGE_SIZE = 10;

function toDateObj(ts: unknown): Date | null {
  if (!ts) return null;
  if (typeof (ts as { toDate?: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate();
  }
  if (typeof ts === 'number' || typeof ts === 'string') {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (ts instanceof Date) return ts;
  return null;
}

function formatDateTimeLabel(ts: unknown): string {
  const d = toDateObj(ts);
  if (!d) return '—';
  const datePart = d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const timePart = d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  return `${datePart} | ${timePart}`;
}

function getCategoryPillLabel(tx: TransactionRecord): string {
  switch (tx.category) {
    case 'wallet_allocation':
      return 'Savings Wallet';
    case 'beneficiary_transfer':
      return 'Beneficiary';
    case 'salary_received':
      return 'Salary Deposit';
    case 'wallet_to_salary':
      return 'Wallet Return';
    case 'reversal':
      return 'Reversal';
    default:
      return tx.category;
  }
}

export function HistoryAndReceiptsView({
  uid,
  profile,
  executions,
  executionItems,
  transactions,
  ledgerEntries,
  onNavigateDashboard,
  onRefresh,
}: HistoryAndReceiptsViewProps) {
  const [subTab, setSubTab] = useState<'transactions' | 'executions' | 'ledger'>('transactions');
  const [searchQuery, setSearchQuery] = useState('');
  const [destFilter, setDestFilter] = useState<'all' | 'wallet' | 'beneficiary'>('all');
  const [page, setPage] = useState(1);
  const [selectedTx, setSelectedTx] = useState<TransactionRecord | null>(null);

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return transactions.filter((t) => {
      if (
        destFilter === 'wallet' &&
        t.destinationType !== 'wallet' &&
        t.category !== 'wallet_allocation' &&
        t.category !== 'wallet_to_salary'
      ) {
        return false;
      }
      if (
        destFilter === 'beneficiary' &&
        t.destinationType !== 'beneficiary' &&
        t.category !== 'beneficiary_transfer'
      ) {
        return false;
      }
      if (!q) return true;
      return (
        t.reference.toLowerCase().includes(q) ||
        t.destinationName.toLowerCase().includes(q) ||
        t.narration.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q)
      );
    });
  }, [transactions, searchQuery, destFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredTransactions.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedTransactions = filteredTransactions.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE,
  );

  const startEntry = filteredTransactions.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const endEntry = Math.min(filteredTransactions.length, safePage * PAGE_SIZE);

  const pageNumbers: number[] = [];
  for (let i = 1; i <= totalPages; i += 1) {
    if (i === 1 || i === totalPages || Math.abs(i - safePage) <= 1) {
      pageNumbers.push(i);
    }
  }

  return (
    <div className="space-y-5">
      {/* Page Title, Breadcrumb & Export Actions (Page 7) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight font-display">
            Transactions
          </h1>
          <nav aria-label="Breadcrumb" className="mt-1 flex items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={onNavigateDashboard}
              className="text-[#33A7F5] font-medium hover:underline cursor-pointer"
            >
              Dashboard
            </button>
            <span className="text-slate-400">/</span>
            <span className="text-slate-500 font-medium">Transactions</span>
          </nav>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={transactions.length === 0}
            onClick={() => exportStatementPdf(profile, transactions)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-45 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            <span>PDF Statement</span>
          </button>
          <button
            type="button"
            disabled={transactions.length === 0}
            onClick={() => exportTransactionsCsv(transactions)}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white disabled:opacity-45 whitespace-nowrap cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Export Statement CSV</span>
          </button>
        </div>
      </div>

      {/* Main Outer White Card */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6 space-y-5">
        {/* Compact Sub-tab Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex p-1 bg-slate-100 rounded-lg text-xs font-medium">
            {(
              [
                { id: 'transactions', label: 'Transactions' },
                { id: 'executions', label: `Split Executions (${executions.length})` },
                { id: 'ledger', label: `Double-Entry Ledger (${ledgerEntries.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`px-3.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                  subTab === t.id
                    ? 'bg-white text-slate-900 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {subTab === 'transactions' && (
          <div className="rounded-xl border border-slate-200/80 bg-white overflow-hidden">
            {/* Table Toolbar */}
            <div className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100">
              <h2 className="text-sm font-semibold text-slate-900">
                Transaction &amp; Splits History
              </h2>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Search"
                    className="pl-8 pr-3 py-1.5 w-44 sm:w-52 text-xs rounded-lg border border-slate-200 focus:outline-none focus:border-[#33A7F5]"
                  />
                </div>

                <div className="inline-flex p-0.5 rounded-lg bg-slate-100 text-xs font-medium">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'wallet', label: 'Wallet' },
                      { id: 'beneficiary', label: 'Beneficiary' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setDestFilter(opt.id);
                        setPage(1);
                      }}
                      className={`px-3 py-1 rounded-md cursor-pointer ${
                        destFilter === opt.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-medium text-slate-500">
                    <th className="py-3 pl-5 pr-2 w-8">
                      <span className="block w-3.5 h-3.5 rounded-[3px] border border-slate-300 bg-white" />
                    </th>
                    <th className="py-3 pr-4">Reference</th>
                    <th className="py-3 pr-4">Destination</th>
                    <th className="py-3 pr-4">Category</th>
                    <th className="py-3 pr-4">Date</th>
                    <th className="py-3 pr-4">Status</th>
                    <th className="py-3 pr-4 text-right">Amount</th>
                    <th className="py-3 pr-5 w-8" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedTransactions.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-14 text-center text-slate-500">
                        No transactions recorded yet. Salary deposits, wallet splits, and payouts will appear here.
                      </td>
                    </tr>
                  ) : (
                    pagedTransactions.map((tx) => {
                      const statusCls =
                        tx.status === 'Successful'
                          ? 'bg-emerald-50 text-[#16A34A]'
                          : tx.status === 'Pending'
                            ? 'bg-amber-50 text-[#D97706]'
                            : tx.status === 'Failed'
                              ? 'bg-red-50 text-[#DC2626]'
                              : 'bg-slate-100 text-slate-600';

                      const amountCls =
                        tx.direction === 'credit'
                          ? 'text-[#16A34A]'
                          : tx.category === 'beneficiary_transfer'
                            ? 'text-[#EF4444]'
                            : 'text-[#33A7F5]';

                      const DestIcon =
                        tx.destinationType === 'wallet'
                          ? WalletIcon
                          : tx.destinationType === 'beneficiary'
                            ? Building2
                            : tx.category === 'reversal'
                              ? RotateCcw
                              : ArrowDownLeft;

                      return (
                        <tr
                          key={tx.id}
                          onClick={() => setSelectedTx(tx)}
                          className="hover:bg-slate-50/70 cursor-pointer"
                        >
                          <td className="py-3.5 pl-5 pr-2">
                            <span className="block w-3.5 h-3.5 rounded-[3px] border border-slate-200 bg-white" />
                          </td>
                          <td className="py-3.5 pr-4 font-mono-tabular font-medium text-slate-700 whitespace-nowrap">
                            {tx.reference}
                          </td>
                          <td className="py-3.5 pr-4 font-medium text-slate-900">
                            <div className="flex items-center gap-2.5">
                              <span className="w-6 h-6 rounded-full bg-[#F0F9FF] text-[#33A7F5] flex items-center justify-center shrink-0">
                                <DestIcon className="w-3.5 h-3.5" />
                              </span>
                              <span className="truncate">{tx.destinationName}</span>
                            </div>
                          </td>
                          <td className="py-3.5 pr-4">
                            <span className="inline-block px-2.5 py-0.5 rounded-md border border-slate-200 text-[11px] font-medium text-slate-600 bg-white">
                              {getCategoryPillLabel(tx)}
                            </span>
                          </td>
                          <td className="py-3.5 pr-4 text-slate-600 whitespace-nowrap">
                            {formatDateTimeLabel(tx.createdAt)}
                          </td>
                          <td className="py-3.5 pr-4">
                            <span className={`inline-block px-2.5 py-0.5 rounded text-[11px] font-medium ${statusCls}`}>
                              {tx.status === 'Successful' ? 'Success' : tx.status}
                            </span>
                          </td>
                          <td className={`py-3.5 pr-4 text-right font-mono-tabular font-semibold whitespace-nowrap ${amountCls}`}>
                            {tx.direction === 'credit' ? '+' : '-'}
                            {formatKoboToNaira(tx.amountKobo, {
                              showDecimals: tx.amountKobo % 100 !== 0,
                            })}
                          </td>
                          <td className="py-3.5 pr-5 text-right text-slate-400">
                            <ChevronRight className="w-4 h-4 inline" />
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="px-5 py-3.5 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-500">
              <span>
                {filteredTransactions.length === 0
                  ? 'Showing 0 of 0 activity entries'
                  : `Showing ${startEntry}–${endEntry} of ${filteredTransactions.length} activity entries`}
              </span>

              {totalPages > 1 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage(safePage - 1)}
                    aria-label="Previous page"
                    className="w-7 h-7 rounded-full flex items-center justify-center border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  {pageNumbers.map((num, idx) => {
                    const prev = pageNumbers[idx - 1];
                    const showEllipsis = prev !== undefined && num - prev > 1;
                    return (
                      <span key={num} className="inline-flex items-center gap-1">
                        {showEllipsis && <span className="px-1 text-slate-400">...</span>}
                        <button
                          type="button"
                          onClick={() => setPage(num)}
                          className={`w-7 h-7 rounded-full text-xs font-medium cursor-pointer ${
                            num === safePage
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {num}
                        </button>
                      </span>
                    );
                  })}
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage(safePage + 1)}
                    aria-label="Next page"
                    className="w-7 h-7 rounded-full flex items-center justify-center border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {subTab === 'executions' && (
          <div className="space-y-4">
            {executions.length === 0 ? (
              <div className="rounded-xl border border-slate-200/80 py-14 text-center text-xs text-slate-500">
                No split execution batches recorded yet.
              </div>
            ) : (
              executions.map((exec) => {
                const items = executionItems
                  .filter((i) => i.executionId === exec.id)
                  .sort((a, b) => a.priority - b.priority);
                return (
                  <div
                    key={exec.id}
                    className="rounded-xl border border-slate-200/80 bg-white overflow-hidden"
                  >
                    <div className="px-5 py-4 bg-slate-50/70 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="text-xs font-semibold text-slate-900 capitalize">
                          {exec.executionType} Split Execution ·{' '}
                          <span className="text-[#33A7F5]">{exec.status}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          Batch ID: <span className="font-mono-tabular">{exec.id}</span> ·{' '}
                          {formatDateTimeLabel(exec.createdAt)}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-4 text-xs font-mono-tabular">
                        <span>
                          Pool: <strong>{formatKoboToNaira(exec.originalSalaryKobo)}</strong>
                        </span>
                        <span className="text-[#16A34A]">
                          Allocated: <strong>{formatKoboToNaira(exec.allocatedAmountKobo)}</strong>
                        </span>
                        <span className="text-slate-600">
                          Remaining: <strong>{formatKoboToNaira(exec.remainingSalaryKobo)}</strong>
                        </span>
                      </div>
                    </div>

                    <div className="divide-y divide-slate-100 text-xs">
                      {items.map((item) => (
                        <div
                          key={item.id}
                          className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div>
                            <div className="font-medium text-slate-900">
                              <span className="font-mono-tabular text-slate-400 mr-2">
                                P{item.priority}
                              </span>
                              {item.ruleName} → {item.destinationName}
                            </div>
                            {item.skipReason && (
                              <div className="text-[11px] text-amber-700 mt-0.5">
                                {item.skipReason}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-4 font-mono-tabular">
                            <span className="text-slate-500">
                              Req: {formatKoboToNaira(item.requestedKobo)}
                            </span>
                            <span className="font-semibold text-slate-900">
                              Actual: {formatKoboToNaira(item.actualKobo)}
                            </span>
                            <span
                              className={`font-sans text-[11px] font-medium px-2 py-0.5 rounded ${
                                item.status === 'Successful'
                                  ? 'bg-emerald-50 text-[#16A34A]'
                                  : item.status === 'Pending'
                                    ? 'bg-amber-50 text-[#D97706]'
                                    : item.status === 'Failed'
                                      ? 'bg-red-50 text-[#DC2626]'
                                      : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {item.status}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {subTab === 'ledger' && (
          <div className="rounded-xl border border-slate-200/80 bg-white overflow-hidden">
            {ledgerEntries.length === 0 ? (
              <div className="py-14 text-center text-xs text-slate-500">
                No double-entry accounting journals posted yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-medium text-slate-500">
                      <th className="py-3 px-4">Journal Ref</th>
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Debit Account</th>
                      <th className="py-3 px-4">Credit Account</th>
                      <th className="py-3 px-4">Description</th>
                      <th className="py-3 px-4 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ledgerEntries.map((entry) => (
                      <tr key={entry.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono-tabular font-medium text-slate-800 whitespace-nowrap">
                          {entry.journalReference}
                        </td>
                        <td className="py-3 px-4 text-slate-500 whitespace-nowrap">
                          {formatDateTimeLabel(entry.createdAt)}
                        </td>
                        <td className="py-3 px-4 font-mono-tabular text-[#16A34A]">
                          {entry.debitAccountId}
                        </td>
                        <td className="py-3 px-4 font-mono-tabular text-[#33A7F5]">
                          {entry.creditAccountId}
                        </td>
                        <td className="py-3 px-4 text-slate-600">{entry.description}</td>
                        <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-slate-900 whitespace-nowrap">
                          {formatKoboToNaira(entry.amountKobo, {
                            showDecimals: entry.amountKobo % 100 !== 0,
                          })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {selectedTx && (
        <TransactionDetailsModal
          uid={uid}
          profile={profile}
          tx={selectedTx}
          executions={executions}
          executionItems={executionItems}
          onClose={() => setSelectedTx(null)}
          onRefresh={onRefresh}
        />
      )}
    </div>
  );
}
