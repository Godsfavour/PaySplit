import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  Briefcase,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  Home,
  Plane,
  Search,
  Send,
  Trash2,
  Wallet as WalletIcon,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { formatBpsToPercent, formatKoboToNaira, parseNairaInputToKobo } from '../domain/currency.ts';
import type {
  Beneficiary,
  KycStatus,
  KycVerification,
  SalaryAccount,
  SalaryPayment,
  SplitExecution,
  SplitExecutionItem,
  SplitRule,
  TransactionRecord,
  UserProfile,
  Wallet,
  WalletAccentColor,
} from '../domain/types.ts';
import { sanitizeAvatarUrl } from '../lib/safeUrl.ts';
import {
  adminDeleteBeneficiary,
  adminInitiateSalaryPayIn,
  adminUpdateUserKycStatus,
} from '../services/paysplitService.ts';
import { TransactionDetailsModal } from './TransactionDetailsModal.tsx';

export interface InspectedCustomerWorkspace {
  profile: UserProfile | null;
  kyc: KycVerification | null;
  salaryAccount: SalaryAccount | null;
  wallets: Wallet[];
  beneficiaries: Beneficiary[];
  splitRules: SplitRule[];
  salaryPayments: SalaryPayment[];
  splitExecutions: SplitExecution[];
  splitExecutionItems: SplitExecutionItem[];
  transactions: TransactionRecord[];
}

interface AdminManageUsersViewProps {
  adminUser: User;
  loading: boolean;
  profiles: UserProfile[];
  kycVerifications: KycVerification[];
  salaryAccounts: SalaryAccount[];
  payments: SalaryPayment[];
  selectedUid: string;
  inspectedUser: InspectedCustomerWorkspace | null;
  inspectLoading: boolean;
  initialFilter?: 'all' | 'verified' | 'unverified';
  onNavigateOverview: () => void;
  onInspectUser: (uid: string) => Promise<void>;
  onClearSelectedUser: () => void;
  onRefreshAll: () => Promise<void>;
  onNotify: (message: string) => void;
  onError: (message: string) => void;
}

type DetailTab = 'transactions' | 'split' | 'wallets' | 'beneficiary' | 'profile';

const PAGE_SIZE = 10;

function toDateObj(value: unknown): Date | null {
  if (!value) return null;
  if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate?: () => Date }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate();
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    'seconds' in value &&
    typeof (value as { seconds?: unknown }).seconds === 'number'
  ) {
    return new Date((value as { seconds: number }).seconds * 1000);
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (value instanceof Date) return value;
  return null;
}

function formatDateTime(value: unknown): string {
  const d = toDateObj(value);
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

function formatShortDate(value: unknown): string {
  const d = toDateObj(value);
  if (!d) return '—';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatIsoDate(value: unknown): string {
  const d = toDateObj(value);
  if (!d) return '—';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatOrdinalDayStr(raw?: string): string {
  if (!raw || !raw.trim()) return '—';
  const cleaned = raw.trim();
  const num = Number.parseInt(cleaned, 10);
  if (Number.isNaN(num) || num < 1 || num > 31) return cleaned;
  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  switch (num % 10) {
    case 1:
      return `${num}st`;
    case 2:
      return `${num}nd`;
    case 3:
      return `${num}rd`;
    default:
      return `${num}th`;
  }
}

function computeNextSplitDateLabel(expectedSalaryDate: string | undefined, rule?: SplitRule): string {
  if (!rule) return 'No rule';
  if (rule.status === 'paused') return 'Paused';
  if (!expectedSalaryDate || !expectedSalaryDate.trim()) return 'Scheduled';
  const day = Number.parseInt(expectedSalaryDate.trim(), 10);
  if (Number.isNaN(day) || day < 1 || day > 31) return expectedSalaryDate.trim();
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
  return new Date(y, m, Math.min(day, daysInMonth)).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

function maskPhone(phone?: string): string {
  if (!phone) return 'Not set';
  const clean = phone.trim();
  if (clean.length <= 4) return clean;
  return `${clean.slice(0, 3)} ••• ${clean.slice(-4)}`;
}

function getInitials(firstName?: string, lastName?: string, email?: string): string {
  const f = (firstName ?? '').trim()[0] ?? '';
  const l = (lastName ?? '').trim()[0] ?? '';
  if (f || l) return `${f}${l}`.toUpperCase();
  return (email ?? 'U').slice(0, 2).toUpperCase();
}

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
      return { cardClass: 'bg-[#F2FBF5] border-[#DCFCE7]', iconBg: 'bg-[#16A34A]', Icon };
    case 'orange':
      return { cardClass: 'bg-[#FFF6F2] border-[#FFEDD5]', iconBg: 'bg-[#F97316]', Icon };
    case 'purple':
      return { cardClass: 'bg-[#F8F3FF] border-[#F3E8FF]', iconBg: 'bg-[#7C3AED]', Icon };
    case 'blue':
    default:
      return { cardClass: 'bg-[#F0F9FF] border-[#E0F2FE]', iconBg: 'bg-[#33A7F5]', Icon };
  }
}

function getTxCategoryLabel(tx: TransactionRecord): string {
  switch (tx.category) {
    case 'wallet_allocation':
      return 'Savings';
    case 'wallet_to_salary':
      return 'Moved Back';
    case 'beneficiary_transfer':
      return 'Transfer';
    case 'reversal':
      return 'Reversal';
    case 'salary_received':
      return 'Salary';
    default:
      return tx.category;
  }
}

function getKycBadgeStyle(status: KycStatus): { label: string; badgeClass: string; textClass: string } {
  if (status === 'Approved') {
    return {
      label: 'Verified',
      badgeClass: 'bg-[#ECFDF5] text-[#16A34A]',
      textClass: 'text-[#16A34A]',
    };
  }
  if (status === 'Rejected') {
    return {
      label: 'Rejected',
      badgeClass: 'bg-red-50 text-[#DC2626]',
      textClass: 'text-[#DC2626]',
    };
  }
  return {
    label: status === 'Not Started' ? 'Unverified' : status,
    badgeClass: 'bg-amber-50 text-[#D97706]',
    textClass: 'text-[#D97706]',
  };
}

function getTxStatusPill(status: TransactionRecord['status']) {
  const cls =
    status === 'Successful'
      ? 'bg-[#ECFDF5] text-[#16A34A]'
      : status === 'Pending'
        ? 'bg-amber-50 text-[#D97706]'
        : status === 'Failed'
          ? 'bg-red-50 text-[#DC2626]'
          : 'bg-slate-100 text-slate-600';
  return (
    <span className={`inline-block px-2.5 py-0.5 rounded-md text-[11px] font-medium ${cls}`}>
      {status === 'Successful' ? 'Success' : status}
    </span>
  );
}

function buildPageNumbers(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  if (current > 3) pages.push('ellipsis');
  for (let p = Math.max(2, current - 1); p <= Math.min(total - 1, current + 1); p++) {
    pages.push(p);
  }
  if (current < total - 2) pages.push('ellipsis');
  pages.push(total);
  return pages;
}

function PaginationBar({
  page,
  totalPages,
  shownCount,
  totalItems,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  shownCount: number;
  totalItems: number;
  onPageChange: (nextPage: number) => void;
}) {
  const tokens = buildPageNumbers(page, totalPages);
  return (
    <div className="pt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
      <span>
        Showing {shownCount} of {totalItems} activity entries
      </span>
      {totalItems > 0 && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            aria-label="Previous page"
            className="w-7 h-7 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          {tokens.map((tok, idx) =>
            tok === 'ellipsis' ? (
              <span key={`e-${idx}`} className="px-1.5 text-slate-400">
                ...
              </span>
            ) : (
              <button
                key={tok}
                type="button"
                onClick={() => onPageChange(tok)}
                className={`w-7 h-7 rounded-full text-xs font-medium flex items-center justify-center cursor-pointer ${
                  tok === page
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {tok}
              </button>
            ),
          )}
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            aria-label="Next page"
            className="w-7 h-7 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export function AdminManageUsersView({
  adminUser,
  loading,
  profiles,
  kycVerifications,
  salaryAccounts,
  payments,
  selectedUid,
  inspectedUser,
  inspectLoading,
  initialFilter = 'all',
  onNavigateOverview,
  onInspectUser,
  onClearSelectedUser,
  onRefreshAll,
  onNotify,
  onError,
}: AdminManageUsersViewProps) {
  // Page 6 List state
  const [listSearch, setListSearch] = useState('');
  const [listFilter, setListFilter] = useState<'all' | 'verified' | 'unverified'>(initialFilter);
  const [listPage, setListPage] = useState(1);

  useEffect(() => {
    setListFilter(initialFilter);
    setListPage(1);
  }, [initialFilter]);

  // Detail View state (Pages 1–5)
  const [detailTab, setDetailTab] = useState<DetailTab>('transactions');
  const [txSearch, setTxSearch] = useState('');
  const [txFilter, setTxFilter] = useState<'all' | 'wallet' | 'beneficiary'>('all');
  const [txPage, setTxPage] = useState(1);
  const [selectedTxIds, setSelectedTxIds] = useState<Record<string, boolean>>({});
  const [selectedTx, setSelectedTx] = useState<TransactionRecord | null>(null);

  const [splitSearch, setSplitSearch] = useState('');
  const [splitFilter, setSplitFilter] = useState<'all' | 'active' | 'paused'>('all');
  const [splitPage, setSplitPage] = useState(1);

  const [walletTxSearch, setWalletTxSearch] = useState('');
  const [walletTxFilter, setWalletTxFilter] = useState<'all' | 'in' | 'out'>('all');
  const [walletTxPage, setWalletTxPage] = useState(1);

  const [benSearch, setBenSearch] = useState('');
  const [benFilter, setBenFilter] = useState<'all' | 'active' | 'paused'>('all');
  const [benPage, setBenPage] = useState(1);
  const [inspectBen, setInspectBen] = useState<Beneficiary | null>(null);
  const [confirmDeleteBen, setConfirmDeleteBen] = useState<Beneficiary | null>(null);
  const [deletingBenBusy, setDeletingBenBusy] = useState(false);

  const [copiedSalaryAcct, setCopiedSalaryAcct] = useState(false);
  const [kycActionBusy, setKycActionBusy] = useState<KycStatus | null>(null);

  // Pay Salary Modal state (triggered from Page 6 row or Detail View)
  const [payModalTarget, setPayModalTarget] = useState<{
    profile: UserProfile;
    salaryAccount: SalaryAccount;
    splitRules?: SplitRule[];
  } | null>(null);
  const [payAmountInput, setPayAmountInput] = useState('');
  const [paySubmitting, setPaySubmitting] = useState(false);
  const [payOverrides, setPayOverrides] = useState<
    Record<string, 'Successful' | 'Pending' | 'Failed'>
  >({});

  const kycByUid = useMemo(() => {
    const map = new Map<string, KycVerification>();
    for (const k of kycVerifications) map.set(k.uid, k);
    return map;
  }, [kycVerifications]);

  const salaryAccountByUid = useMemo(() => {
    const map = new Map<string, SalaryAccount>();
    for (const sa of salaryAccounts) map.set(sa.uid, sa);
    return map;
  }, [salaryAccounts]);

  const paymentsStatsByUid = useMemo(() => {
    const now = new Date();
    const curYear = now.getFullYear();
    const curMonth = now.getMonth();
    const map = new Map<string, { totalKobo: number; paidThisMonth: boolean }>();

    for (const pay of payments) {
      if (pay.status === 'Failed') continue;
      const existing = map.get(pay.uid) ?? { totalKobo: 0, paidThisMonth: false };
      existing.totalKobo += pay.amountKobo;
      const d = toDateObj(pay.createdAt);
      if (d && d.getFullYear() === curYear && d.getMonth() === curMonth) {
        existing.paidThisMonth = true;
      }
      map.set(pay.uid, existing);
    }
    return map;
  }, [payments]);

  const verifiedCount = useMemo(
    () => profiles.filter((p) => p.kycStatus === 'Approved').length,
    [profiles],
  );
  const pendingVerificationCount = useMemo(
    () => profiles.filter((p) => p.kycStatus !== 'Approved' && p.kycStatus !== 'Rejected').length,
    [profiles],
  );
  const verificationRatePct = useMemo(() => {
    if (profiles.length === 0) return 0;
    return Math.round((verifiedCount / profiles.length) * 100);
  }, [profiles.length, verifiedCount]);

  // Filtered & paginated master users list (Page 6)
  const filteredEmployees = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    return profiles.filter((p) => {
      if (listFilter === 'verified' && p.kycStatus !== 'Approved') return false;
      if (listFilter === 'unverified' && p.kycStatus === 'Approved') return false;
      if (!q) return true;
      const kyc = kycByUid.get(p.uid);
      const sal = salaryAccountByUid.get(p.uid);
      return (
        `${p.firstName} ${p.lastName}`.toLowerCase().includes(q) ||
        p.email.toLowerCase().includes(q) ||
        p.country.toLowerCase().includes(q) ||
        p.kycStatus.toLowerCase().includes(q) ||
        (kyc?.idType ?? '').toLowerCase().includes(q) ||
        (sal?.bankName ?? '').toLowerCase().includes(q) ||
        (sal?.maskedAccountNumber ?? '').toLowerCase().includes(q)
      );
    });
  }, [profiles, listSearch, listFilter, kycByUid, salaryAccountByUid]);

  const listTotalPages = Math.max(1, Math.ceil(filteredEmployees.length / PAGE_SIZE));
  const safeListPage = Math.min(listPage, listTotalPages);
  const pagedEmployees = filteredEmployees.slice(
    (safeListPage - 1) * PAGE_SIZE,
    safeListPage * PAGE_SIZE,
  );

  // Open Pay Salary modal
  const openPaySalaryModal = (
    targetProfile: UserProfile,
    targetSalaryAccount: SalaryAccount,
    rules?: SplitRule[],
  ) => {
    onError('');
    setPayOverrides({});
    setPayAmountInput(
      targetProfile.expectedMonthlySalaryKobo && targetProfile.expectedMonthlySalaryKobo > 0
        ? String(targetProfile.expectedMonthlySalaryKobo / 100)
        : '',
    );
    setPayModalTarget({
      profile: targetProfile,
      salaryAccount: targetSalaryAccount,
      splitRules: rules,
    });
  };

  const handleConfirmPaySalary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModalTarget) return;
    onError('');
    let amountKobo = 0;
    try {
      amountKobo = parseNairaInputToKobo(payAmountInput);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Invalid Naira amount.');
      return;
    }
    if (amountKobo <= 0) {
      onError('Enter a positive salary amount in NGN.');
      return;
    }

    setPaySubmitting(true);
    try {
      const res = await adminInitiateSalaryPayIn({
        adminUser,
        targetProfile: payModalTarget.profile,
        targetSalaryAccount: payModalTarget.salaryAccount,
        amountKobo,
        transferOutcomeOverrides: payOverrides,
      });
      onNotify(
        `Salary payment (${res.providerReference}) confirmed and split (${res.calculation.status}).`,
      );
      const paidUid = payModalTarget.profile.uid;
      setPayModalTarget(null);
      setPayAmountInput('');
      await onRefreshAll();
      if (selectedUid === paidUid) {
        await onInspectUser(paidUid);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to initiate salary payment.');
    } finally {
      setPaySubmitting(false);
    }
  };

  // Detail View Computed Datasets (Pages 1–5)
  const detailProfile = inspectedUser?.profile ?? null;
  const detailKyc = inspectedUser?.kyc ?? null;
  const detailSalaryAccount = inspectedUser?.salaryAccount ?? null;
  const detailWallets = inspectedUser?.wallets ?? [];
  const detailBeneficiaries = inspectedUser?.beneficiaries ?? [];
  const detailRules = inspectedUser?.splitRules ?? [];
  const detailExecutions = inspectedUser?.splitExecutions ?? [];
  const detailExecItems = inspectedUser?.splitExecutionItems ?? [];
  const detailTransactions = inspectedUser?.transactions ?? [];

  const totalWalletBalanceKobo = useMemo(
    () => detailWallets.reduce((sum, w) => sum + w.balanceKobo, 0),
    [detailWallets],
  );
  const uniqueBeneficiaryCategories = useMemo(
    () => new Set(detailBeneficiaries.map((b) => b.category)).size,
    [detailBeneficiaries],
  );
  const activeRulesCount = useMemo(
    () => detailRules.filter((r) => r.status === 'active').length,
    [detailRules],
  );

  // Page 1: Financial Activity
  const filteredTxs = useMemo(() => {
    const q = txSearch.trim().toLowerCase();
    return detailTransactions.filter((t) => {
      if (txFilter === 'wallet' && t.destinationType !== 'wallet' && t.category !== 'wallet_allocation' && t.category !== 'wallet_to_salary') {
        return false;
      }
      if (txFilter === 'beneficiary' && t.destinationType !== 'beneficiary' && t.category !== 'beneficiary_transfer') {
        return false;
      }
      if (!q) return true;
      return (
        t.reference.toLowerCase().includes(q) ||
        t.destinationName.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.status.toLowerCase().includes(q)
      );
    });
  }, [detailTransactions, txSearch, txFilter]);
  const txTotalPages = Math.max(1, Math.ceil(filteredTxs.length / PAGE_SIZE));
  const safeTxPage = Math.min(txPage, txTotalPages);
  const pagedTxs = filteredTxs.slice((safeTxPage - 1) * PAGE_SIZE, safeTxPage * PAGE_SIZE);

  // Page 2: All Split Rules + Allocated This Month
  const allocatedThisMonthByRule = useMemo(() => {
    const now = new Date();
    const curYear = now.getFullYear();
    const curMonth = now.getMonth();
    const map = new Map<string, number>();
    for (const item of detailExecItems) {
      if (item.status !== 'Successful' && item.status !== 'Pending') continue;
      const d = toDateObj(item.createdAt);
      if (d && d.getFullYear() === curYear && d.getMonth() === curMonth) {
        map.set(item.ruleId, (map.get(item.ruleId) ?? 0) + item.actualKobo);
      }
    }
    return map;
  }, [detailExecItems]);

  const benById = useMemo(() => {
    const map = new Map<string, Beneficiary>();
    for (const b of detailBeneficiaries) map.set(b.id, b);
    return map;
  }, [detailBeneficiaries]);

  const filteredRules = useMemo(() => {
    const q = splitSearch.trim().toLowerCase();
    return detailRules
      .slice()
      .sort((a, b) => a.priority - b.priority)
      .filter((r) => {
        if (splitFilter === 'active' && r.status !== 'active') return false;
        if (splitFilter === 'paused' && r.status !== 'paused') return false;
        if (!q) return true;
        return (
          r.name.toLowerCase().includes(q) ||
          r.destinationName.toLowerCase().includes(q) ||
          r.destinationType.toLowerCase().includes(q)
        );
      });
  }, [detailRules, splitSearch, splitFilter]);
  const splitTotalPages = Math.max(1, Math.ceil(filteredRules.length / PAGE_SIZE));
  const safeSplitPage = Math.min(splitPage, splitTotalPages);
  const pagedRules = filteredRules.slice(
    (safeSplitPage - 1) * PAGE_SIZE,
    safeSplitPage * PAGE_SIZE,
  );

  // Page 3: Wallets + All Wallet Activity
  const walletNameSet = useMemo(() => new Set(detailWallets.map((w) => w.name)), [detailWallets]);
  const allWalletTxs = useMemo(() => {
    return detailTransactions.filter((t) => {
      if (t.category === 'wallet_allocation' || t.category === 'wallet_to_salary') return true;
      if (t.category === 'reversal' && Array.from(walletNameSet).some((n) => t.narration.includes(n))) {
        return true;
      }
      return false;
    });
  }, [detailTransactions, walletNameSet]);

  const filteredWalletTxs = useMemo(() => {
    const q = walletTxSearch.trim().toLowerCase();
    return allWalletTxs.filter((t) => {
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
        t.category.toLowerCase().includes(q)
      );
    });
  }, [allWalletTxs, walletTxSearch, walletTxFilter]);
  const walletTxTotalPages = Math.max(1, Math.ceil(filteredWalletTxs.length / PAGE_SIZE));
  const safeWalletTxPage = Math.min(walletTxPage, walletTxTotalPages);
  const pagedWalletTxs = filteredWalletTxs.slice(
    (safeWalletTxPage - 1) * PAGE_SIZE,
    safeWalletTxPage * PAGE_SIZE,
  );

  // Page 4: Beneficiaries
  const ruleByBenId = useMemo(() => {
    const map = new Map<string, SplitRule>();
    for (const r of detailRules) {
      if (r.destinationType === 'beneficiary') map.set(r.destinationId, r);
    }
    return map;
  }, [detailRules]);

  const filteredBeneficiaries = useMemo(() => {
    const q = benSearch.trim().toLowerCase();
    return detailBeneficiaries.filter((b) => {
      const rule = ruleByBenId.get(b.id);
      if (benFilter === 'active' && rule?.status !== 'active') return false;
      if (benFilter === 'paused' && rule?.status !== 'paused') return false;
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        b.bankName.toLowerCase().includes(q) ||
        b.category.toLowerCase().includes(q) ||
        b.maskedAccountNumber.toLowerCase().includes(q)
      );
    });
  }, [detailBeneficiaries, ruleByBenId, benSearch, benFilter]);
  const benTotalPages = Math.max(1, Math.ceil(filteredBeneficiaries.length / PAGE_SIZE));
  const safeBenPage = Math.min(benPage, benTotalPages);
  const pagedBeneficiaries = filteredBeneficiaries.slice(
    (safeBenPage - 1) * PAGE_SIZE,
    safeBenPage * PAGE_SIZE,
  );

  const handleDeleteBeneficiaryConfirm = async () => {
    if (!confirmDeleteBen || !detailProfile) return;
    setDeletingBenBusy(true);
    onError('');
    try {
      const linkedRule = ruleByBenId.get(confirmDeleteBen.id);
      await adminDeleteBeneficiary(
        adminUser,
        detailProfile.uid,
        confirmDeleteBen,
        linkedRule?.id,
      );
      onNotify(`Removed beneficiary ${confirmDeleteBen.name}.`);
      setConfirmDeleteBen(null);
      await onRefreshAll();
      await onInspectUser(detailProfile.uid);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to delete beneficiary.');
    } finally {
      setDeletingBenBusy(false);
    }
  };

  const handleCopySalaryAccount = async (accountNumber: string) => {
    try {
      await navigator.clipboard.writeText(accountNumber);
      setCopiedSalaryAcct(true);
      setTimeout(() => setCopiedSalaryAcct(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  // RENDER
  return (
    <div className="space-y-5">
      {/* Top Page Title & Breadcrumb */}
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 font-display">Users</h1>
        <nav aria-label="Breadcrumb" className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={onNavigateOverview}
            className="text-[#33A7F5] font-medium hover:underline cursor-pointer"
          >
            Dashboard
          </button>
          <span className="text-slate-400">/</span>
          {selectedUid ? (
            <>
              <button
                type="button"
                onClick={onClearSelectedUser}
                className="text-[#33A7F5] font-medium hover:underline cursor-pointer"
              >
                Manage Users
              </button>
              <span className="text-slate-400">/</span>
              <span className="text-slate-500 font-medium">
                {detailProfile
                  ? `${detailProfile.firstName} ${detailProfile.lastName}`
                  : inspectLoading
                    ? 'Loading...'
                    : selectedUid}
              </span>
            </>
          ) : (
            <span className="text-slate-500 font-medium">Manage Users</span>
          )}
        </nav>
      </div>

      {/* PAGE 6: ALL EMPLOYEE LIST */}
      {!selectedUid ? (
        <div className="space-y-5">
          {/* 3 Soft-Blue KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-[#F6FAFE] border border-slate-100 rounded-2xl p-5 flex flex-col justify-between min-h-[136px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-medium text-slate-600">Total Users</span>
                <button
                  type="button"
                  onClick={() => {
                    setListFilter('all');
                    setListPage(1);
                  }}
                  aria-label="Show all employees"
                  className="text-slate-400 hover:text-slate-900 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <div className="mt-3 text-2xl sm:text-[28px] font-bold text-slate-900 font-mono-tabular">
                {loading ? '—' : profiles.length}
              </div>
              <div className="mt-2 text-xs text-slate-500">Enrolled Employees</div>
            </div>

            <div className="bg-[#F6FAFE] border border-slate-100 rounded-2xl p-5 flex flex-col justify-between min-h-[136px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-medium text-slate-600">
                  Verified Users
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setListFilter('verified');
                    setListPage(1);
                  }}
                  aria-label="Show verified employees"
                  className="text-slate-400 hover:text-slate-900 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <div className="mt-3 text-2xl sm:text-[28px] font-bold text-slate-900 font-mono-tabular">
                {loading ? '—' : verifiedCount}
              </div>
              <div className="mt-2 text-xs text-slate-500 font-mono-tabular">
                {loading ? '—' : `${verificationRatePct}% verification rate`}
              </div>
            </div>

            <div className="bg-[#F6FAFE] border border-slate-100 rounded-2xl p-5 flex flex-col justify-between min-h-[136px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-medium text-slate-600">
                  Pending Verification
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setListFilter('unverified');
                    setListPage(1);
                  }}
                  aria-label="Show pending verifications"
                  className="text-slate-400 hover:text-slate-900 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <div className="mt-3 text-2xl sm:text-[28px] font-bold text-slate-900 font-mono-tabular">
                {loading ? '—' : pendingVerificationCount}
              </div>
              <div className="mt-2 text-xs text-slate-500">Pending compliance ID review</div>
            </div>
          </div>

          {/* Outer Rounded Container -> Inner All Employee Table Card */}
          <div className="rounded-2xl border border-slate-200/80 bg-[#FAFBFD] p-4 sm:p-5">
            <div className="bg-white border border-slate-200/80 rounded-2xl p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm sm:text-base font-semibold text-slate-900">All Employee</h2>

                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative w-52 sm:w-60">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={listSearch}
                      onChange={(e) => {
                        setListSearch(e.target.value);
                        setListPage(1);
                      }}
                      placeholder="Search"
                      aria-label="Search employees"
                      className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                    />
                  </div>

                  <div className="inline-flex p-0.5 rounded-lg bg-slate-100 text-xs font-medium">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'verified', label: 'Verified' },
                        { id: 'unverified', label: 'Unverified' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setListFilter(opt.id);
                          setListPage(1);
                        }}
                        className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer ${
                          listFilter === opt.id
                            ? 'bg-white text-slate-900 shadow-xs font-semibold'
                            : 'text-slate-500 hover:text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="mt-4 rounded-xl border border-slate-200/80 overflow-x-auto bg-white">
                {loading ? (
                  <div className="py-14 text-center text-xs text-slate-500">
                    Loading registered employees...
                  </div>
                ) : pagedEmployees.length === 0 ? (
                  <div className="py-14 px-4 text-center space-y-1.5">
                    <div className="text-sm font-medium text-slate-700">
                      {listSearch.trim() || listFilter !== 'all'
                        ? 'No matching employees found'
                        : 'No enrolled employees yet'}
                    </div>
                    <p className="text-xs text-slate-400">
                      {listSearch.trim() || listFilter !== 'all'
                        ? 'Adjust your search query or verification filter.'
                        : 'Employees will appear here as soon as customer accounts are created.'}
                    </p>
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse text-xs min-w-[960px]">
                    <thead>
                      <tr className="border-b border-slate-100 bg-slate-50/60 text-[11px] font-medium text-slate-500">
                        <th className="py-3 pl-4 pr-3">Employee</th>
                        <th className="py-3 pr-3">Country</th>
                        <th className="py-3 pr-3">Date Joined</th>
                        <th className="py-3 pr-3">KYC Verification</th>
                        <th className="py-3 pr-3">Salary Account</th>
                        <th className="py-3 pr-3">Total Amount paid</th>
                        <th className="py-3 pr-3">Pay date</th>
                        <th className="py-3 pr-3">Salary Amount</th>
                        <th className="py-3 pr-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pagedEmployees.map((p) => {
                        const kyc = kycByUid.get(p.uid);
                        const sal = salaryAccountByUid.get(p.uid);
                        const payStat = paymentsStatsByUid.get(p.uid);
                        const badge = getKycBadgeStyle(p.kycStatus);
                        const canPay =
                          p.kycStatus === 'Approved' &&
                          Boolean(sal) &&
                          (sal?.provisioningStatus === 'Provisioned' ||
                            sal?.provisioningStatus === 'Assessment Demo');

                        return (
                          <tr key={p.uid} className="hover:bg-slate-50/70 transition-colors">
                            <td className="py-3 pl-4 pr-3 max-w-[180px]">
                              <div className="font-medium text-slate-900 truncate">
                                {p.firstName} {p.lastName}
                              </div>
                              <div className="text-[11px] text-slate-400 truncate">{p.email}</div>
                            </td>
                            <td className="py-3 pr-3 text-slate-700 whitespace-nowrap">
                              {p.country || 'Nigeria'}
                            </td>
                            <td className="py-3 pr-3 text-slate-600 whitespace-nowrap">
                              {formatDateTime(p.createdAt)}
                            </td>
                            <td className="py-3 pr-3 whitespace-nowrap">
                              <div className={`font-medium ${badge.textClass}`}>{badge.label}</div>
                              <div className="text-[11px] text-slate-400">
                                {kyc
                                  ? `${kyc.idType}${kyc.livenessStatus === 'Passed' ? ' + Biometrics ID' : ''}`
                                  : 'Not submitted'}
                              </div>
                            </td>
                            <td className="py-3 pr-3 whitespace-nowrap">
                              {sal ? (
                                <>
                                  <div className="font-medium text-slate-800">
                                    {sal.bankName} / PaySplit
                                  </div>
                                  <div className="text-[11px] text-slate-400 font-mono-tabular">
                                    {sal.maskedAccountNumber} NGN
                                  </div>
                                </>
                              ) : (
                                <span className="text-slate-400">Not provisioned</span>
                              )}
                            </td>
                            <td className="py-3 pr-3 font-mono-tabular font-semibold text-slate-900 whitespace-nowrap">
                              {formatKoboToNaira(payStat?.totalKobo ?? 0, {
                                showDecimals: (payStat?.totalKobo ?? 0) % 100 !== 0,
                              })}
                            </td>
                            <td className="py-3 pr-3 text-slate-700 whitespace-nowrap">
                              {formatOrdinalDayStr(p.expectedSalaryDate)}
                            </td>
                            <td className="py-3 pr-3 font-mono-tabular font-semibold text-slate-900 whitespace-nowrap">
                              {p.expectedMonthlySalaryKobo && p.expectedMonthlySalaryKobo > 0
                                ? formatKoboToNaira(p.expectedMonthlySalaryKobo, {
                                    showDecimals: p.expectedMonthlySalaryKobo % 100 !== 0,
                                  })
                                : '—'}
                            </td>
                            <td className="py-3 pr-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-2.5">
                                {canPay && sal ? (
                                  payStat?.paidThisMonth ? (
                                    <button
                                      type="button"
                                      onClick={() => openPaySalaryModal(p, sal)}
                                      title="Paid this month — click to initiate an additional salary pay-in"
                                      className="text-xs font-medium text-[#16A34A] hover:underline cursor-pointer"
                                    >
                                      Paid
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => openPaySalaryModal(p, sal)}
                                      className="px-3.5 py-1.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-white text-xs font-medium cursor-pointer"
                                    >
                                      Pay salary
                                    </button>
                                  )
                                ) : (
                                  <span className="text-[11px] text-slate-400">Pending KYC</span>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDetailTab('transactions');
                                    void onInspectUser(p.uid);
                                  }}
                                  aria-label={`Inspect ${p.firstName} ${p.lastName}`}
                                  className="p-1 rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                                >
                                  <Eye className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              <PaginationBar
                page={safeListPage}
                totalPages={listTotalPages}
                shownCount={pagedEmployees.length}
                totalItems={filteredEmployees.length}
                onPageChange={setListPage}
              />
            </div>
          </div>
        </div>
      ) : inspectLoading ? (
        <div className="rounded-2xl border border-slate-200/80 bg-white py-20 text-center text-sm text-slate-500">
          Loading employee profile and ledger...
        </div>
      ) : detailProfile ? (
        /* PAGES 1–5: INDIVIDUAL EMPLOYEE DETAIL VIEW */
        <div className="space-y-5">
          {/* Profile Header Banner Card */}
          <div className="rounded-2xl bg-[#F8FAFC] border border-slate-200/70 p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0">
              {sanitizeAvatarUrl(detailProfile.photoDataUrl) ? (
                <img
                  src={sanitizeAvatarUrl(detailProfile.photoDataUrl)}
                  alt={`${detailProfile.firstName} ${detailProfile.lastName}`}
                  className="w-14 h-14 rounded-full object-cover border border-slate-200 shrink-0"
                />
              ) : (
                <div className="w-14 h-14 rounded-full bg-[#33A7F5]/15 text-[#0284C7] font-bold text-base flex items-center justify-center shrink-0">
                  {getInitials(
                    detailProfile.firstName,
                    detailProfile.lastName,
                    detailProfile.email,
                  )}
                </div>
              )}

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="text-lg sm:text-2xl font-semibold text-slate-900 truncate">
                    {detailProfile.firstName} {detailProfile.lastName}
                  </h2>
                  <span
                    className={`px-2.5 py-0.5 rounded-md text-[11px] font-medium ${
                      getKycBadgeStyle(detailProfile.kycStatus).badgeClass
                    }`}
                  >
                    {getKycBadgeStyle(detailProfile.kycStatus).label}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                  <span className="text-slate-700 font-medium">{detailProfile.email}</span>
                  <span>Country: {detailProfile.country || 'Nigeria'}</span>
                  <span>Joined: {formatIsoDate(detailProfile.createdAt)}</span>
                </div>
              </div>
            </div>

            {detailProfile.kycStatus === 'Approved' && detailSalaryAccount && (
              <button
                type="button"
                onClick={() =>
                  openPaySalaryModal(detailProfile, detailSalaryAccount, detailRules)
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-white text-xs font-medium cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Pay salary</span>
              </button>
            )}
          </div>

          {/* 4 Soft-Blue KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#F6FAFE] border border-slate-100 rounded-2xl p-5 flex flex-col justify-between min-h-[132px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-medium text-slate-600">
                  Active Wallet
                </span>
                <button
                  type="button"
                  onClick={() => setDetailTab('wallets')}
                  aria-label="Open employee wallets tab"
                  className="text-slate-400 hover:text-slate-900 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <div className="mt-3 text-2xl sm:text-[28px] font-bold text-slate-900 font-mono-tabular">
                {detailWallets.length}
              </div>
              <div className="mt-2 text-xs text-slate-500 font-mono-tabular">
                Cumulative balance: NGN{' '}
                {(totalWalletBalanceKobo / 100).toLocaleString('en-NG', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </div>
            </div>

            <div className="bg-[#F6FAFE] border border-slate-100 rounded-2xl p-5 flex flex-col justify-between min-h-[132px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-medium text-slate-600">
                  Saved Beneficiaries
                </span>
                <button
                  type="button"
                  onClick={() => setDetailTab('beneficiary')}
                  aria-label="Open employee beneficiaries tab"
                  className="text-slate-400 hover:text-slate-900 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <div className="mt-3 text-2xl sm:text-[28px] font-bold text-slate-900 font-mono-tabular">
                {detailBeneficiaries.length}
              </div>
              <div className="mt-2 text-xs text-slate-500">
                Across {uniqueBeneficiaryCategories} categor
                {uniqueBeneficiaryCategories === 1 ? 'y' : 'ies'}
              </div>
            </div>

            <div className="bg-[#F6FAFE] border border-slate-100 rounded-2xl p-5 flex flex-col justify-between min-h-[132px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-medium text-slate-600">
                  Active Split Rule
                </span>
                <button
                  type="button"
                  onClick={() => setDetailTab('split')}
                  aria-label="Open employee split rules tab"
                  className="text-slate-400 hover:text-slate-900 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <div className="mt-3 text-2xl sm:text-[28px] font-bold text-slate-900 font-mono-tabular">
                {activeRulesCount}
              </div>
              <div className="mt-2 text-xs text-slate-500">
                {detailRules.length} total rule{detailRules.length === 1 ? '' : 's'}
              </div>
            </div>

            <div className="bg-[#F6FAFE] border border-slate-100 rounded-2xl p-5 flex flex-col justify-between min-h-[132px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-medium text-slate-600">
                  Expected Salary Date
                </span>
                <button
                  type="button"
                  onClick={() => setDetailTab('profile')}
                  aria-label="Open profile and verification tab"
                  className="text-slate-400 hover:text-slate-900 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <div className="mt-3 text-xl sm:text-[24px] font-bold text-slate-900">
                {detailProfile.expectedSalaryDate
                  ? `${formatOrdinalDayStr(detailProfile.expectedSalaryDate)} of month`
                  : 'Not set'}
              </div>
              <div className="mt-2 text-xs text-slate-500">
                {detailProfile.employerName || 'Payroll schedule'}
              </div>
            </div>
          </div>

          {/* 5 Sub-Tabs Segmented Bar */}
          <div className="inline-flex flex-wrap p-1 bg-slate-100 rounded-xl text-xs font-medium gap-0.5">
            {(
              [
                { id: 'transactions', label: 'Transactions' },
                { id: 'split', label: 'Split' },
                { id: 'wallets', label: 'Wallets' },
                { id: 'beneficiary', label: 'Beneficiary' },
                { id: 'profile', label: 'Profile & Verification' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setDetailTab(tab.id)}
                className={`px-3.5 py-2 rounded-lg transition-colors cursor-pointer ${
                  detailTab === tab.id
                    ? 'bg-white text-slate-900 shadow-xs font-semibold'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* SUB-TAB 1: TRANSACTIONS (Page 1) */}
          {detailTab === 'transactions' && (
            <div className="rounded-2xl border border-slate-200/80 bg-[#FAFBFD] p-4 sm:p-5">
              <div className="bg-white border border-slate-200/80 rounded-2xl p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-sm sm:text-base font-semibold text-slate-900">
                    Financial Activity
                  </h3>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="relative w-48 sm:w-56">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={txSearch}
                        onChange={(e) => {
                          setTxSearch(e.target.value);
                          setTxPage(1);
                        }}
                        placeholder="Search"
                        aria-label="Search financial activity"
                        className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#33A7F5]"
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
                            setTxFilter(opt.id);
                            setTxPage(1);
                          }}
                          className={`px-3 py-1.5 rounded-md cursor-pointer ${
                            txFilter === opt.id
                              ? 'bg-white text-slate-900 shadow-xs font-semibold'
                              : 'text-slate-500 hover:text-slate-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="mt-4 rounded-xl border border-slate-200/80 overflow-x-auto bg-white">
                  {pagedTxs.length === 0 ? (
                    <div className="py-14 text-center text-xs text-slate-500">
                      No financial transactions recorded for this employee yet.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-xs min-w-[780px]">
                      <thead>
                        <tr className="border-b border-slate-100 bg-slate-50/60 text-[11px] font-medium text-slate-500">
                          <th className="py-3 pl-4 pr-2 w-8">
                            <span className="block w-3.5 h-3.5 rounded-[3px] border border-slate-300 bg-white" />
                          </th>
                          <th className="py-3 pr-4">Reference</th>
                          <th className="py-3 pr-4">Destination</th>
                          <th className="py-3 pr-4">Category</th>
                          <th className="py-3 pr-4">Date</th>
                          <th className="py-3 pr-4">Status</th>
                          <th className="py-3 pr-4 text-right">Amount</th>
                          <th className="py-3 pr-4 w-8" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {pagedTxs.map((tx) => {
                          const isCredit = tx.direction === 'credit';
                          const isWallet = tx.destinationType === 'wallet';
                          return (
                            <tr
                              key={tx.id}
                              onClick={() => setSelectedTx(tx)}
                              className="hover:bg-slate-50/70 cursor-pointer"
                            >
                              <td
                                className="py-3 pl-4 pr-2"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="checkbox"
                                  checked={Boolean(selectedTxIds[tx.id])}
                                  onChange={(e) =>
                                    setSelectedTxIds((prev) => ({
                                      ...prev,
                                      [tx.id]: e.target.checked,
                                    }))
                                  }
                                  aria-label={`Select transaction ${tx.reference}`}
                                  className="w-3.5 h-3.5 rounded border-slate-300 text-[#33A7F5]"
                                />
                              </td>
                              <td className="py-3 pr-4 font-mono-tabular font-medium text-slate-700 whitespace-nowrap">
                                {tx.reference}
                              </td>
                              <td className="py-3 pr-4 font-medium text-slate-900">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                                      isCredit
                                        ? 'bg-emerald-50 text-[#16A34A]'
                                        : isWallet
                                          ? 'bg-sky-50 text-[#33A7F5]'
                                          : 'bg-red-50 text-[#EF4444]'
                                    }`}
                                  >
                                    {isCredit ? (
                                      <ArrowDownLeft className="w-3.5 h-3.5" />
                                    ) : (
                                      <ArrowUpRight className="w-3.5 h-3.5" />
                                    )}
                                  </span>
                                  <span className="truncate max-w-[220px]">
                                    {tx.destinationName}
                                  </span>
                                </div>
                              </td>
                              <td className="py-3 pr-4 whitespace-nowrap">
                                <span className="inline-block px-2.5 py-0.5 rounded-md border border-slate-200 text-[11px] font-medium text-slate-600 bg-white">
                                  {getTxCategoryLabel(tx)}
                                </span>
                              </td>
                              <td className="py-3 pr-4 text-slate-600 whitespace-nowrap">
                                {formatDateTime(tx.createdAt)}
                              </td>
                              <td className="py-3 pr-4 whitespace-nowrap">
                                {getTxStatusPill(tx.status)}
                              </td>
                              <td
                                className={`py-3 pr-4 text-right font-mono-tabular font-semibold whitespace-nowrap ${
                                  isCredit
                                    ? 'text-[#16A34A]'
                                    : isWallet
                                      ? 'text-[#33A7F5]'
                                      : 'text-[#EF4444]'
                                }`}
                              >
                                {isCredit ? '' : '-'}
                                {formatKoboToNaira(tx.amountKobo, {
                                  showDecimals: tx.amountKobo % 100 !== 0,
                                })}
                              </td>
                              <td className="py-3 pr-4 text-right text-slate-400">
                                <ChevronRight className="w-4 h-4 inline" />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                <PaginationBar
                  page={safeTxPage}
                  totalPages={txTotalPages}
                  shownCount={pagedTxs.length}
                  totalItems={filteredTxs.length}
                  onPageChange={setTxPage}
                />
              </div>
            </div>
          )}

          {/* SUB-TAB 2: SPLIT RULES (Page 2) */}
          {detailTab === 'split' && (
            <div className="rounded-2xl border border-slate-200/80 bg-[#FAFBFD] p-4 sm:p-5">
              <div className="bg-white border border-slate-200/80 rounded-2xl p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-sm sm:text-base font-semibold text-slate-900">
                    All Split Rules
                  </h3>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="relative w-48 sm:w-56">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={splitSearch}
                        onChange={(e) => {
                          setSplitSearch(e.target.value);
                          setSplitPage(1);
                        }}
                        placeholder="Search"
                        aria-label="Search split rules"
                        className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#33A7F5]"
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
                            setSplitFilter(opt.id);
                            setSplitPage(1);
                          }}
                          className={`px-3 py-1.5 rounded-md cursor-pointer ${
                            splitFilter === opt.id
                              ? 'bg-white text-slate-900 shadow-xs font-semibold'
                              : 'text-slate-500 hover:text-slate-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="mt-4 rounded-xl border border-slate-200/80 overflow-x-auto bg-white">
                  {pagedRules.length === 0 ? (
                    <div className="py-14 text-center text-xs text-slate-500">
                      No split rules configured for this employee yet.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-xs min-w-[700px]">
                      <thead>
                        <tr className="border-b border-slate-100 bg-slate-50/60 text-[11px] font-medium text-slate-500">
                          <th className="py-3 pl-4 pr-2 w-8">
                            <span className="block w-3.5 h-3.5 rounded-[3px] border border-slate-300 bg-white" />
                          </th>
                          <th className="py-3 pr-4">Rule Name</th>
                          <th className="py-3 pr-4">Destination</th>
                          <th className="py-3 pr-4">Method</th>
                          <th className="py-3 pr-4">Date Created</th>
                          <th className="py-3 pr-4 text-right">Allocated This Month</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {pagedRules.map((rule) => {
                          const ben =
                            rule.destinationType === 'beneficiary'
                              ? benById.get(rule.destinationId)
                              : undefined;
                          const destSub =
                            rule.destinationType === 'wallet'
                              ? 'wallet'
                              : ben?.bankName ?? 'bank';
                          const allocatedThisMonth =
                            allocatedThisMonthByRule.get(rule.id) ?? 0;

                          return (
                            <tr key={rule.id} className="hover:bg-slate-50/70">
                              <td className="py-3.5 pl-4 pr-2">
                                <span className="block w-3.5 h-3.5 rounded-[3px] border border-slate-200 bg-white" />
                              </td>
                              <td className="py-3.5 pr-4 font-medium text-slate-900">
                                {rule.name}
                                {rule.status === 'paused' && (
                                  <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-50 text-[#D97706] text-[10px]">
                                    Paused
                                  </span>
                                )}
                              </td>
                              <td className="py-3.5 pr-4 text-slate-700">
                                {rule.destinationName} ({destSub})
                              </td>
                              <td className="py-3.5 pr-4 font-mono-tabular text-slate-800 whitespace-nowrap">
                                {rule.allocationMethod === 'percentage'
                                  ? formatBpsToPercent(rule.allocationValue)
                                  : formatKoboToNaira(rule.allocationValue, {
                                      showDecimals: rule.allocationValue % 100 !== 0,
                                    })}
                              </td>
                              <td className="py-3.5 pr-4 text-slate-600 whitespace-nowrap">
                                {formatDateTime(rule.createdAt)}
                              </td>
                              <td className="py-3.5 pr-4 text-right font-mono-tabular font-semibold text-slate-900 whitespace-nowrap">
                                {formatKoboToNaira(allocatedThisMonth, {
                                  showDecimals: allocatedThisMonth % 100 !== 0,
                                })}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                <PaginationBar
                  page={safeSplitPage}
                  totalPages={splitTotalPages}
                  shownCount={pagedRules.length}
                  totalItems={filteredRules.length}
                  onPageChange={setSplitPage}
                />
              </div>
            </div>
          )}

          {/* SUB-TAB 3: WALLETS (Page 3) */}
          {detailTab === 'wallets' && (
            <div className="rounded-2xl border border-slate-200/80 bg-[#FAFBFD] p-4 sm:p-5 space-y-5">
              {detailWallets.length === 0 ? (
                <div className="bg-white border border-slate-200/80 rounded-2xl py-12 px-6 text-center text-xs text-slate-500">
                  This employee has not created any savings wallets yet.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {detailWallets.map((w) => {
                    const theme = getWalletTheme(w);
                    const Icon = theme.Icon;
                    const pct =
                      w.targetKobo > 0
                        ? Math.min(100, Math.round((w.balanceKobo / w.targetKobo) * 100))
                        : 0;
                    return (
                      <div
                        key={w.id}
                        className={`rounded-2xl border p-5 space-y-4 ${theme.cardClass}`}
                      >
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

                        <div className="pt-1 text-center text-[11px] text-slate-500">
                          Created: {formatShortDate(w.createdAt)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* All Wallet Activity */}
              <div className="bg-white border border-slate-200/80 rounded-2xl p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-sm sm:text-base font-semibold text-slate-900">
                    All Wallet Activity
                  </h3>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="relative w-48 sm:w-56">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={walletTxSearch}
                        onChange={(e) => {
                          setWalletTxSearch(e.target.value);
                          setWalletTxPage(1);
                        }}
                        placeholder="Search"
                        aria-label="Search wallet activity"
                        className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#33A7F5]"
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
                          className={`px-3 py-1.5 rounded-md cursor-pointer ${
                            walletTxFilter === opt.id
                              ? 'bg-white text-slate-900 shadow-xs font-semibold'
                              : 'text-slate-500 hover:text-slate-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="mt-4 rounded-xl border border-slate-200/80 overflow-x-auto bg-white">
                  {pagedWalletTxs.length === 0 ? (
                    <div className="py-12 text-center text-xs text-slate-500">
                      No wallet activity recorded yet.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-xs min-w-[740px]">
                      <thead>
                        <tr className="border-b border-slate-100 bg-slate-50/60 text-[11px] font-medium text-slate-500">
                          <th className="py-3 pl-4 pr-2 w-8">
                            <span className="block w-3.5 h-3.5 rounded-[3px] border border-slate-300 bg-white" />
                          </th>
                          <th className="py-3 pr-4">Reference</th>
                          <th className="py-3 pr-4">Destination</th>
                          <th className="py-3 pr-4">Category</th>
                          <th className="py-3 pr-4">Date</th>
                          <th className="py-3 pr-4">Status</th>
                          <th className="py-3 pr-4 text-right">Amount</th>
                          <th className="py-3 pr-4 w-8" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {pagedWalletTxs.map((tx) => {
                          const isMoneyIn = tx.category === 'wallet_allocation';
                          return (
                            <tr
                              key={tx.id}
                              onClick={() => setSelectedTx(tx)}
                              className="hover:bg-slate-50/70 cursor-pointer"
                            >
                              <td className="py-3 pl-4 pr-2">
                                <span className="block w-3.5 h-3.5 rounded-[3px] border border-slate-200 bg-white" />
                              </td>
                              <td className="py-3 pr-4 font-mono-tabular font-medium text-slate-700 whitespace-nowrap">
                                {tx.reference}
                              </td>
                              <td className="py-3 pr-4 font-medium text-slate-900">
                                {tx.destinationName}
                              </td>
                              <td className="py-3 pr-4">
                                <span className="inline-block px-2.5 py-0.5 rounded-md border border-slate-200 text-[11px] font-medium text-slate-600 bg-white">
                                  {getTxCategoryLabel(tx)}
                                </span>
                              </td>
                              <td className="py-3 pr-4 text-slate-600 whitespace-nowrap">
                                {formatDateTime(tx.createdAt)}
                              </td>
                              <td className="py-3 pr-4">{getTxStatusPill(tx.status)}</td>
                              <td
                                className={`py-3 pr-4 text-right font-mono-tabular font-semibold whitespace-nowrap ${
                                  isMoneyIn ? 'text-[#33A7F5]' : 'text-[#16A34A]'
                                }`}
                              >
                                {isMoneyIn ? '-' : ''}
                                {formatKoboToNaira(tx.amountKobo, {
                                  showDecimals: tx.amountKobo % 100 !== 0,
                                })}
                              </td>
                              <td className="py-3 pr-4 text-right text-slate-400">
                                <ChevronRight className="w-4 h-4 inline" />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                <PaginationBar
                  page={safeWalletTxPage}
                  totalPages={walletTxTotalPages}
                  shownCount={pagedWalletTxs.length}
                  totalItems={filteredWalletTxs.length}
                  onPageChange={setWalletTxPage}
                />
              </div>
            </div>
          )}

          {/* SUB-TAB 4: BENEFICIARY (Page 4) */}
          {detailTab === 'beneficiary' && (
            <div className="rounded-2xl border border-slate-200/80 bg-[#FAFBFD] p-4 sm:p-5">
              <div className="bg-white border border-slate-200/80 rounded-2xl p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-sm sm:text-base font-semibold text-slate-900">
                    All Beneficiary
                  </h3>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="relative w-48 sm:w-56">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={benSearch}
                        onChange={(e) => {
                          setBenSearch(e.target.value);
                          setBenPage(1);
                        }}
                        placeholder="Search"
                        aria-label="Search beneficiaries"
                        className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#33A7F5]"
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
                          className={`px-3 py-1.5 rounded-md cursor-pointer ${
                            benFilter === opt.id
                              ? 'bg-white text-slate-900 shadow-xs font-semibold'
                              : 'text-slate-500 hover:text-slate-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="mt-4 rounded-xl border border-slate-200/80 overflow-x-auto bg-white">
                  {pagedBeneficiaries.length === 0 ? (
                    <div className="py-14 text-center text-xs text-slate-500">
                      No saved beneficiaries for this employee yet.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-xs min-w-[720px]">
                      <thead>
                        <tr className="border-b border-slate-100 bg-slate-50/60 text-[11px] font-medium text-slate-500">
                          <th className="py-3 pl-4 pr-2 w-8">
                            <span className="block w-3.5 h-3.5 rounded-[3px] border border-slate-300 bg-white" />
                          </th>
                          <th className="py-3 pr-4">Recipient / Entity</th>
                          <th className="py-3 pr-4">Bank Name</th>
                          <th className="py-3 pr-4">Account Number</th>
                          <th className="py-3 pr-4">Category</th>
                          <th className="py-3 pr-4">Next split</th>
                          <th className="py-3 pr-4 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {pagedBeneficiaries.map((ben) => {
                          const linkedRule = ruleByBenId.get(ben.id);
                          return (
                            <tr key={ben.id} className="hover:bg-slate-50/70">
                              <td className="py-3.5 pl-4 pr-2">
                                <span className="block w-3.5 h-3.5 rounded-[3px] border border-slate-200 bg-white" />
                              </td>
                              <td className="py-3.5 pr-4 font-medium text-slate-900">
                                {ben.name}
                              </td>
                              <td className="py-3.5 pr-4 text-slate-700">{ben.bankName}</td>
                              <td className="py-3.5 pr-4 font-mono-tabular text-slate-700">
                                {ben.maskedAccountNumber}
                              </td>
                              <td className="py-3.5 pr-4">
                                <span className="inline-block px-2.5 py-0.5 rounded-md border border-slate-200 text-[11px] font-medium text-slate-600 bg-white">
                                  {ben.category}
                                </span>
                              </td>
                              <td className="py-3.5 pr-4 font-medium text-slate-800 whitespace-nowrap">
                                {computeNextSplitDateLabel(
                                  detailProfile.expectedSalaryDate,
                                  linkedRule,
                                )}
                              </td>
                              <td className="py-3.5 pr-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setInspectBen(ben)}
                                    aria-label={`Inspect beneficiary ${ben.name}`}
                                    className="p-1 rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                                  >
                                    <Eye className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteBen(ben)}
                                    aria-label={`Delete beneficiary ${ben.name}`}
                                    className="p-1 rounded-md text-[#EF4444] hover:bg-red-50 cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                <PaginationBar
                  page={safeBenPage}
                  totalPages={benTotalPages}
                  shownCount={pagedBeneficiaries.length}
                  totalItems={filteredBeneficiaries.length}
                  onPageChange={setBenPage}
                />
              </div>
            </div>
          )}

          {/* SUB-TAB 5: PROFILE & VERIFICATION (Page 5) */}
          {detailTab === 'profile' && (
            <div className="rounded-2xl border border-slate-200/80 bg-[#FAFBFD] p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left Column: Account Details + Other Details */}
              <div className="lg:col-span-4 bg-white border border-slate-200/80 rounded-2xl p-4 sm:p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 mb-3">Account Details</h3>
                  <div className="rounded-xl border border-slate-200/80 p-4 space-y-3.5">
                    {detailSalaryAccount ? (
                      <>
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-[11px] text-slate-500">Account Number:</div>
                            <div className="mt-1 text-2xl font-bold tracking-tight text-slate-900 font-mono-tabular">
                              {detailSalaryAccount.accountNumber}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopySalaryAccount(detailSalaryAccount.accountNumber)
                            }
                            aria-label="Copy salary account number"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                          >
                            {copiedSalaryAcct ? (
                              <Check className="w-4 h-4 text-[#16A34A]" />
                            ) : (
                              <Copy className="w-4 h-4" />
                            )}
                          </button>
                        </div>

                        <div>
                          <div className="text-[11px] text-slate-500">Account Name:</div>
                          <div className="mt-0.5 text-xs font-semibold text-slate-900">
                            {detailSalaryAccount.accountName}
                          </div>
                        </div>

                        <div>
                          <div className="text-[11px] text-slate-500">Bank Name:</div>
                          <div className="mt-0.5 text-xs font-semibold text-slate-900">
                            {detailSalaryAccount.bankName} / PaySplit
                          </div>
                        </div>
                      </>
                    ) : (
                      <div className="py-4 text-xs text-slate-500">
                        Salary collection account not provisioned yet.
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-slate-900 mb-3">Other Details</h3>
                  <div className="rounded-xl border border-slate-200/80 p-4 space-y-3 text-xs">
                    <div>
                      <div className="text-[11px] text-slate-500">Salary Amount</div>
                      <div className="mt-0.5 font-semibold text-slate-900 font-mono-tabular">
                        {detailProfile.expectedMonthlySalaryKobo &&
                        detailProfile.expectedMonthlySalaryKobo > 0
                          ? formatKoboToNaira(detailProfile.expectedMonthlySalaryKobo, {
                              showDecimals: detailProfile.expectedMonthlySalaryKobo % 100 !== 0,
                            })
                          : 'Not set'}
                      </div>
                    </div>

                    <div>
                      <div className="text-[11px] text-slate-500">Phone Number:</div>
                      <div className="mt-0.5 font-semibold text-slate-900 font-mono-tabular">
                        {detailProfile.phone
                          ? `${detailProfile.phoneCountryCode ?? ''} ${maskPhone(detailProfile.phone)}`.trim()
                          : 'Not set'}
                      </div>
                    </div>

                    <div>
                      <div className="text-[11px] text-slate-500">Government ID / BVN / NIN:</div>
                      <div className="mt-0.5 font-semibold text-slate-900 font-mono-tabular">
                        {detailKyc?.maskedIdentifier ?? 'Not submitted'}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Column: KYC Verification Checklist */}
              <div className="lg:col-span-8 bg-white border border-slate-200/80 rounded-2xl p-4 sm:p-5 space-y-4">
                <h3 className="text-sm font-semibold text-slate-900">
                  KYC Verification Checklist:
                </h3>

                <div className="space-y-3">
                  {/* Biometric Selfie Row */}
                  <div className="rounded-xl border border-slate-200/80 p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">Biometric Selfie</div>
                      <div className="mt-1 text-xs text-slate-500">
                        Submitted: {detailKyc ? formatIsoDate(detailKyc.createdAt) : 'Not submitted'}
                      </div>
                    </div>
                    <div className="text-right">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-md text-[11px] font-medium ${
                          detailKyc?.livenessStatus === 'Passed'
                            ? 'bg-[#ECFDF5] text-[#16A34A]'
                            : detailKyc?.livenessStatus === 'Failed'
                              ? 'bg-red-50 text-[#DC2626]'
                              : 'bg-amber-50 text-[#D97706]'
                        }`}
                      >
                        {detailKyc?.livenessStatus === 'Passed'
                          ? 'Approved'
                          : detailKyc?.livenessStatus ?? 'Not Started'}
                      </span>
                      {detailKyc?.livenessStatus === 'Passed' && (
                        <div className="mt-1 text-[11px] text-slate-400">
                          by: Automated Liveness AI
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Government ID (BVN / NIN) Row */}
                  <div className="rounded-xl border border-slate-200/80 p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">
                        {detailKyc?.idType ?? 'BVN / NIN'}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        Submitted: {detailKyc ? formatIsoDate(detailKyc.createdAt) : 'Not submitted'}
                      </div>
                    </div>
                    <div className="text-right">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-md text-[11px] font-medium ${
                          detailProfile.kycStatus === 'Approved'
                            ? 'bg-[#ECFDF5] text-[#16A34A]'
                            : detailProfile.kycStatus === 'Rejected'
                              ? 'bg-red-50 text-[#DC2626]'
                              : 'bg-amber-50 text-[#D97706]'
                        }`}
                      >
                        {detailProfile.kycStatus === 'Approved'
                          ? 'Approved'
                          : detailProfile.kycStatus}
                      </span>
                      {detailKyc?.provider && (
                        <div className="mt-1 text-[11px] text-slate-400">
                          via: {detailKyc.provider}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Admin Compliance Actions */}
                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs text-slate-500">Compliance Review Actions</span>
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        'Approved',
                        'Action Required',
                        'Rejected',
                        'Re-verification Required',
                      ] as KycStatus[]
                    ).map((statusOption) => (
                      <button
                        key={statusOption}
                        type="button"
                        disabled={kycActionBusy !== null}
                        onClick={async () => {
                          setKycActionBusy(statusOption);
                          onError('');
                          try {
                            await adminUpdateUserKycStatus(
                              adminUser,
                              detailProfile.uid,
                              statusOption,
                            );
                            onNotify(
                              `Updated ${detailProfile.firstName}'s KYC status to ${statusOption}.`,
                            );
                            await onRefreshAll();
                            await onInspectUser(detailProfile.uid);
                          } catch (err) {
                            onError(
                              err instanceof Error
                                ? err.message
                                : 'Unable to update KYC status.',
                            );
                          } finally {
                            setKycActionBusy(null);
                          }
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer disabled:opacity-50 ${
                          detailProfile.kycStatus === statusOption
                            ? 'border-[#33A7F5] bg-[#EFF8FF] text-[#0284C7]'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {kycActionBusy === statusOption ? 'Saving...' : `Set ${statusOption}`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200/80 bg-white py-16 text-center text-sm text-slate-500">
          Employee record could not be loaded.
        </div>
      )}

      {/* Pay Salary Modal */}
      {payModalTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => !paySubmitting && setPayModalTarget(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-100 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Pay Salary · {payModalTarget.profile.firstName}{' '}
                  {payModalTarget.profile.lastName}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {payModalTarget.salaryAccount.bankName} ·{' '}
                  {payModalTarget.salaryAccount.maskedAccountNumber}
                </p>
              </div>
              <button
                type="button"
                onClick={() => !paySubmitting && setPayModalTarget(null)}
                aria-label="Close pay salary modal"
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmPaySalary} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Gross Salary Amount (NGN)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={payAmountInput}
                  onChange={(e) => setPayAmountInput(e.target.value)}
                  placeholder="Enter salary amount in NGN"
                  required
                  className="w-full px-3.5 py-2.5 text-sm font-mono-tabular border border-slate-200 rounded-xl focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                />
              </div>

              {payModalTarget.splitRules &&
                payModalTarget.splitRules.filter((r) => r.status === 'active').length > 0 && (
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                      Active Split Rules
                    </div>
                    <div className="divide-y divide-slate-100 max-h-44 overflow-y-auto text-xs">
                      {payModalTarget.splitRules
                        .filter((r) => r.status === 'active')
                        .sort((a, b) => a.priority - b.priority)
                        .map((r) => (
                          <div
                            key={r.id}
                            className="px-3.5 py-2 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 truncate">
                                P{r.priority} · {r.name}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {r.destinationName}
                              </div>
                            </div>
                            {r.destinationType === 'beneficiary' ? (
                              <select
                                value={payOverrides[r.id] ?? 'Successful'}
                                onChange={(e) =>
                                  setPayOverrides((prev) => ({
                                    ...prev,
                                    [r.id]: e.target.value as
                                      | 'Successful'
                                      | 'Pending'
                                      | 'Failed',
                                  }))
                                }
                                className="px-2 py-1 border border-slate-200 rounded bg-white text-xs"
                              >
                                <option value="Successful">Successful</option>
                                <option value="Pending">Pending</option>
                                <option value="Failed">Failed</option>
                              </select>
                            ) : (
                              <span className="text-[11px] text-slate-500 shrink-0">
                                Internal Wallet
                              </span>
                            )}
                          </div>
                        ))}
                    </div>
                  </div>
                )}

              <div className="grid grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  disabled={paySubmitting}
                  onClick={() => setPayModalTarget(null)}
                  className="py-2.5 px-4 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={paySubmitting}
                  className="py-2.5 px-4 rounded-xl bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
                >
                  {paySubmitting ? 'Disbursing...' : 'Confirm & Pay Salary'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inspect Beneficiary Modal (Page 4 Eye button) */}
      {inspectBen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setInspectBen(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-100 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Beneficiary Details</h3>
              <button
                type="button"
                onClick={() => setInspectBen(null)}
                aria-label="Close beneficiary details"
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2.5 text-xs border-t border-slate-100 pt-3">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Recipient Label</span>
                <span className="font-semibold text-slate-900">{inspectBen.name}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Account Name</span>
                <span className="font-medium text-slate-900">{inspectBen.accountName}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Bank</span>
                <span className="font-medium text-slate-900">{inspectBen.bankName}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Account Number</span>
                <span className="font-mono-tabular text-slate-900">
                  {inspectBen.maskedAccountNumber}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Category</span>
                <span className="font-medium text-slate-900">{inspectBen.category}</span>
              </div>
              {inspectBen.narration && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Narration</span>
                  <span className="text-slate-700 text-right">{inspectBen.narration}</span>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setInspectBen(null)}
              className="w-full py-2.5 rounded-xl bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Delete Beneficiary Confirmation Modal (Page 4 Trash button) */}
      {confirmDeleteBen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => !deletingBenBusy && setConfirmDeleteBen(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-100 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold text-slate-900">Remove Beneficiary?</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              This removes <span className="font-semibold text-slate-900">{confirmDeleteBen.name}</span>{' '}
              ({confirmDeleteBen.bankName} · {confirmDeleteBen.maskedAccountNumber}) and any attached split rule from this employee account.
            </p>
            <div className="grid grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                disabled={deletingBenBusy}
                onClick={() => setConfirmDeleteBen(null)}
                className="py-2.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingBenBusy}
                onClick={() => void handleDeleteBeneficiaryConfirm()}
                className="py-2.5 rounded-xl bg-[#DC2626] hover:bg-red-700 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
              >
                {deletingBenBusy ? 'Removing...' : 'Remove'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Transaction Details Drawer / Modal */}
      {selectedTx && detailProfile && (
        <TransactionDetailsModal
          uid={detailProfile.uid}
          profile={detailProfile}
          tx={selectedTx}
          executions={detailExecutions}
          executionItems={detailExecItems}
          onClose={() => setSelectedTx(null)}
          onRefresh={async () => {
            await onRefreshAll();
            await onInspectUser(detailProfile.uid);
          }}
        />
      )}
    </div>
  );
}
