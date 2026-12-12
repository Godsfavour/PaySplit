import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eye,
  Home,
  Pencil,
  Plane,
  Plus,
  Search,
  Trash2,
  Wallet as WalletIcon,
  X,
} from 'lucide-react';
import { formatKoboToNaira, parseNairaInputToKobo } from '../domain/currency.ts';
import {
  BENEFICIARY_CATEGORIES,
  NIGERIAN_BANKS,
  WALLET_CATEGORIES,
  type Beneficiary,
  type SplitExecution,
  type SplitExecutionItem,
  type SplitRule,
  type TransactionRecord,
  type UserProfile,
  type Wallet,
  type WalletAccentColor,
} from '../domain/types.ts';
import { exportDisbursementReceiptPdf } from '../services/exportService.ts';
import {
  createBeneficiary,
  createWallet,
  deleteBeneficiary,
  deleteWallet,
  resolveNigerianBankAccount,
  transferWalletToSalaryAccount,
  updateBeneficiary,
  updateWallet,
} from '../services/paysplitService.ts';
import { TransactionDetailsModal } from './TransactionDetailsModal.tsx';

export interface DestinationsViewProps {
  uid: string;
  profile: UserProfile | null;
  initialSection?: 'wallets' | 'beneficiaries';
  initialSelectedWalletId?: string | null;
  autoOpenCreateWallet?: boolean;
  onClearInitialTriggers?: () => void;
  onSectionChange?: (section: 'wallets' | 'beneficiaries') => void;
  onNavigateDashboard: () => void;
  wallets: Wallet[];
  beneficiaries: Beneficiary[];
  splitRules: SplitRule[];
  transactions: TransactionRecord[];
  executions: SplitExecution[];
  executionItems: SplitExecutionItem[];
  onRefresh: () => Promise<void>;
  onNavigateToCreateRule: (type: 'wallet' | 'beneficiary', id: string) => void;
}

const PAGE_SIZE = 10;

const WALLET_ACCENT_OPTIONS: {
  id: WalletAccentColor;
  label: string;
  swatchClass: string;
}[] = [
  { id: 'green', label: 'Green', swatchClass: 'bg-[#16A34A]' },
  { id: 'orange', label: 'Orange', swatchClass: 'bg-[#F97316]' },
  { id: 'purple', label: 'Purple', swatchClass: 'bg-[#7C3AED]' },
  { id: 'blue', label: 'Blue', swatchClass: 'bg-[#33A7F5]' },
];

function resolveWalletAccent(wallet: Wallet): WalletAccentColor {
  if (wallet.accentColor && ['green', 'orange', 'purple', 'blue'].includes(wallet.accentColor)) {
    return wallet.accentColor;
  }
  const lower = wallet.category.toLowerCase();
  if (lower.includes('vacation') || lower.includes('travel')) return 'green';
  if (lower.includes('emergency') || lower.includes('health')) return 'orange';
  if (lower.includes('invest') || lower.includes('wealth') || lower.includes('business')) return 'purple';
  return 'blue';
}

function getWalletTheme(wallet: Wallet) {
  const accent = resolveWalletAccent(wallet);
  const lowerCat = wallet.category.toLowerCase();

  const Icon =
    accent === 'green'
      ? Plane
      : accent === 'orange'
        ? Activity
        : accent === 'purple'
          ? Briefcase
          : lowerCat.includes('rent') || lowerCat.includes('housing')
            ? Home
            : WalletIcon;

  switch (accent) {
    case 'green':
      return {
        accent,
        cardClass: 'bg-[#F2FBF5] border-[#DCFCE7]',
        iconBg: 'bg-[#16A34A]',
        Icon,
      };
    case 'orange':
      return {
        accent,
        cardClass: 'bg-[#FFF6F2] border-[#FFEDD5]',
        iconBg: 'bg-[#F97316]',
        Icon,
      };
    case 'purple':
      return {
        accent,
        cardClass: 'bg-[#F8F3FF] border-[#F3E8FF]',
        iconBg: 'bg-[#7C3AED]',
        Icon,
      };
    case 'blue':
    default:
      return {
        accent,
        cardClass: 'bg-[#F0F9FF] border-[#E0F2FE]',
        iconBg: 'bg-[#33A7F5]',
        Icon,
      };
  }
}

function toDateObj(ts: unknown): Date | null {
  if (!ts) return null;
  if (typeof (ts as { toDate?: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate();
  }
  if (typeof ts === 'number' || typeof ts === 'string') {
    const parsed = new Date(ts);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (ts instanceof Date) return ts;
  return null;
}

function formatShortDate(ts: unknown): string {
  const d = toDateObj(ts);
  if (!d) return '—';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatDateWithTime(ts: unknown): string {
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

function formatRuleValueLabel(rule?: SplitRule): string {
  if (!rule) return 'No rule attached';
  if (rule.allocationMethod === 'percentage') {
    const pct = (rule.allocationValue / 100).toFixed(rule.allocationValue % 100 === 0 ? 0 : 2);
    return `Percentage · ${pct}% of salary`;
  }
  return `Fixed Amount · ${formatKoboToNaira(rule.allocationValue, {
    showDecimals: rule.allocationValue % 100 !== 0,
  })}`;
}

function computeNextSplitLabel(expectedSalaryDate: string | undefined, rule?: SplitRule): string {
  if (!rule) return 'No rule';
  if (rule.status === 'paused') return 'Paused';
  if (!expectedSalaryDate || !expectedSalaryDate.trim()) return 'Scheduled';
  const day = Number.parseInt(expectedSalaryDate.trim(), 10);
  if (Number.isNaN(day) || day < 1 || day > 31) return `Day ${expectedSalaryDate.trim()}`;
  const now = new Date();
  let y = now.getFullYear();
  let m = now.getMonth();
  if (now.getDate() > day) {
    m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
  }
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const clamped = Math.min(day, daysInMonth);
  return new Date(y, m, clamped).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function getTxCategoryBadge(tx: TransactionRecord): string {
  switch (tx.category) {
    case 'wallet_allocation':
      return 'Allocation';
    case 'wallet_to_salary':
      return 'Moved Back';
    case 'beneficiary_transfer':
      return 'Disbursement';
    case 'reversal':
      return 'Reversal';
    case 'salary_received':
      return 'Salary';
    default:
      return tx.category;
  }
}

function getStatusBadge(status: TransactionRecord['status']) {
  const cls =
    status === 'Successful'
      ? 'bg-emerald-50 text-[#16A34A]'
      : status === 'Pending'
        ? 'bg-amber-50 text-[#D97706]'
        : status === 'Failed'
          ? 'bg-red-50 text-[#DC2626]'
          : 'bg-slate-100 text-slate-600';
  return (
    <span className={`inline-block px-2.5 py-0.5 rounded text-[11px] font-medium ${cls}`}>
      {status === 'Successful' ? 'Success' : status}
    </span>
  );
}

function WavyModalHeader({
  title,
  onClose,
}: {
  title: string;
  onClose: () => void;
}) {
  return (
    <div className="relative h-20 bg-[#F8FAFC] border-b border-slate-100 flex items-center justify-center px-6 overflow-hidden">
      <svg
        aria-hidden="true"
        viewBox="0 0 600 120"
        preserveAspectRatio="none"
        className="absolute inset-0 w-full h-full pointer-events-none opacity-80"
      >
        <path
          d="M0,45 C110,15 210,80 340,42 C440,12 520,58 600,32 L600,120 L0,120 Z"
          fill="#F1F5F9"
        />
        <path
          d="M0,76 C140,42 260,104 410,64 C495,42 555,70 600,56 L600,120 L0,120 Z"
          fill="#E2E8F0"
          fillOpacity="0.45"
        />
      </svg>
      <h3 className="relative z-10 text-base sm:text-lg font-semibold text-slate-900 tracking-tight">
        {title}
      </h3>
      <button
        type="button"
        onClick={onClose}
        aria-label={`Close ${title}`}
        className="absolute right-4 top-4 z-10 p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-white/80 cursor-pointer"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

function PaginationBar({
  page,
  totalPages,
  totalItems,
  noun,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  totalItems: number;
  noun: string;
  onPageChange: (nextPage: number) => void;
}) {
  const start = totalItems === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const end = Math.min(totalItems, page * PAGE_SIZE);

  const pageNumbers: number[] = [];
  for (let i = 1; i <= totalPages; i += 1) {
    if (i === 1 || i === totalPages || Math.abs(i - page) <= 1) {
      pageNumbers.push(i);
    }
  }

  return (
    <div className="px-5 py-3.5 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-500">
      <span>
        {totalItems === 0
          ? `Showing 0 of 0 ${noun}`
          : `Showing ${start}–${end} of ${totalItems} ${noun}`}
      </span>

      {totalPages > 1 && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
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
                  onClick={() => onPageChange(num)}
                  className={`w-7 h-7 rounded-full text-xs font-medium cursor-pointer ${
                    num === page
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
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            aria-label="Next page"
            className="w-7 h-7 rounded-full flex items-center justify-center border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export function DestinationsView({
  uid,
  profile,
  initialSection = 'wallets',
  initialSelectedWalletId = null,
  autoOpenCreateWallet = false,
  onClearInitialTriggers,
  onSectionChange,
  onNavigateDashboard,
  wallets,
  beneficiaries,
  splitRules,
  transactions,
  executions,
  executionItems,
  onRefresh,
  onNavigateToCreateRule,
}: DestinationsViewProps) {
  const [section, setSection] = useState<'wallets' | 'beneficiaries'>(initialSection);
  const [selectedWalletId, setSelectedWalletId] = useState<string | null>(initialSelectedWalletId);
  const [selectedBeneficiaryId, setSelectedBeneficiaryId] = useState<string | null>(null);
  const [selectedTx, setSelectedTx] = useState<TransactionRecord | null>(null);

  // Sync section & deep links from Dashboard triggers
  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    if (initialSelectedWalletId) {
      setSection('wallets');
      setSelectedBeneficiaryId(null);
      setSelectedWalletId(initialSelectedWalletId);
      onClearInitialTriggers?.();
    }
  }, [initialSelectedWalletId, onClearInitialTriggers]);

  // Wallet list activity filter/pagination
  const [walletTxSearch, setWalletTxSearch] = useState('');
  const [walletTxFilter, setWalletTxFilter] = useState<'all' | 'in' | 'out'>('all');
  const [walletTxPage, setWalletTxPage] = useState(1);

  // Wallet detail activity filter/pagination
  const [walletDetailSearch, setWalletDetailSearch] = useState('');
  const [walletDetailFilter, setWalletDetailFilter] = useState<'all' | 'allocated' | 'moved'>('all');
  const [walletDetailPage, setWalletDetailPage] = useState(1);

  // Beneficiary list filter/pagination
  const [benSearch, setBenSearch] = useState('');
  const [benFilter, setBenFilter] = useState<'all' | 'active' | 'paused'>('all');
  const [benPage, setBenPage] = useState(1);
  const [confirmDeleteBenId, setConfirmDeleteBenId] = useState<string | null>(null);
  const [deletingBenId, setDeletingBenId] = useState<string | null>(null);

  // Beneficiary detail transfer history
  const [benDetailSearch, setBenDetailSearch] = useState('');
  const [benDetailPage, setBenDetailPage] = useState(1);
  const [copiedAccountNumber, setCopiedAccountNumber] = useState(false);

  // Wallet Create/Edit modal state
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [editingWallet, setEditingWallet] = useState<Wallet | null>(null);
  const [walletName, setWalletName] = useState('');
  const [walletCategory, setWalletCategory] = useState<string>(WALLET_CATEGORIES[0]);
  const [walletTargetInput, setWalletTargetInput] = useState('');
  const [walletNoTarget, setWalletNoTarget] = useState(false);
  const [walletAccent, setWalletAccent] = useState<WalletAccentColor>('green');
  const [walletDesc, setWalletDesc] = useState('');
  const [walletFormError, setWalletFormError] = useState('');
  const [walletBusy, setWalletBusy] = useState(false);
  const [confirmDeleteWallet, setConfirmDeleteWallet] = useState(false);

  // Move Wallet -> Salary modal state
  const [moveModalWallet, setMoveModalWallet] = useState<Wallet | null>(null);
  const [moveAmountInput, setMoveAmountInput] = useState('');
  const [moveError, setMoveError] = useState('');
  const [moveBusy, setMoveBusy] = useState(false);

  // Beneficiary Create/Edit modal state
  const [benModalOpen, setBenModalOpen] = useState(false);
  const [editingBen, setEditingBen] = useState<Beneficiary | null>(null);
  const [benBankCode, setBenBankCode] = useState<string>(NIGERIAN_BANKS[0].code);
  const [benAccountNumber, setBenAccountNumber] = useState('');
  const [benCategory, setBenCategory] = useState<string>(BENEFICIARY_CATEGORIES[0]);
  const [benLabel, setBenLabel] = useState('');
  const [benAccountName, setBenAccountName] = useState('');
  const [benNarration, setBenNarration] = useState('');
  const [benLookupBusy, setBenLookupBusy] = useState(false);
  const [benLookupProvider, setBenLookupProvider] = useState('');
  const [benLookupError, setBenLookupError] = useState('');
  const [benFormError, setBenFormError] = useState('');
  const [benBusy, setBenBusy] = useState(false);

  const selectedWallet = useMemo(
    () => wallets.find((w) => w.id === selectedWalletId) ?? null,
    [wallets, selectedWalletId],
  );

  const selectedBeneficiary = useMemo(
    () => beneficiaries.find((b) => b.id === selectedBeneficiaryId) ?? null,
    [beneficiaries, selectedBeneficiaryId],
  );

  const openCreateWalletModal = () => {
    setEditingWallet(null);
    setWalletName('');
    setWalletCategory(WALLET_CATEGORIES[0]);
    setWalletTargetInput('');
    setWalletNoTarget(false);
    setWalletAccent('green');
    setWalletDesc('');
    setWalletFormError('');
    setConfirmDeleteWallet(false);
    setWalletModalOpen(true);
  };

  useEffect(() => {
    if (autoOpenCreateWallet) {
      setSection('wallets');
      setSelectedWalletId(null);
      setSelectedBeneficiaryId(null);
      openCreateWalletModal();
      onClearInitialTriggers?.();
    }
  }, [autoOpenCreateWallet, onClearInitialTriggers]);

  const openEditWalletModal = (w: Wallet) => {
    setEditingWallet(w);
    setWalletName(w.name);
    setWalletCategory(w.category);
    if (w.targetKobo <= 0) {
      setWalletNoTarget(true);
      setWalletTargetInput('');
    } else {
      setWalletNoTarget(false);
      setWalletTargetInput(String(w.targetKobo / 100));
    }
    setWalletAccent(resolveWalletAccent(w));
    setWalletDesc(w.description ?? '');
    setWalletFormError('');
    setConfirmDeleteWallet(false);
    setWalletModalOpen(true);
  };

  const openCreateBenModal = () => {
    setEditingBen(null);
    setBenBankCode(NIGERIAN_BANKS[0].code);
    setBenAccountNumber('');
    setBenCategory(BENEFICIARY_CATEGORIES[0]);
    setBenLabel('');
    setBenAccountName('');
    setBenNarration('');
    setBenLookupProvider('');
    setBenLookupError('');
    setBenFormError('');
    setBenModalOpen(true);
  };

  const openEditBenModal = (b: Beneficiary) => {
    setEditingBen(b);
    setBenBankCode(b.bankCode || NIGERIAN_BANKS[0].code);
    setBenAccountNumber(b.accountNumber);
    setBenCategory(b.category || BENEFICIARY_CATEGORIES[0]);
    setBenLabel(b.name);
    setBenAccountName(b.accountName);
    setBenNarration(b.narration ?? '');
    setBenLookupProvider('');
    setBenLookupError('');
    setBenFormError('');
    setBenModalOpen(true);
  };

  // Close open modals with Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (walletModalOpen) setWalletModalOpen(false);
      if (benModalOpen) setBenModalOpen(false);
      if (moveModalWallet) setMoveModalWallet(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [walletModalOpen, benModalOpen, moveModalWallet]);

  // Debounced auto-lookup when user enters 10 digits in Beneficiary modal
  useEffect(() => {
    if (!benModalOpen) return;
    const digits = benAccountNumber.replace(/\D/g, '');
    if (digits.length !== 10) return;
    if (editingBen && digits === editingBen.accountNumber && benBankCode === editingBen.bankCode) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setBenLookupBusy(true);
      setBenLookupError('');
      try {
        const res = await resolveNigerianBankAccount(digits, benBankCode);
        if (cancelled) return;
        setBenAccountName(res.accountName);
        setBenLookupProvider(res.provider);
        setBenLabel((prev) => (prev.trim() ? prev : res.accountName));
      } catch (err) {
        if (cancelled) return;
        setBenLookupError(
          err instanceof Error ? err.message : 'Unable to verify account name automatically.',
        );
      } finally {
        if (!cancelled) setBenLookupBusy(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [benModalOpen, benAccountNumber, benBankCode, editingBen]);

  const handleManualLookup = async () => {
    const digits = benAccountNumber.replace(/\D/g, '');
    if (digits.length !== 10) {
      setBenLookupError('Enter a 10-digit Nigerian NUBAN account number.');
      return;
    }
    setBenLookupBusy(true);
    setBenLookupError('');
    try {
      const res = await resolveNigerianBankAccount(digits, benBankCode);
      setBenAccountName(res.accountName);
      setBenLookupProvider(res.provider);
      if (!benLabel.trim()) {
        setBenLabel(res.accountName);
      }
    } catch (err) {
      setBenLookupError(
        err instanceof Error ? err.message : 'Account lookup failed. You may enter the holder name manually.',
      );
    } finally {
      setBenLookupBusy(false);
    }
  };

  const handleSaveWallet = async (goToRuleAfterSave: boolean) => {
    setWalletFormError('');
    const trimmedName = walletName.trim();
    if (!trimmedName) {
      setWalletFormError('Wallet name is required.');
      return;
    }
    let targetKobo = 0;
    if (!walletNoTarget) {
      const parsed = parseNairaInputToKobo(walletTargetInput);
      if (parsed === null || parsed < 0) {
        setWalletFormError('Enter a valid Naira target amount or select No Targeted Amount.');
        return;
      }
      targetKobo = parsed;
    }

    setWalletBusy(true);
    try {
      let targetId = editingWallet?.id ?? '';
      if (editingWallet) {
        await updateWallet(editingWallet.id, {
          name: trimmedName,
          category: walletCategory,
          description: walletDesc.trim(),
          targetKobo,
          accentColor: walletAccent,
        });
      } else {
        const created = await createWallet(uid, {
          name: trimmedName,
          category: walletCategory,
          description: walletDesc.trim(),
          targetKobo,
          accentColor: walletAccent,
        });
        targetId = created.id;
      }
      await onRefresh();
      setWalletModalOpen(false);
      if (goToRuleAfterSave && targetId) {
        onNavigateToCreateRule('wallet', targetId);
      }
    } catch (err) {
      setWalletFormError(err instanceof Error ? err.message : 'Unable to save wallet.');
    } finally {
      setWalletBusy(false);
    }
  };

  const handleDeleteCurrentWallet = async () => {
    if (!editingWallet) return;
    setWalletBusy(true);
    setWalletFormError('');
    try {
      await deleteWallet(editingWallet.id);
      setWalletModalOpen(false);
      if (selectedWalletId === editingWallet.id) {
        setSelectedWalletId(null);
      }
      await onRefresh();
    } catch (err) {
      setWalletFormError(err instanceof Error ? err.message : 'Unable to delete wallet.');
    } finally {
      setWalletBusy(false);
    }
  };

  const handleMoveToSalary = async () => {
    if (!moveModalWallet) return;
    setMoveError('');
    const kobo = parseNairaInputToKobo(moveAmountInput);
    if (!kobo || kobo <= 0) {
      setMoveError('Enter a positive Naira amount to move.');
      return;
    }
    if (kobo > moveModalWallet.balanceKobo) {
      setMoveError('Amount exceeds available wallet balance.');
      return;
    }
    setMoveBusy(true);
    try {
      await transferWalletToSalaryAccount(uid, moveModalWallet.id, kobo);
      await onRefresh();
      setMoveModalWallet(null);
      setMoveAmountInput('');
    } catch (err) {
      setMoveError(err instanceof Error ? err.message : 'Unable to move wallet funds.');
    } finally {
      setMoveBusy(false);
    }
  };

  const handleSaveBeneficiary = async (goToRuleAfterSave: boolean) => {
    setBenFormError('');
    const digits = benAccountNumber.replace(/\D/g, '');
    if (digits.length !== 10) {
      setBenFormError('Account number must be exactly 10 digits.');
      return;
    }
    const bank = NIGERIAN_BANKS.find((b) => b.code === benBankCode) ?? NIGERIAN_BANKS[0];
    const resolvedName = benAccountName.trim();
    if (!resolvedName) {
      setBenFormError('Resolve or enter the bank account holder name.');
      return;
    }
    const label = (benLabel.trim() || resolvedName).slice(0, 100);
    if (benNarration.trim().length > 140) {
      setBenFormError('Payment narration must be 140 characters or fewer.');
      return;
    }

    setBenBusy(true);
    try {
      let targetId = editingBen?.id ?? '';
      if (editingBen) {
        await updateBeneficiary(editingBen.id, {
          name: label,
          category: benCategory,
          bankName: bank.name,
          bankCode: bank.code,
          accountNumber: digits,
          accountName: resolvedName,
          narration: benNarration.trim(),
        });
      } else {
        const created = await createBeneficiary(uid, {
          name: label,
          category: benCategory,
          bankName: bank.name,
          bankCode: bank.code,
          accountNumber: digits,
          accountName: resolvedName,
          narration: benNarration.trim(),
        });
        targetId = created.id;
      }
      await onRefresh();
      setBenModalOpen(false);
      if (goToRuleAfterSave && targetId) {
        onNavigateToCreateRule('beneficiary', targetId);
      }
    } catch (err) {
      setBenFormError(err instanceof Error ? err.message : 'Unable to save beneficiary.');
    } finally {
      setBenBusy(false);
    }
  };

  const handleSwitchSection = (next: 'wallets' | 'beneficiaries') => {
    setSection(next);
    setSelectedWalletId(null);
    setSelectedBeneficiaryId(null);
    onSectionChange?.(next);
  };

  // --- Computed datasets ---
  const walletNameSet = useMemo(() => new Set(wallets.map((w) => w.name)), [wallets]);

  const allWalletTransactions = useMemo(() => {
    return transactions.filter((t) => {
      if (t.category === 'wallet_allocation' || t.category === 'wallet_to_salary') return true;
      if (t.category === 'reversal' && Array.from(walletNameSet).some((n) => t.narration.includes(n))) {
        return true;
      }
      return false;
    });
  }, [transactions, walletNameSet]);

  const filteredWalletActivity = useMemo(() => {
    const q = walletTxSearch.trim().toLowerCase();
    return allWalletTransactions.filter((t) => {
      if (walletTxFilter === 'in' && t.category !== 'wallet_allocation') return false;
      if (
        walletTxFilter === 'out' &&
        t.category !== 'wallet_to_salary' &&
        t.category !== 'reversal'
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
  }, [allWalletTransactions, walletTxSearch, walletTxFilter]);

  const walletActivityTotalPages = Math.max(1, Math.ceil(filteredWalletActivity.length / PAGE_SIZE));
  const safeWalletActivityPage = Math.min(walletTxPage, walletActivityTotalPages);
  const pagedWalletActivity = filteredWalletActivity.slice(
    (safeWalletActivityPage - 1) * PAGE_SIZE,
    safeWalletActivityPage * PAGE_SIZE,
  );

  // Selected wallet metrics & transactions
  const selectedWalletTransactions = useMemo(() => {
    if (!selectedWallet) return [];
    const movedNarration = `Moved from wallet: ${selectedWallet.name}`;
    return transactions.filter((t) => {
      if (t.category === 'wallet_allocation' && t.destinationId === selectedWallet.id) return true;
      if (
        t.category === 'wallet_to_salary' &&
        (t.destinationId === selectedWallet.id || t.narration === movedNarration)
      ) {
        return true;
      }
      if (t.category === 'reversal' && t.narration.includes(selectedWallet.name)) return true;
      return false;
    });
  }, [selectedWallet, transactions]);

  const filteredSelectedWalletTxs = useMemo(() => {
    const q = walletDetailSearch.trim().toLowerCase();
    return selectedWalletTransactions.filter((t) => {
      if (walletDetailFilter === 'allocated' && t.category !== 'wallet_allocation') return false;
      if (walletDetailFilter === 'moved' && t.category !== 'wallet_to_salary') return false;
      if (!q) return true;
      return (
        t.reference.toLowerCase().includes(q) ||
        t.destinationName.toLowerCase().includes(q) ||
        t.narration.toLowerCase().includes(q)
      );
    });
  }, [selectedWalletTransactions, walletDetailSearch, walletDetailFilter]);

  const walletDetailTotalPages = Math.max(1, Math.ceil(filteredSelectedWalletTxs.length / PAGE_SIZE));
  const safeWalletDetailPage = Math.min(walletDetailPage, walletDetailTotalPages);
  const pagedWalletDetailTxs = filteredSelectedWalletTxs.slice(
    (safeWalletDetailPage - 1) * PAGE_SIZE,
    safeWalletDetailPage * PAGE_SIZE,
  );

  // Beneficiaries filtering & pagination
  const filteredBeneficiaries = useMemo(() => {
    const q = benSearch.trim().toLowerCase();
    return beneficiaries.filter((b) => {
      const rule = splitRules.find(
        (r) => r.destinationType === 'beneficiary' && r.destinationId === b.id,
      );
      if (benFilter === 'active' && rule?.status !== 'active') return false;
      if (benFilter === 'paused' && rule?.status !== 'paused') return false;
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        b.bankName.toLowerCase().includes(q) ||
        b.accountNumber.toLowerCase().includes(q) ||
        b.accountName.toLowerCase().includes(q) ||
        b.category.toLowerCase().includes(q)
      );
    });
  }, [beneficiaries, splitRules, benSearch, benFilter]);

  const benTotalPages = Math.max(1, Math.ceil(filteredBeneficiaries.length / PAGE_SIZE));
  const safeBenPage = Math.min(benPage, benTotalPages);
  const pagedBeneficiaries = filteredBeneficiaries.slice(
    (safeBenPage - 1) * PAGE_SIZE,
    safeBenPage * PAGE_SIZE,
  );

  // Selected beneficiary transfers
  const selectedBenTransfers = useMemo(() => {
    if (!selectedBeneficiary) return [];
    return transactions.filter(
      (t) =>
        t.category === 'beneficiary_transfer' &&
        (t.destinationId === selectedBeneficiary.id || t.destinationName === selectedBeneficiary.name),
    );
  }, [selectedBeneficiary, transactions]);

  const filteredBenTransfers = useMemo(() => {
    const q = benDetailSearch.trim().toLowerCase();
    if (!q) return selectedBenTransfers;
    return selectedBenTransfers.filter(
      (t) =>
        t.reference.toLowerCase().includes(q) ||
        t.destinationName.toLowerCase().includes(q) ||
        t.narration.toLowerCase().includes(q),
    );
  }, [selectedBenTransfers, benDetailSearch]);

  const benDetailTotalPages = Math.max(1, Math.ceil(filteredBenTransfers.length / PAGE_SIZE));
  const safeBenDetailPage = Math.min(benDetailPage, benDetailTotalPages);
  const pagedBenTransfers = filteredBenTransfers.slice(
    (safeBenDetailPage - 1) * PAGE_SIZE,
    safeBenDetailPage * PAGE_SIZE,
  );

  return (
    <div className="space-y-5">
      {/* Page Title & Breadcrumb (Pages 1, 3, 4, 6) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight font-display">
            Destinations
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
            {selectedWallet || selectedBeneficiary ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedWalletId(null);
                    setSelectedBeneficiaryId(null);
                  }}
                  className="text-[#33A7F5] font-medium hover:underline cursor-pointer"
                >
                  Destinations
                </button>
                <span className="text-slate-400">/</span>
                <span className="text-slate-500 font-medium truncate max-w-[220px]">
                  {selectedWallet?.name ?? selectedBeneficiary?.name}
                </span>
              </>
            ) : (
              <span className="text-slate-500 font-medium">Destinations</span>
            )}
          </nav>
        </div>
      </div>

      {/* Main Outer White Card */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6 space-y-6">
        {/* SCREEN 1: WALLET DETAIL VIEW (Page 4) */}
        {selectedWallet ? (
          (() => {
            const totalAllocatedKobo = selectedWalletTransactions
              .filter((t) => t.category === 'wallet_allocation' && t.status === 'Successful')
              .reduce((acc, t) => acc + t.amountKobo, 0);
            const totalMovedBackKobo = selectedWalletTransactions
              .filter((t) => t.category === 'wallet_to_salary' && t.status === 'Successful')
              .reduce((acc, t) => acc + t.amountKobo, 0);
            const pct =
              selectedWallet.targetKobo > 0
                ? Math.min(
                    100,
                    Math.round((selectedWallet.balanceKobo / selectedWallet.targetKobo) * 100),
                  )
                : 0;
            const linkedRule = splitRules.find(
              (r) => r.destinationType === 'wallet' && r.destinationId === selectedWallet.id,
            );

            return (
              <div className="space-y-6">
                {/* Detail Top Bar */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <button
                    type="button"
                    onClick={() => setSelectedWalletId(null)}
                    className="inline-flex items-center gap-2.5 text-lg font-semibold text-slate-900 hover:text-[#33A7F5] cursor-pointer w-fit"
                  >
                    <ArrowLeft className="w-4 h-4 text-slate-600" />
                    <span>{selectedWallet.name}</span>
                  </button>

                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => openEditWalletModal(selectedWallet)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 text-slate-500" />
                      <span>Edit Wallet</span>
                    </button>
                    <button
                      type="button"
                      disabled={selectedWallet.balanceKobo <= 0}
                      onClick={() => {
                        setMoveAmountInput('');
                        setMoveError('');
                        setMoveModalWallet(selectedWallet);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
                    >
                      <span>Move</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* 4 Soft-Blue KPI Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                  <div className="rounded-xl border border-[#E0F2FE] bg-[#F6FAFE] p-4 flex flex-col justify-between">
                    <div className="text-xs font-medium text-slate-600">Available Balance</div>
                    <div className="mt-3 text-xl font-bold text-slate-900 font-mono-tabular">
                      {formatKoboToNaira(selectedWallet.balanceKobo, {
                        showDecimals: selectedWallet.balanceKobo % 100 !== 0,
                      })}
                    </div>
                    <div className="mt-1.5 text-[11px] text-slate-500">Available in wallet</div>
                  </div>

                  <div className="rounded-xl border border-[#E0F2FE] bg-[#F6FAFE] p-4 flex flex-col justify-between">
                    <div className="text-xs font-medium text-slate-600">Total Allocated</div>
                    <div className="mt-3 text-xl font-bold text-slate-900 font-mono-tabular">
                      {formatKoboToNaira(totalAllocatedKobo, {
                        showDecimals: totalAllocatedKobo % 100 !== 0,
                      })}
                    </div>
                    <div className="mt-1.5 text-[11px] text-slate-500">Cumulative salary split</div>
                  </div>

                  <div className="rounded-xl border border-[#E0F2FE] bg-[#F6FAFE] p-4 flex flex-col justify-between">
                    <div className="text-xs font-medium text-slate-600">Total Moved back</div>
                    <div className="mt-3 text-xl font-bold text-slate-900 font-mono-tabular">
                      {formatKoboToNaira(totalMovedBackKobo, {
                        showDecimals: totalMovedBackKobo % 100 !== 0,
                      })}
                    </div>
                    <div className="mt-1.5 text-[11px] text-slate-500">
                      Transferred to main salary
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#E0F2FE] bg-[#F6FAFE] p-4 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-xs font-medium text-slate-600">
                      <span>Goal Progress Target</span>
                      <span className="font-semibold text-slate-800">{pct}%</span>
                    </div>
                    <div className="mt-3 relative h-4 rounded-full bg-slate-200/80 flex items-center">
                      <div
                        className="h-full rounded-full progress-striped-dark transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                      <span
                        className="absolute top-1/2 -translate-y-1/2 w-5 h-5 rounded-full border border-slate-300 shadow bg-gradient-to-br from-white via-slate-100 to-slate-300 pointer-events-none"
                        style={{ left: `calc(${pct}% - ${(pct / 100) * 20}px)` }}
                      />
                    </div>
                    <div className="mt-2 text-[11px] text-slate-500">
                      {selectedWallet.targetKobo > 0
                        ? `Target: ${formatKoboToNaira(selectedWallet.targetKobo)}`
                        : 'No targeted amount'}
                    </div>
                  </div>
                </div>

                {/* Linked Rule Row */}
                <div className="rounded-xl border border-slate-200/80 bg-white px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex flex-wrap items-center gap-x-8 gap-y-2">
                    <div>
                      <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">
                        Linked Rule · Allocation Method / Value
                      </div>
                      <div className="mt-1 flex items-center gap-2.5">
                        <span className="text-sm font-semibold text-slate-900">
                          {formatRuleValueLabel(linkedRule)}
                        </span>
                        {linkedRule && (
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-medium capitalize ${
                              linkedRule.status === 'active'
                                ? 'bg-emerald-50 text-[#16A34A]'
                                : 'bg-amber-50 text-[#D97706]'
                            }`}
                          >
                            {linkedRule.status}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-xs text-slate-500">
                      Last Modified:{' '}
                      <span className="font-medium text-slate-700">
                        {formatShortDate(linkedRule?.updatedAt ?? selectedWallet.updatedAt)}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onNavigateToCreateRule('wallet', selectedWallet.id)}
                    className="px-4 py-2 rounded-lg border border-[#33A7F5] text-[#33A7F5] hover:bg-[#F0F9FF] text-xs font-semibold whitespace-nowrap cursor-pointer"
                  >
                    {linkedRule ? 'Reconfigure Rule' : 'Attach Rule'}
                  </button>
                </div>

                {/* Wallet Transaction History Table */}
                <div className="rounded-xl border border-slate-200/80 bg-white overflow-hidden">
                  <div className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100">
                    <h2 className="text-sm font-semibold text-slate-900">
                      Wallet Transaction History
                    </h2>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={walletDetailSearch}
                          onChange={(e) => {
                            setWalletDetailSearch(e.target.value);
                            setWalletDetailPage(1);
                          }}
                          placeholder="Search"
                          className="pl-8 pr-3 py-1.5 w-44 sm:w-52 text-xs rounded-lg border border-slate-200 focus:outline-none focus:border-[#33A7F5]"
                        />
                      </div>
                      <div className="inline-flex p-0.5 rounded-lg bg-slate-100 text-xs font-medium">
                        {(
                          [
                            { id: 'all', label: 'All' },
                            { id: 'allocated', label: 'Allocated' },
                            { id: 'moved', label: 'Moved' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setWalletDetailFilter(opt.id);
                              setWalletDetailPage(1);
                            }}
                            className={`px-3 py-1 rounded-md cursor-pointer ${
                              walletDetailFilter === opt.id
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
                        {pagedWalletDetailTxs.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="py-12 text-center text-slate-500">
                              No wallet transactions yet.
                            </td>
                          </tr>
                        ) : (
                          pagedWalletDetailTxs.map((t) => {
                            const isMoneyInWallet = t.category === 'wallet_allocation';
                            return (
                              <tr
                                key={t.id}
                                onClick={() => setSelectedTx(t)}
                                className="hover:bg-slate-50/70 cursor-pointer"
                              >
                                <td className="py-3.5 pl-5 pr-2">
                                  <span className="block w-3.5 h-3.5 rounded-[3px] border border-slate-200 bg-white" />
                                </td>
                                <td className="py-3.5 pr-4 font-mono-tabular font-medium text-slate-700 whitespace-nowrap">
                                  {t.reference}
                                </td>
                                <td className="py-3.5 pr-4 font-medium text-slate-900">
                                  {t.destinationName}
                                </td>
                                <td className="py-3.5 pr-4">
                                  <span className="inline-block px-2.5 py-0.5 rounded-md border border-slate-200 text-[11px] font-medium text-slate-600 bg-white">
                                    {getTxCategoryBadge(t)}
                                  </span>
                                </td>
                                <td className="py-3.5 pr-4 text-slate-600 whitespace-nowrap">
                                  {formatDateWithTime(t.createdAt)}
                                </td>
                                <td className="py-3.5 pr-4">{getStatusBadge(t.status)}</td>
                                <td
                                  className={`py-3.5 pr-4 text-right font-mono-tabular font-semibold whitespace-nowrap ${
                                    isMoneyInWallet ? 'text-[#33A7F5]' : 'text-[#16A34A]'
                                  }`}
                                >
                                  {isMoneyInWallet ? '-' : '+'}
                                  {formatKoboToNaira(t.amountKobo, {
                                    showDecimals: t.amountKobo % 100 !== 0,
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

                  <PaginationBar
                    page={safeWalletDetailPage}
                    totalPages={walletDetailTotalPages}
                    totalItems={filteredSelectedWalletTxs.length}
                    noun="activity entries"
                    onPageChange={setWalletDetailPage}
                  />
                </div>
              </div>
            );
          })()
        ) : selectedBeneficiary ? (
          /* SCREEN 2: BENEFICIARY DETAIL VIEW (Page 6) */
          (() => {
            const totalAllocatedKobo = selectedBenTransfers
              .filter((t) => t.status === 'Successful')
              .reduce((acc, t) => acc + t.amountKobo, 0);
            const linkedRule = splitRules.find(
              (r) =>
                r.destinationType === 'beneficiary' && r.destinationId === selectedBeneficiary.id,
            );

            return (
              <div className="space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <button
                    type="button"
                    onClick={() => setSelectedBeneficiaryId(null)}
                    className="inline-flex items-center gap-2.5 text-lg font-semibold text-slate-900 hover:text-[#33A7F5] cursor-pointer w-fit"
                  >
                    <ArrowLeft className="w-4 h-4 text-slate-600" />
                    <span>{selectedBeneficiary.name}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openEditBenModal(selectedBeneficiary)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 w-fit cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5 text-slate-500" />
                    <span>Edit</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  {/* Left Column (4 cols) */}
                  <div className="lg:col-span-4 space-y-4">
                    {/* Total Allocated KPI */}
                    <div className="rounded-xl border border-[#E0F2FE] bg-[#F6FAFE] p-5">
                      <div className="text-xs font-medium text-slate-600">Total Allocated</div>
                      <div className="mt-2.5 text-2xl font-bold text-slate-900 font-mono-tabular">
                        {formatKoboToNaira(totalAllocatedKobo, {
                          showDecimals: totalAllocatedKobo % 100 !== 0,
                        })}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        Successful beneficiary disbursements
                      </div>
                    </div>

                    {/* Linked Rule */}
                    <div className="rounded-xl border border-slate-200/80 bg-white p-5 space-y-4">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-900">Linked Rule</span>
                        {linkedRule && (
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-medium capitalize ${
                              linkedRule.status === 'active'
                                ? 'bg-emerald-50 text-[#16A34A]'
                                : 'bg-amber-50 text-[#D97706]'
                            }`}
                          >
                            {linkedRule.status}
                          </span>
                        )}
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Allocation Method &amp; Value</div>
                        <div className="mt-1 text-sm font-semibold text-slate-900">
                          {formatRuleValueLabel(linkedRule)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onNavigateToCreateRule('beneficiary', selectedBeneficiary.id)
                        }
                        className="w-full py-2 px-4 rounded-lg border border-[#33A7F5] text-[#33A7F5] hover:bg-[#F0F9FF] text-xs font-semibold cursor-pointer"
                      >
                        {linkedRule ? 'Reconfigure Rule' : 'Attach Rule'}
                      </button>
                      <div className="text-[11px] text-slate-500">
                        Last Modified:{' '}
                        <span className="font-medium text-slate-700">
                          {formatShortDate(linkedRule?.updatedAt ?? selectedBeneficiary.updatedAt)}
                        </span>
                      </div>
                    </div>

                    {/* Account Details */}
                    <div className="rounded-xl border border-slate-200/80 bg-white p-5 space-y-3.5 text-xs">
                      <div className="text-xs font-semibold text-slate-900">Account Details</div>

                      <div>
                        <div className="text-[11px] text-slate-500">Account Number</div>
                        <div className="mt-1 flex items-center justify-between gap-2">
                          <span className="text-lg font-bold tracking-wide text-slate-900 font-mono-tabular">
                            {selectedBeneficiary.accountNumber}
                          </span>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(selectedBeneficiary.accountNumber);
                                setCopiedAccountNumber(true);
                                setTimeout(() => setCopiedAccountNumber(false), 1800);
                              } catch {
                                // ignore clipboard restrictions
                              }
                            }}
                            aria-label="Copy account number"
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 cursor-pointer"
                          >
                            {copiedAccountNumber ? (
                              <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="pt-2 border-t border-slate-100 flex items-start justify-between gap-3">
                        <span className="text-slate-500">Account Name</span>
                        <span className="font-semibold text-slate-900 text-right">
                          {selectedBeneficiary.accountName}
                        </span>
                      </div>

                      <div className="flex items-start justify-between gap-3">
                        <span className="text-slate-500">Bank Name</span>
                        <span className="font-medium text-slate-800 text-right">
                          {selectedBeneficiary.bankName}
                        </span>
                      </div>

                      <div className="flex items-start justify-between gap-3">
                        <span className="text-slate-500">Category</span>
                        <span className="font-medium text-slate-800 text-right">
                          {selectedBeneficiary.category}
                        </span>
                      </div>

                      <div className="pt-2 border-t border-slate-100">
                        <div className="text-[11px] text-slate-500">Narration</div>
                        <div className="mt-1 text-slate-700 leading-relaxed">
                          {selectedBeneficiary.narration || '—'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Right Column (8 cols): Transfer History */}
                  <div className="lg:col-span-8 rounded-xl border border-slate-200/80 bg-white overflow-hidden">
                    <div className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100">
                      <h2 className="text-sm font-semibold text-slate-900">Transfer History</h2>
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={benDetailSearch}
                          onChange={(e) => {
                            setBenDetailSearch(e.target.value);
                            setBenDetailPage(1);
                          }}
                          placeholder="Search"
                          className="pl-8 pr-3 py-1.5 w-48 sm:w-56 text-xs rounded-lg border border-slate-200 focus:outline-none focus:border-[#33A7F5]"
                        />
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
                            <th className="py-3 pr-5 text-right">Receipt</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {pagedBenTransfers.length === 0 ? (
                            <tr>
                              <td colSpan={8} className="py-14 text-center text-slate-500">
                                No disbursements recorded for this beneficiary yet.
                              </td>
                            </tr>
                          ) : (
                            pagedBenTransfers.map((t) => {
                              const matchedExec = t.executionId
                                ? executions.find((e) => e.id === t.executionId)
                                : undefined;
                              const matchedItems = t.executionId
                                ? executionItems.filter((i) => i.executionId === t.executionId)
                                : undefined;
                              return (
                                <tr
                                  key={t.id}
                                  onClick={() => setSelectedTx(t)}
                                  className="hover:bg-slate-50/70 cursor-pointer"
                                >
                                  <td className="py-3.5 pl-5 pr-2">
                                    <span className="block w-3.5 h-3.5 rounded-[3px] border border-slate-200 bg-white" />
                                  </td>
                                  <td className="py-3.5 pr-4 font-mono-tabular font-medium text-slate-700 whitespace-nowrap">
                                    {t.reference}
                                  </td>
                                  <td className="py-3.5 pr-4 font-medium text-slate-900">
                                    {t.destinationName}
                                  </td>
                                  <td className="py-3.5 pr-4">
                                    <span className="inline-block px-2.5 py-0.5 rounded-md border border-slate-200 text-[11px] font-medium text-slate-600 bg-white">
                                      {selectedBeneficiary.category}
                                    </span>
                                  </td>
                                  <td className="py-3.5 pr-4 text-slate-600 whitespace-nowrap">
                                    {formatDateWithTime(t.createdAt)}
                                  </td>
                                  <td className="py-3.5 pr-4">{getStatusBadge(t.status)}</td>
                                  <td className="py-3.5 pr-4 text-right font-mono-tabular font-semibold text-[#EF4444] whitespace-nowrap">
                                    -{formatKoboToNaira(t.amountKobo, {
                                      showDecimals: t.amountKobo % 100 !== 0,
                                    })}
                                  </td>
                                  <td
                                    className="py-3.5 pr-5 text-right"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      aria-label={`Download receipt for ${t.reference}`}
                                      onClick={() =>
                                        exportDisbursementReceiptPdf(
                                          profile,
                                          t,
                                          matchedExec,
                                          matchedItems,
                                        )
                                      }
                                      className="p-1.5 rounded-lg text-slate-500 hover:text-[#33A7F5] hover:bg-sky-50 cursor-pointer"
                                    >
                                      <Download className="w-3.5 h-3.5" />
                                    </button>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>

                    <PaginationBar
                      page={safeBenDetailPage}
                      totalPages={benDetailTotalPages}
                      totalItems={filteredBenTransfers.length}
                      noun="transfer entries"
                      onPageChange={setBenDetailPage}
                    />
                  </div>
                </div>
              </div>
            );
          })()
        ) : (
          /* SCREEN 3 & 4: LIST VIEWS (Pages 3 & 1) */
          <>
            {/* Top Bar inside outer card */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="inline-flex p-1 bg-slate-100 rounded-lg text-xs font-medium w-fit">
                <button
                  type="button"
                  onClick={() => handleSwitchSection('wallets')}
                  className={`px-4 py-2 rounded-md transition-colors cursor-pointer ${
                    section === 'wallets'
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Wallets
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchSection('beneficiaries')}
                  className={`px-4 py-2 rounded-md transition-colors cursor-pointer ${
                    section === 'beneficiaries'
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Beneficiary
                </button>
              </div>

              {section === 'wallets' ? (
                <button
                  type="button"
                  onClick={openCreateWalletModal}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white w-fit cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Create Wallet</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={openCreateBenModal}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white w-fit cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add beneficiary</span>
                </button>
              )}
            </div>

            {section === 'wallets' ? (
              /* WALLETS TAB (Page 3) */
              <div className="space-y-6">
                {wallets.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 py-12 px-6 text-center">
                    <div className="w-11 h-11 rounded-xl bg-[#F0F9FF] text-[#33A7F5] flex items-center justify-center mx-auto">
                      <WalletIcon className="w-5 h-5" />
                    </div>
                    <h2 className="mt-3 text-sm font-semibold text-slate-900">No wallets created yet</h2>
                    <p className="mt-1 text-xs text-slate-500 max-w-sm mx-auto">
                      Create dedicated Naira wallets to automatically set aside part of every salary payment.
                    </p>
                    <button
                      type="button"
                      onClick={openCreateWalletModal}
                      className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Create Wallet</span>
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                    {wallets.map((w) => {
                      const theme = getWalletTheme(w);
                      const Icon = theme.Icon;
                      const pct =
                        w.targetKobo > 0
                          ? Math.min(100, Math.round((w.balanceKobo / w.targetKobo) * 100))
                          : 0;

                      return (
                        <div
                          key={w.id}
                          className={`rounded-2xl border p-5 space-y-5 transition-shadow hover:shadow-sm ${theme.cardClass}`}
                        >
                          {/* Top Row */}
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div
                                className={`w-10 h-10 rounded-xl ${theme.iconBg} text-white flex items-center justify-center shrink-0`}
                              >
                                <Icon className="w-5 h-5" />
                              </div>
                              <div className="min-w-0">
                                <div className="text-sm font-semibold text-slate-900 truncate">
                                  {w.name}
                                </div>
                                <div className="text-xs text-slate-500 truncate">{w.category}</div>
                              </div>
                            </div>

                            <div className="text-base font-bold text-slate-900 font-mono-tabular shrink-0">
                              {formatKoboToNaira(w.balanceKobo, {
                                showDecimals: w.balanceKobo % 100 !== 0,
                              })}
                            </div>
                          </div>

                          {/* Target & Striped Progress Bar */}
                          <div className="space-y-2">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-slate-600">
                                {w.targetKobo > 0
                                  ? `Target: ${formatKoboToNaira(w.targetKobo)}`
                                  : 'No targeted amount'}
                              </span>
                              <span className="font-semibold text-slate-800">{pct}%</span>
                            </div>

                            <div className="relative h-4 rounded-full bg-slate-200/75 flex items-center">
                              <div
                                className="h-full rounded-full progress-striped-dark transition-all duration-300"
                                style={{ width: `${pct}%` }}
                              />
                              <span
                                className="absolute top-1/2 -translate-y-1/2 w-5 h-5 rounded-full border border-slate-300 shadow bg-gradient-to-br from-white via-slate-100 to-slate-300 pointer-events-none"
                                style={{ left: `calc(${pct}% - ${(pct / 100) * 20}px)` }}
                              />
                            </div>
                          </div>

                          {/* Footer */}
                          <div className="pt-1 flex items-center justify-between text-xs">
                            <span className="text-slate-500">
                              Created: {formatShortDate(w.createdAt)}
                            </span>
                            <button
                              type="button"
                              onClick={() => setSelectedWalletId(w.id)}
                              className="inline-flex items-center gap-1 font-semibold text-slate-800 hover:text-[#33A7F5] cursor-pointer"
                            >
                              <span>View wallet</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* All Wallet Activity Table */}
                <div className="rounded-xl border border-slate-200/80 bg-white overflow-hidden">
                  <div className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100">
                    <h2 className="text-sm font-semibold text-slate-900">All Wallet Activity</h2>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={walletTxSearch}
                          onChange={(e) => {
                            setWalletTxSearch(e.target.value);
                            setWalletTxPage(1);
                          }}
                          placeholder="Search"
                          className="pl-8 pr-3 py-1.5 w-44 sm:w-52 text-xs rounded-lg border border-slate-200 focus:outline-none focus:border-[#33A7F5]"
                        />
                      </div>

                      <div className="inline-flex p-0.5 rounded-lg bg-slate-100 text-xs font-medium">
                        {(
                          [
                            { id: 'all', label: 'All' },
                            { id: 'in', label: 'Money in' },
                            { id: 'out', label: 'Money out' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setWalletTxFilter(opt.id);
                              setWalletTxPage(1);
                            }}
                            className={`px-3 py-1 rounded-md cursor-pointer ${
                              walletTxFilter === opt.id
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
                        {pagedWalletActivity.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="py-12 text-center text-slate-500">
                              No wallet activity recorded yet.
                            </td>
                          </tr>
                        ) : (
                          pagedWalletActivity.map((t) => {
                            const isMoneyInWallet = t.category === 'wallet_allocation';
                            return (
                              <tr
                                key={t.id}
                                onClick={() => setSelectedTx(t)}
                                className="hover:bg-slate-50/70 cursor-pointer"
                              >
                                <td className="py-3.5 pl-5 pr-2">
                                  <span className="block w-3.5 h-3.5 rounded-[3px] border border-slate-200 bg-white" />
                                </td>
                                <td className="py-3.5 pr-4 font-mono-tabular font-medium text-slate-700 whitespace-nowrap">
                                  {t.reference}
                                </td>
                                <td className="py-3.5 pr-4 font-medium text-slate-900">
                                  <div className="flex items-center gap-2.5">
                                    <span className="w-6 h-6 rounded-full bg-[#F0F9FF] text-[#33A7F5] flex items-center justify-center shrink-0">
                                      <WalletIcon className="w-3.5 h-3.5" />
                                    </span>
                                    <span className="truncate">{t.destinationName}</span>
                                  </div>
                                </td>
                                <td className="py-3.5 pr-4">
                                  <span className="inline-block px-2.5 py-0.5 rounded-md border border-slate-200 text-[11px] font-medium text-slate-600 bg-white">
                                    {getTxCategoryBadge(t)}
                                  </span>
                                </td>
                                <td className="py-3.5 pr-4 text-slate-600 whitespace-nowrap">
                                  {formatDateWithTime(t.createdAt)}
                                </td>
                                <td className="py-3.5 pr-4">{getStatusBadge(t.status)}</td>
                                <td
                                  className={`py-3.5 pr-4 text-right font-mono-tabular font-semibold whitespace-nowrap ${
                                    isMoneyInWallet ? 'text-[#33A7F5]' : 'text-[#16A34A]'
                                  }`}
                                >
                                  {isMoneyInWallet ? '-' : '+'}
                                  {formatKoboToNaira(t.amountKobo, {
                                    showDecimals: t.amountKobo % 100 !== 0,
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

                  <PaginationBar
                    page={safeWalletActivityPage}
                    totalPages={walletActivityTotalPages}
                    totalItems={filteredWalletActivity.length}
                    noun="activity entries"
                    onPageChange={setWalletTxPage}
                  />
                </div>
              </div>
            ) : (
              /* BENEFICIARY TAB (Page 1) */
              <div className="rounded-xl border border-slate-200/80 bg-white overflow-hidden">
                <div className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100">
                  <h2 className="text-sm font-semibold text-slate-900">All Beneficiary</h2>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={benSearch}
                        onChange={(e) => {
                          setBenSearch(e.target.value);
                          setBenPage(1);
                        }}
                        placeholder="Search"
                        className="pl-8 pr-3 py-1.5 w-44 sm:w-52 text-xs rounded-lg border border-slate-200 focus:outline-none focus:border-[#33A7F5]"
                      />
                    </div>

                    <div className="inline-flex p-0.5 rounded-lg bg-slate-100 text-xs font-medium">
                      {(
                        [
                          { id: 'all', label: 'All' },
                          { id: 'active', label: 'Active' },
                          { id: 'paused', label: 'Paused' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setBenFilter(opt.id);
                            setBenPage(1);
                          }}
                          className={`px-3 py-1 rounded-md cursor-pointer ${
                            benFilter === opt.id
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
                        <th className="py-3 pr-4">Recipient / Entity</th>
                        <th className="py-3 pr-4">Bank Name</th>
                        <th className="py-3 pr-4">Account Number</th>
                        <th className="py-3 pr-4">Category</th>
                        <th className="py-3 pr-4">Next split</th>
                        <th className="py-3 pr-5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pagedBeneficiaries.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-12 text-center text-slate-500">
                            No beneficiaries added yet.
                          </td>
                        </tr>
                      ) : (
                        pagedBeneficiaries.map((b) => {
                          const linkedRule = splitRules.find(
                            (r) => r.destinationType === 'beneficiary' && r.destinationId === b.id,
                          );
                          const nextSplit = computeNextSplitLabel(
                            profile?.expectedSalaryDate,
                            linkedRule,
                          );

                          return (
                            <tr
                              key={b.id}
                              onClick={() => setSelectedBeneficiaryId(b.id)}
                              className="hover:bg-slate-50/70 cursor-pointer"
                            >
                              <td className="py-3.5 pl-5 pr-2">
                                <span className="block w-3.5 h-3.5 rounded-[3px] border border-slate-200 bg-white" />
                              </td>
                              <td className="py-3.5 pr-4 font-medium text-slate-900">
                                <div className="flex items-center gap-2.5">
                                  <span className="w-6 h-6 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                                    <Building2 className="w-3.5 h-3.5" />
                                  </span>
                                  <span className="truncate">{b.name}</span>
                                </div>
                              </td>
                              <td className="py-3.5 pr-4 text-slate-700">{b.bankName}</td>
                              <td className="py-3.5 pr-4 font-mono-tabular text-slate-700">
                                {b.maskedAccountNumber}
                              </td>
                              <td className="py-3.5 pr-4">
                                <span className="inline-block px-2.5 py-0.5 rounded-md border border-slate-200 text-[11px] font-medium text-slate-600 bg-white">
                                  {b.category}
                                </span>
                              </td>
                              <td className="py-3.5 pr-4 whitespace-nowrap">
                                {nextSplit === 'Paused' ? (
                                  <span className="text-amber-600 font-medium">Paused</span>
                                ) : nextSplit === 'No rule' ? (
                                  <span className="text-slate-400">No rule</span>
                                ) : (
                                  <span className="text-slate-700 font-medium">{nextSplit}</span>
                                )}
                              </td>
                              <td
                                className="py-3.5 pr-5 text-right"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {confirmDeleteBenId === b.id ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={deletingBenId === b.id}
                                      onClick={async () => {
                                        setDeletingBenId(b.id);
                                        try {
                                          await deleteBeneficiary(b.id);
                                          setConfirmDeleteBenId(null);
                                          await onRefresh();
                                        } finally {
                                          setDeletingBenId(null);
                                        }
                                      }}
                                      className="px-2 py-1 rounded bg-red-600 text-white text-[11px] font-semibold cursor-pointer"
                                    >
                                      Delete
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteBenId(null)}
                                      className="px-2 py-1 rounded border border-slate-200 text-slate-600 text-[11px] cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => setSelectedBeneficiaryId(b.id)}
                                      aria-label={`View ${b.name}`}
                                      className="p-1.5 rounded-lg text-slate-500 hover:text-[#33A7F5] hover:bg-sky-50 cursor-pointer"
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openEditBenModal(b)}
                                      aria-label={`Edit ${b.name}`}
                                      className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteBenId(b.id)}
                                      aria-label={`Delete ${b.name}`}
                                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                <PaginationBar
                  page={safeBenPage}
                  totalPages={benTotalPages}
                  totalItems={filteredBeneficiaries.length}
                  noun="beneficiaries"
                  onPageChange={setBenPage}
                />
              </div>
            )}
          </>
        )}
      </div>

      {/* CREATE / EDIT WALLET MODAL (Page 5) */}
      {walletModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setWalletModalOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="bg-white rounded-2xl max-w-xl w-full shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <WavyModalHeader
              title={editingWallet ? 'Edit Wallet' : 'Create New Wallet'}
              onClose={() => setWalletModalOpen(false)}
            />

            <div className="p-6 space-y-5">
              {walletFormError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {walletFormError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="w-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Wallet Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="w-name"
                    type="text"
                    value={walletName}
                    onChange={(e) => setWalletName(e.target.value)}
                    placeholder="e.g Children school fees"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#33A7F5]"
                  />
                </div>

                <div>
                  <label htmlFor="w-cat" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Select Category
                  </label>
                  <select
                    id="w-cat"
                    value={walletCategory}
                    onChange={(e) => setWalletCategory(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-[#33A7F5]"
                  >
                    {WALLET_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="w-target" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Budget Target Amount (₦)
                  </label>
                  <input
                    id="w-target"
                    type="text"
                    inputMode="decimal"
                    disabled={walletNoTarget}
                    value={walletNoTarget ? '' : walletTargetInput}
                    onChange={(e) => setWalletTargetInput(e.target.value)}
                    placeholder={walletNoTarget ? 'No targeted amount' : 'e.g. 500,000'}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl font-mono-tabular disabled:bg-slate-50 disabled:text-slate-400 focus:outline-none focus:border-[#33A7F5]"
                  />
                  <label className="mt-2 inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={walletNoTarget}
                      onChange={(e) => setWalletNoTarget(e.target.checked)}
                      className="rounded border-slate-300 text-[#33A7F5] focus:ring-[#33A7F5]"
                    />
                    <span>No Targeted Amount</span>
                  </label>
                </div>

                <div>
                  <span className="block text-xs font-medium text-slate-700 mb-1.5">
                    Accent Color
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {WALLET_ACCENT_OPTIONS.map((opt) => {
                      const active = walletAccent === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setWalletAccent(opt.id)}
                          className={`px-3 py-2 rounded-xl border text-xs font-medium flex items-center gap-2 cursor-pointer ${
                            active
                              ? 'border-[#33A7F5] bg-[#F0F9FF] text-slate-900'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          <span className={`w-3 h-3 rounded-full shrink-0 ${opt.swatchClass}`} />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="w-desc" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Description (optional)
                </label>
                <input
                  id="w-desc"
                  type="text"
                  maxLength={300}
                  value={walletDesc}
                  onChange={(e) => setWalletDesc(e.target.value)}
                  placeholder="Purpose or target notes"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#33A7F5]"
                />
              </div>

              {editingWallet && (
                <div className="pt-1 border-t border-slate-100">
                  {editingWallet.balanceKobo === 0 ? (
                    confirmDeleteWallet ? (
                      <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-red-50 border border-red-200">
                        <span className="text-xs text-red-700">
                          Permanently delete this empty wallet?
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteWallet(false)}
                            className="px-3 py-1 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={walletBusy}
                            onClick={() => void handleDeleteCurrentWallet()}
                            className="px-3 py-1 text-xs font-semibold bg-red-600 text-white rounded-lg cursor-pointer"
                          >
                            Confirm Delete
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteWallet(true)}
                        className="text-xs font-medium text-red-600 hover:underline inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Wallet</span>
                      </button>
                    )
                  ) : (
                    <p className="text-[11px] text-slate-500">
                      Move wallet funds back to your Salary Collection Account before deleting.
                    </p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  disabled={walletBusy}
                  onClick={() => void handleSaveWallet(false)}
                  className="py-2.5 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50 cursor-pointer"
                >
                  {walletBusy ? 'Saving...' : 'Save'}
                </button>
                <button
                  type="button"
                  disabled={walletBusy}
                  onClick={() => void handleSaveWallet(true)}
                  className="py-2.5 px-4 rounded-xl bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
                >
                  Create Rule
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MOVE WALLET FUNDS TO SALARY MODAL */}
      {moveModalWallet && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setMoveModalWallet(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <WavyModalHeader
              title="Move Funds to Salary Account"
              onClose={() => setMoveModalWallet(null)}
            />

            <div className="p-6 space-y-4">
              <div className="p-3.5 rounded-xl bg-[#F6FAFE] border border-[#E0F2FE] flex items-center justify-between text-xs">
                <span className="text-slate-600">{moveModalWallet.name} Available</span>
                <span className="font-bold text-slate-900 font-mono-tabular">
                  {formatKoboToNaira(moveModalWallet.balanceKobo, {
                    showDecimals: moveModalWallet.balanceKobo % 100 !== 0,
                  })}
                </span>
              </div>

              {moveError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {moveError}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="move-amt" className="text-xs font-medium text-slate-700">
                    Amount to Move (₦)
                  </label>
                  <button
                    type="button"
                    onClick={() => setMoveAmountInput(String(moveModalWallet.balanceKobo / 100))}
                    className="text-[11px] font-semibold text-[#33A7F5] hover:underline cursor-pointer"
                  >
                    Max
                  </button>
                </div>
                <input
                  id="move-amt"
                  type="text"
                  inputMode="decimal"
                  value={moveAmountInput}
                  onChange={(e) => setMoveAmountInput(e.target.value)}
                  placeholder="e.g. 50,000"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl font-mono-tabular focus:outline-none focus:border-[#33A7F5]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  disabled={moveBusy}
                  onClick={() => setMoveModalWallet(null)}
                  className="py-2.5 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={moveBusy}
                  onClick={() => void handleMoveToSalary()}
                  className="py-2.5 px-4 rounded-xl bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
                >
                  {moveBusy ? 'Moving...' : 'Move to Salary'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ADD / EDIT BENEFICIARY MODAL (Page 2) */}
      {benModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setBenModalOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="bg-white rounded-2xl max-w-xl w-full shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <WavyModalHeader
              title={editingBen ? 'Edit Recipient/Beneficiary' : 'Add Recipient/Beneficiary'}
              onClose={() => setBenModalOpen(false)}
            />

            <div className="p-6 space-y-4">
              {benFormError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {benFormError}
                </div>
              )}

              <div>
                <label htmlFor="ben-bank" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Bank Name <span className="text-red-500">*</span>
                </label>
                <select
                  id="ben-bank"
                  value={benBankCode}
                  onChange={(e) => setBenBankCode(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-[#33A7F5]"
                >
                  {NIGERIAN_BANKS.map((bank) => (
                    <option key={bank.code} value={bank.code}>
                      {bank.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="ben-acct" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Account Number (10 Digits) <span className="text-red-500">*</span>
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="ben-acct"
                      type="text"
                      inputMode="numeric"
                      maxLength={10}
                      value={benAccountNumber}
                      onChange={(e) =>
                        setBenAccountNumber(e.target.value.replace(/\D/g, '').slice(0, 10))
                      }
                      placeholder="0123456789"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl font-mono-tabular focus:outline-none focus:border-[#33A7F5]"
                    />
                    <button
                      type="button"
                      disabled={benLookupBusy}
                      onClick={() => void handleManualLookup()}
                      className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700 shrink-0 cursor-pointer"
                    >
                      {benLookupBusy ? '...' : 'Lookup'}
                    </button>
                  </div>

                  {benAccountName && !benLookupError && (
                    <div className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-medium text-[#16A34A]">
                      <Check className="w-3.5 h-3.5" />
                      <span>
                        {benAccountName}
                        {benLookupProvider ? ` (${benLookupProvider})` : ''}
                      </span>
                    </div>
                  )}
                  {benLookupError && (
                    <p className="mt-1.5 text-[11px] text-amber-700">{benLookupError}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="ben-cat" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Select Category
                  </label>
                  <select
                    id="ben-cat"
                    value={benCategory}
                    onChange={(e) => setBenCategory(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-[#33A7F5]"
                  >
                    {BENEFICIARY_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="ben-holder" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Verified Account Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="ben-holder"
                    type="text"
                    value={benAccountName}
                    onChange={(e) => setBenAccountName(e.target.value)}
                    placeholder="Resolved bank account name"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#33A7F5]"
                  />
                </div>

                <div>
                  <label htmlFor="ben-label" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Recipient Label <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="ben-label"
                    type="text"
                    value={benLabel}
                    onChange={(e) => setBenLabel(e.target.value)}
                    placeholder="e.g. Mom Monthly Support"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#33A7F5]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="ben-narr" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Payment Narration / Reference Note (optional)
                </label>
                <input
                  id="ben-narr"
                  type="text"
                  maxLength={140}
                  value={benNarration}
                  onChange={(e) => setBenNarration(e.target.value)}
                  placeholder="Optional reference sent with disbursement"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#33A7F5]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <button
                  type="button"
                  disabled={benBusy}
                  onClick={() => void handleSaveBeneficiary(false)}
                  className="py-2.5 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50 cursor-pointer"
                >
                  {benBusy ? 'Saving...' : 'Save'}
                </button>
                <button
                  type="button"
                  disabled={benBusy}
                  onClick={() => void handleSaveBeneficiary(true)}
                  className="py-2.5 px-4 rounded-xl bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
                >
                  Create Rule
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TRANSACTION DETAILS MODAL (Page 7 style) */}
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
