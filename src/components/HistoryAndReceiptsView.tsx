import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, FileText, RotateCcw, Search } from 'lucide-react';
import { formatBpsToPercent, formatKoboToNaira } from '../domain/currency.ts';
import { verifyDoubleEntryLedger } from '../domain/ledger.ts';
import type {
  LedgerEntry,
  SplitExecution,
  SplitExecutionItem,
  TransactionRecord,
  UserProfile,
} from '../domain/types.ts';
import {
  exportDisbursementReceiptPdf,
  exportStatementPdf,
  exportTransactionsCsv,
} from '../services/exportService.ts';
import { reconcileOrReverseTransaction } from '../services/paysplitService.ts';

interface HistoryAndReceiptsViewProps {
  profile: UserProfile;
  executions: SplitExecution[];
  executionItems: SplitExecutionItem[];
  transactions: TransactionRecord[];
  ledgerEntries: LedgerEntry[];
  onRefresh: () => Promise<void>;
}

export function HistoryAndReceiptsView({
  profile,
  executions,
  executionItems,
  transactions,
  ledgerEntries,
  onRefresh,
}: HistoryAndReceiptsViewProps) {
  const [subTab, setSubTab] = useState<'executions' | 'transactions' | 'ledger'>('executions');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedExecId, setExpandedExecId] = useState<string | null>(executions[0]?.id ?? null);
  const [selectedTx, setSelectedTx] = useState<TransactionRecord | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const filteredExecutions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return executions;
    return executions.filter(
      (ex) =>
        ex.id.toLowerCase().includes(q) ||
        ex.executionType.toLowerCase().includes(q) ||
        ex.status.toLowerCase().includes(q),
    );
  }, [executions, searchQuery]);

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return transactions;
    return transactions.filter(
      (tx) =>
        tx.reference.toLowerCase().includes(q) ||
        tx.destinationName.toLowerCase().includes(q) ||
        tx.category.toLowerCase().includes(q) ||
        tx.status.toLowerCase().includes(q),
    );
  }, [transactions, searchQuery]);

  const ledgerProof = useMemo(() => verifyDoubleEntryLedger(ledgerEntries), [ledgerEntries]);

  async function handleAction(tx: TransactionRecord, action: 'confirm_pending' | 'fail_pending' | 'reverse') {
    setError('');
    setBusyId(tx.id);
    try {
      await reconcileOrReverseTransaction(profile.uid, tx, action);
      await onRefresh();
      setSelectedTx(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transaction action failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">History, Receipts & Ledger</h2>
          <p className="text-sm text-slate-600">
            Searchable split executions, transaction history, CSV/PDF statements, and double-entry ledger audit.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => exportTransactionsCsv(filteredTransactions)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => exportStatementPdf(profile, filteredTransactions)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            Download PDF Statement
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="inline-flex p-1 bg-slate-100 rounded-lg text-xs font-medium self-start">
          <button
            type="button"
            onClick={() => setSubTab('executions')}
            className={`px-3.5 py-1.5 rounded-md cursor-pointer ${
              subTab === 'executions' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Split Executions ({executions.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('transactions')}
            className={`px-3.5 py-1.5 rounded-md cursor-pointer ${
              subTab === 'transactions' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Transactions ({transactions.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('ledger')}
            className={`px-3.5 py-1.5 rounded-md cursor-pointer ${
              subTab === 'ledger' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Double-Entry Ledger ({ledgerEntries.length})
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search reference, status, destination..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
          />
        </div>
      </div>

      {subTab === 'executions' && (
        <div className="space-y-3">
          {filteredExecutions.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              No split executions recorded yet.
            </div>
          ) : (
            filteredExecutions.map((exec) => {
              const isOpen = expandedExecId === exec.id;
              const items = executionItems
                .filter((i) => i.executionId === exec.id)
                .sort((a, b) => a.priority - b.priority);

              return (
                <div key={exec.id} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setExpandedExecId(isOpen ? null : exec.id)}
                    className="w-full px-5 py-4 flex flex-wrap items-center justify-between gap-4 text-left hover:bg-slate-50/70 cursor-pointer"
                  >
                    <div className="flex items-center gap-3">
                      {isOpen ? (
                        <ChevronDown className="w-4 h-4 text-slate-500" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-500" />
                      )}
                      <div>
                        <div className="text-sm font-semibold text-slate-900">
                          {exec.executionType === 'automatic' ? 'Automatic Payday Split' : 'Manual Run Now'} ·{' '}
                          <span className="font-mono-tabular text-xs text-slate-500">{exec.id}</span>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          Salary: {formatKoboToNaira(exec.originalSalaryKobo)} · Wallets:{' '}
                          {formatKoboToNaira(exec.walletAllocatedKobo)} · Beneficiaries:{' '}
                          {formatKoboToNaira(exec.beneficiaryAllocatedKobo)} · Remaining:{' '}
                          {formatKoboToNaira(exec.remainingSalaryKobo)}
                        </div>
                      </div>
                    </div>
                    <div className="text-xs font-semibold text-slate-800">{exec.status}</div>
                  </button>

                  {isOpen && (
                    <div className="border-t border-slate-200 bg-slate-50/50 overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                            <th className="py-2.5 px-4">Priority</th>
                            <th className="py-2.5 px-4">Rule & Destination</th>
                            <th className="py-2.5 px-4">Method</th>
                            <th className="py-2.5 px-4 text-right">Requested</th>
                            <th className="py-2.5 px-4 text-right">Actual</th>
                            <th className="py-2.5 px-4 text-right">Available Before</th>
                            <th className="py-2.5 px-4">Outcome</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 bg-white">
                          {items.map((item) => (
                            <tr key={item.id}>
                              <td className="py-2.5 px-4 font-mono-tabular font-semibold">P{item.priority}</td>
                              <td className="py-2.5 px-4">
                                <div className="font-medium text-slate-900">{item.ruleName}</div>
                                <div className="text-slate-500">{item.destinationName}</div>
                              </td>
                              <td className="py-2.5 px-4 font-mono-tabular">
                                {item.allocationMethod === 'percentage'
                                  ? formatBpsToPercent(item.allocationValue)
                                  : formatKoboToNaira(item.allocationValue, { showDecimals: false })}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono-tabular">
                                {formatKoboToNaira(item.requestedKobo)}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono-tabular font-semibold">
                                {formatKoboToNaira(item.actualKobo)}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono-tabular text-slate-500">
                                {formatKoboToNaira(item.availableBeforeKobo)}
                              </td>
                              <td className="py-2.5 px-4">
                                <span
                                  className={
                                    item.status === 'Successful'
                                      ? 'text-[#16A34A] font-medium'
                                      : item.status === 'Failed'
                                        ? 'text-[#DC2626] font-medium'
                                        : 'text-[#D97706] font-medium'
                                  }
                                >
                                  {item.status}
                                  {item.skipReason ? ` · ${item.skipReason}` : ''}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {subTab === 'transactions' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Reference</th>
                    <th className="py-3 px-4">Category & Destination</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredTransactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono-tabular text-xs text-slate-700">{tx.reference}</td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{tx.destinationName}</div>
                        <div className="text-xs text-slate-500">
                          {tx.category} · {tx.narration}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular font-semibold">
                        {tx.direction === 'credit' ? '+' : '-'}
                        {formatKoboToNaira(tx.amountKobo)}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium">
                        <span
                          className={
                            tx.status === 'Successful'
                              ? 'text-[#16A34A]'
                              : tx.status === 'Failed' || tx.status === 'Reversed'
                                ? 'text-[#DC2626]'
                                : 'text-[#D97706]'
                          }
                        >
                          {tx.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSelectedTx(tx)}
                          className="text-xs font-medium text-slate-700 hover:underline cursor-pointer"
                        >
                          Details
                        </button>
                        {tx.status === 'Successful' && (
                          <button
                            type="button"
                            onClick={() => {
                              const exec = executions.find((e) => e.id === tx.executionId);
                              const items = executionItems.filter((i) => i.executionId === tx.executionId);
                              exportDisbursementReceiptPdf(profile, tx, exec, items);
                            }}
                            className="text-xs font-medium text-[#38A5F4] hover:underline cursor-pointer"
                          >
                            PDF Receipt
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredTransactions.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-sm text-slate-500">
                        No transactions found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {selectedTx && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <h3 className="text-base font-semibold text-slate-900">
                  Transaction Detail · {selectedTx.reference}
                </h3>
                <button
                  type="button"
                  onClick={() => setSelectedTx(null)}
                  className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  Close
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                <div>
                  <div className="text-slate-500">Amount</div>
                  <div className="font-mono-tabular font-semibold text-sm text-slate-900">
                    {formatKoboToNaira(selectedTx.amountKobo)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Status</div>
                  <div className="font-semibold text-sm text-slate-900">{selectedTx.status}</div>
                </div>
                <div>
                  <div className="text-slate-500">Provider Ref</div>
                  <div className="font-mono-tabular text-slate-800">{selectedTx.providerReference || '—'}</div>
                </div>
                <div>
                  <div className="text-slate-500">Idempotency Key</div>
                  <div className="font-mono-tabular text-slate-800 truncate">{selectedTx.idempotencyKey}</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                {selectedTx.status === 'Pending' && (
                  <>
                    <button
                      type="button"
                      disabled={busyId === selectedTx.id}
                      onClick={() => void handleAction(selectedTx, 'confirm_pending')}
                      className="px-3.5 py-2 text-xs font-semibold bg-[#38A5F4] text-white rounded-lg hover:bg-[#2295E8] cursor-pointer"
                    >
                      Reconcile as Successful
                    </button>
                    <button
                      type="button"
                      disabled={busyId === selectedTx.id}
                      onClick={() => void handleAction(selectedTx, 'fail_pending')}
                      className="px-3.5 py-2 text-xs font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700 cursor-pointer"
                    >
                      Mark Failed & Return Funds
                    </button>
                  </>
                )}
                {selectedTx.status === 'Successful' &&
                  (selectedTx.category === 'beneficiary_transfer' ||
                    selectedTx.category === 'wallet_allocation') && (
                    <button
                      type="button"
                      disabled={busyId === selectedTx.id}
                      onClick={() => void handleAction(selectedTx, 'reverse')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Record Offsetting Reversal
                    </button>
                  )}
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'ledger' && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-4 text-sm">
            <div>
              <div className="text-xs text-slate-500">Double-Entry Accounting Invariant</div>
              <div className="mt-0.5 font-semibold text-slate-900">
                {ledgerProof.balanced ? 'Balanced (Total Debits == Total Credits)' : 'Out of Balance'}
              </div>
            </div>
            <div className="flex items-center gap-6 text-xs font-mono-tabular">
              <div>Debits: {formatKoboToNaira(ledgerProof.totalDebitsKobo)}</div>
              <div>Credits: {formatKoboToNaira(ledgerProof.totalCreditsKobo)}</div>
              <div>Net Sum: {formatKoboToNaira(ledgerProof.netAccountSumKobo)}</div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                    <th className="py-3 px-4">Journal Ref</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Debit Account</th>
                    <th className="py-3 px-4">Credit Account</th>
                    <th className="py-3 px-4 text-right">Amount (NGN)</th>
                    <th className="py-3 px-4">Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {ledgerEntries.map((le) => (
                    <tr key={le.id}>
                      <td className="py-2.5 px-4 font-mono-tabular">{le.journalReference}</td>
                      <td className="py-2.5 px-4">{le.entryType}</td>
                      <td className="py-2.5 px-4 font-mono-tabular text-slate-600">{le.debitAccountId}</td>
                      <td className="py-2.5 px-4 font-mono-tabular text-slate-600">{le.creditAccountId}</td>
                      <td className="py-2.5 px-4 text-right font-mono-tabular font-semibold">
                        {formatKoboToNaira(le.amountKobo)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600">{le.description}</td>
                    </tr>
                  ))}
                  {ledgerEntries.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-sm text-slate-500">
                        No ledger postings recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
