import { useEffect, useState } from 'react';
import { Check, Copy, Download, RotateCcw, X } from 'lucide-react';
import { formatKoboToNaira } from '../domain/currency.ts';
import type {
  SplitExecution,
  SplitExecutionItem,
  TransactionRecord,
  UserProfile,
} from '../domain/types.ts';
import { exportDisbursementReceiptPdf } from '../services/exportService.ts';
import { reconcileOrReverseTransaction } from '../services/paysplitService.ts';

interface TransactionDetailsModalProps {
  uid: string;
  profile: UserProfile | null;
  tx: TransactionRecord;
  executions?: SplitExecution[];
  executionItems?: SplitExecutionItem[];
  onClose: () => void;
  onRefresh?: () => Promise<void>;
}

function formatDateTimeLabel(ts: unknown): string {
  let d = new Date();
  if (ts && typeof (ts as { toDate?: () => Date }).toDate === 'function') {
    d = (ts as { toDate: () => Date }).toDate();
  } else if (typeof ts === 'number' || typeof ts === 'string') {
    const parsed = new Date(ts);
    if (!Number.isNaN(parsed.getTime())) d = parsed;
  } else if (ts instanceof Date) {
    d = ts;
  }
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

function getCategoryLabel(tx: TransactionRecord): string {
  switch (tx.category) {
    case 'wallet_allocation':
      return 'Wallet Allocation';
    case 'beneficiary_transfer':
      return 'Beneficiary Transfer';
    case 'salary_received':
      return 'Salary Deposit';
    case 'wallet_to_salary':
      return 'Wallet Return';
    case 'reversal':
      return 'Reversal Credit';
    default:
      return tx.category;
  }
}

function getDestinationTypeLabel(type: TransactionRecord['destinationType']): string {
  switch (type) {
    case 'wallet':
      return 'Savings Wallet';
    case 'beneficiary':
      return 'External Beneficiary';
    case 'salary_account':
      return 'Salary Collection Account';
    case 'external':
      return 'External Bank Clearing';
    default:
      return type;
  }
}

export function TransactionDetailsModal({
  uid,
  profile,
  tx,
  executions = [],
  executionItems = [],
  onClose,
  onRefresh,
}: TransactionDetailsModalProps) {
  const [busyAction, setBusyAction] = useState<'confirm_pending' | 'fail_pending' | 'reverse' | null>(null);
  const [confirmReverse, setConfirmReverse] = useState(false);
  const [actionError, setActionError] = useState('');
  const [copiedRef, setCopiedRef] = useState(false);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const matchedExecution = tx.executionId
    ? executions.find((e) => e.id === tx.executionId)
    : undefined;
  const matchedItems = tx.executionId
    ? executionItems.filter((i) => i.executionId === tx.executionId)
    : undefined;

  const canReconcilePending = tx.status === 'Pending';
  const canReverse =
    tx.status === 'Successful' &&
    (tx.category === 'beneficiary_transfer' || tx.category === 'wallet_allocation');

  const statusBadgeClass =
    tx.status === 'Successful'
      ? 'bg-emerald-50 text-[#16A34A] border-emerald-200/70'
      : tx.status === 'Pending'
        ? 'bg-amber-50 text-[#D97706] border-amber-200/70'
        : tx.status === 'Failed'
          ? 'bg-red-50 text-[#DC2626] border-red-200/70'
          : 'bg-slate-100 text-slate-600 border-slate-200';

  const handleAction = async (action: 'confirm_pending' | 'fail_pending' | 'reverse') => {
    setActionError('');
    setBusyAction(action);
    try {
      await reconcileOrReverseTransaction(uid, tx, action);
      if (onRefresh) {
        await onRefresh();
      }
      onClose();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to process transaction update.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyRef = async () => {
    try {
      await navigator.clipboard.writeText(tx.reference);
      setCopiedRef(true);
      setTimeout(() => setCopiedRef(false), 1800);
    } catch {
      // Ignore clipboard permission denials
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tx-details-title"
    >
      <div
        className="fixed top-4 right-4 sm:top-6 sm:right-8 z-50 w-[calc(100vw-2rem)] max-w-[390px] max-h-[calc(100vh-2rem)] overflow-y-auto rounded-2xl bg-white border border-slate-200/90 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 pt-5 pb-4 border-b border-slate-100 flex items-center justify-between">
          <h3 id="tx-details-title" className="text-sm font-semibold text-slate-900">
            Transaction Details
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close transaction details"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Centered Amount & Status */}
        <div className="px-6 pt-6 pb-5 text-center border-b border-slate-100">
          <div className="text-xs font-medium text-slate-500">
            {tx.direction === 'credit' ? 'Total Credited Amount' : 'Total Disbursed Amount'}
          </div>
          <div className="mt-2 text-3xl font-bold tracking-tight text-slate-900 font-mono-tabular">
            {formatKoboToNaira(tx.amountKobo, { showDecimals: tx.amountKobo % 100 !== 0 })}
          </div>
          <div className="mt-3 inline-flex items-center">
            <span
              className={`px-3 py-1 rounded-md border text-[11px] font-semibold ${statusBadgeClass}`}
            >
              {tx.status === 'Successful' ? 'Success' : tx.status}
            </span>
          </div>
        </div>

        {/* Key-Value Breakdown */}
        <div className="px-6 py-5 space-y-3.5 text-xs">
          <div className="flex items-start justify-between gap-4">
            <span className="text-slate-500 shrink-0">Recipient / Destination</span>
            <span className="font-semibold text-slate-900 text-right">{tx.destinationName}</span>
          </div>

          <div className="flex items-start justify-between gap-4">
            <span className="text-slate-500 shrink-0">Destination Type</span>
            <span className="font-medium text-slate-700 text-right">
              {getDestinationTypeLabel(tx.destinationType)}
            </span>
          </div>

          <div className="flex items-start justify-between gap-4">
            <span className="text-slate-500 shrink-0">Category</span>
            <span className="font-medium text-slate-700 text-right">{getCategoryLabel(tx)}</span>
          </div>

          <div className="flex items-start justify-between gap-4">
            <span className="text-slate-500 shrink-0">Timestamp</span>
            <span className="font-medium text-slate-700 text-right">
              {formatDateTimeLabel(tx.createdAt)}
            </span>
          </div>

          <div className="flex items-start justify-between gap-4">
            <span className="text-slate-500 shrink-0">Settlement Reference</span>
            <button
              type="button"
              onClick={handleCopyRef}
              className="inline-flex items-center gap-1.5 font-mono-tabular font-semibold text-slate-900 hover:text-[#33A7F5] text-right cursor-pointer"
              title="Copy reference"
            >
              <span>Ref: {tx.reference}</span>
              {copiedRef ? (
                <Check className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              )}
            </button>
          </div>

          {tx.providerReference && (
            <div className="flex items-start justify-between gap-4">
              <span className="text-slate-500 shrink-0">Provider Reference</span>
              <span className="font-mono-tabular text-slate-700 text-right break-all">
                {tx.providerReference}
              </span>
            </div>
          )}

          {tx.narration && (
            <div className="flex items-start justify-between gap-4 pt-1 border-t border-slate-100">
              <span className="text-slate-500 shrink-0">Narration</span>
              <span className="text-slate-700 text-right leading-relaxed">{tx.narration}</span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 pb-6 pt-1 space-y-3">
          {actionError && (
            <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {actionError}
            </div>
          )}

          <button
            type="button"
            onClick={() =>
              exportDisbursementReceiptPdf(profile, tx, matchedExecution, matchedItems)
            }
            className="w-full py-2.5 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-slate-600" />
            <span>Export</span>
          </button>

          {canReconcilePending && (
            <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleAction('confirm_pending')}
                className="py-2 px-3 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {busyAction === 'confirm_pending' ? 'Saving...' : 'Confirm Successful'}
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleAction('fail_pending')}
                className="py-2 px-3 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-[#DC2626] text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {busyAction === 'fail_pending' ? 'Saving...' : 'Mark Failed & Return'}
              </button>
            </div>
          )}

          {canReverse && (
            <div className="pt-2 border-t border-slate-100">
              {!confirmReverse ? (
                <button
                  type="button"
                  onClick={() => setConfirmReverse(true)}
                  className="w-full py-2 px-3 rounded-lg border border-amber-200 bg-amber-50/70 hover:bg-amber-50 text-amber-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Record Offsetting Reversal</span>
                </button>
              ) : (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2.5">
                  <p className="text-[11px] text-amber-900 leading-relaxed">
                    This posts a balanced reversal ledger entry and restores funds to your Salary Collection Account without deleting history.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => setConfirmReverse(false)}
                      className="py-1.5 px-3 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleAction('reverse')}
                      className="py-1.5 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      {busyAction === 'reverse' ? 'Reversing...' : 'Confirm Reversal'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
