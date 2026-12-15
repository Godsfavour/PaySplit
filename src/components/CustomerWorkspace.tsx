import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Bell,
  Briefcase,
  Building2,
  Check,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  FileText,
  Home,
  LayoutDashboard,
  Menu,
  Plane,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Split,
  Upload,
  Wallet as WalletIcon,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { formatKoboToNaira, parseNairaInputToKobo } from '../domain/currency.ts';
import type {
  Beneficiary,
  KycVerification,
  LedgerAccount,
  LedgerEntry,
  NotificationRecord,
  SalaryAccount,
  SalaryPayment,
  SplitExecution,
  SplitExecutionItem,
  SplitRule,
  TransactionRecord,
  UserProfile,
  Wallet,
} from '../domain/types.ts';
import { logOut } from '../lib/firebase.ts';
import { exportStatementPdf } from '../services/exportService.ts';
import {
  loadCustomerWorkspace,
  markNotificationRead,
  processConfirmedSalaryPaymentAndSplit,
  provisionSalaryAccount,
  syncPaystackDvaDeposits,
} from '../services/paysplitService.ts';
import { HistoryAndReceiptsView } from './HistoryAndReceiptsView.tsx';
import { OnboardingKycView } from './OnboardingKycView.tsx';
import { PaysplitLogo } from './PaysplitLogo.tsx';
import { ProfileSettingsView } from './ProfileSettingsView.tsx';
import { SetupChecklistModal, type ChecklistStepNumber } from './SetupChecklistModal.tsx';
import { SplitRulesView } from './SplitRulesView.tsx';
import { TransactionDetailsModal } from './TransactionDetailsModal.tsx';
import { DestinationsView } from './WalletsAndBeneficiaries.tsx';

type CustomerTab =
  | 'dashboard'
  | 'wallets'
  | 'beneficiaries'
  | 'rules'
  | 'history'
  | 'onboarding'
  | 'notifications'
  | 'settings';

interface CustomerWorkspaceProps {
  user: User;
  initialProfile: UserProfile;
  initialTab?: CustomerTab;
}

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good Morning';
  if (hour < 17) return 'Good Afternoon';
  return 'Good Evening';
}

function formatDashNaira(kobo: number, zeroText = '₦0.0'): string {
  if (kobo === 0) return zeroText;
  return formatKoboToNaira(kobo, { showDecimals: kobo % 100 !== 0 });
}

function formatAxisNaira(kobo: number): string {
  if (kobo === 0) return '₦0';
  const absNaira = Math.abs(kobo) / 100;
  const sign = kobo < 0 ? '-' : '';
  if (absNaira >= 1_000_000) {
    const m = absNaira / 1_000_000;
    return `${sign}₦${Number.isInteger(m) ? m : m.toFixed(1)}m`;
  }
  if (absNaira >= 1000) {
    const k = absNaira / 1000;
    return `${sign}₦${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return `${sign}₦${Math.round(absNaira)}`;
}

function toDateFromTimestamp(ts: unknown): Date {
  if (ts && typeof (ts as { toDate?: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate();
  }
  if (typeof ts === 'number' || typeof ts === 'string') {
    return new Date(ts);
  }
  if (ts instanceof Date) {
    return ts;
  }
  return new Date();
}

function computeNextPaydayLabel(expectedDay?: string): string {
  if (!expectedDay || !expectedDay.trim()) return 'Not set';
  const parsedDay = Number.parseInt(expectedDay.trim(), 10);
  if (Number.isNaN(parsedDay) || parsedDay < 1 || parsedDay > 31) {
    return `Day ${expectedDay.trim()}`;
  }
  const now = new Date();
  let targetYear = now.getFullYear();
  let targetMonth = now.getMonth();
  if (now.getDate() > parsedDay) {
    targetMonth += 1;
    if (targetMonth > 11) {
      targetMonth = 0;
      targetYear += 1;
    }
  }
  const daysInMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
  const clampedDay = Math.min(parsedDay, daysInMonth);
  const nextDate = new Date(targetYear, targetMonth, clampedDay);
  return nextDate.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function getWalletCardAppearance(wallet: Wallet) {
  const lower = wallet.category.toLowerCase();
  const accent =
    wallet.accentColor ??
    (lower.includes('vacation') || lower.includes('travel')
      ? 'green'
      : lower.includes('emergency') || lower.includes('health')
        ? 'orange'
        : lower.includes('invest') || lower.includes('wealth') || lower.includes('business')
          ? 'purple'
          : 'blue');

  const Icon =
    accent === 'green'
      ? Plane
      : accent === 'orange'
        ? Activity
        : accent === 'purple'
          ? Briefcase
          : lower.includes('rent') || lower.includes('housing')
            ? Home
            : WalletIcon;

  if (accent === 'green') {
    return {
      cardBg: 'bg-gradient-to-r from-[#ECFDF3] to-[#F4FBF7] border-[#DCFCE7]',
      iconBg: 'bg-[#16A34A]',
      Icon,
    };
  }
  if (accent === 'orange') {
    return {
      cardBg: 'bg-gradient-to-r from-[#FFF6F2] to-[#FFF9F6] border-[#FFEDD5]',
      iconBg: 'bg-[#F97316]',
      Icon,
    };
  }
  if (accent === 'purple') {
    return {
      cardBg: 'bg-gradient-to-r from-[#F8F3FF] to-[#FAF8FF] border-[#F3E8FF]',
      iconBg: 'bg-[#7C3AED]',
      Icon,
    };
  }
  return {
    cardBg: 'bg-gradient-to-r from-[#F0F9FF] to-[#F8FCFF] border-[#E0F2FE]',
    iconBg: 'bg-[#33A7F5]',
    Icon,
  };
}

export function CustomerWorkspace({
  user,
  initialProfile,
  initialTab = 'dashboard',
}: CustomerWorkspaceProps) {
  const [tab, setTab] = useState<CustomerTab>(initialTab);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [activeTopModal, setActiveTopModal] = useState<'profile' | 'checklist' | 'logout' | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [profile, setProfile] = useState<UserProfile>(initialProfile);
  const [kyc, setKyc] = useState<KycVerification | null>(null);
  const [salaryAccount, setSalaryAccount] = useState<SalaryAccount | null>(null);
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([]);
  const [splitRules, setSplitRules] = useState<SplitRule[]>([]);
  const [salaryPayments, setSalaryPayments] = useState<SalaryPayment[]>([]);
  const [splitExecutions, setSplitExecutions] = useState<SplitExecution[]>([]);
  const [splitExecutionItems, setSplitExecutionItems] = useState<SplitExecutionItem[]>([]);
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [, setLedgerAccounts] = useState<LedgerAccount[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntry[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);

  const [preselectedDest, setPreselectedDest] = useState<{
    type: 'wallet' | 'beneficiary';
    id: string;
  } | null>(null);
  const [selectedDashboardTx, setSelectedDashboardTx] = useState<TransactionRecord | null>(null);
  const [selectedDestWalletId, setSelectedDestWalletId] = useState<string | null>(null);
  const [autoOpenCreateWallet, setAutoOpenCreateWallet] = useState(false);
  const [copiedAccount, setCopiedAccount] = useState(false);

  // Dashboard visual states (strictly driven by user interactions & real data)
  const [hideBalance, setHideBalance] = useState(false);
  const [notifSlideIndex, setNotifSlideIndex] = useState(0);
  const [activitySearch, setActivitySearch] = useState('');
  const [activityFilter, setActivityFilter] = useState<'all' | 'wallets' | 'beneficiaries'>('all');
  const [cashFlowMonths, setCashFlowMonths] = useState<6 | 9>(9);
  const [hoveredMonthKey, setHoveredMonthKey] = useState<string | null>(null);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [showSetupChecklistModal, setShowSetupChecklistModal] = useState(false);
  const [checklistInitialStep, setChecklistInitialStep] = useState<ChecklistStepNumber>(1);

  // Sandbox pay-in simulator modal for verified customers
  const [simDepositInput, setSimDepositInput] = useState('600000');
  const [simBusy, setSimBusy] = useState(false);
  const [provisionBusy, setProvisionBusy] = useState(false);
  const [paystackSyncBusy, setPaystackSyncBusy] = useState(false);
  const [paystackSyncFeedback, setPaystackSyncFeedback] = useState<{
    type: 'success' | 'info' | 'error';
    message: string;
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const paystackSyncPromiseRef = useRef<Promise<void> | null>(null);
  const attemptedPaystackRefsRef = useRef<Set<string>>(new Set());
  const salaryPaymentsRef = useRef<SalaryPayment[]>([]);
  const salaryAccountRef = useRef<SalaryAccount | null>(null);

  useEffect(() => {
    salaryPaymentsRef.current = salaryPayments;
  }, [salaryPayments]);

  useEffect(() => {
    salaryAccountRef.current = salaryAccount;
  }, [salaryAccount]);

  const refreshWorkspace = useCallback(async () => {
    setError('');
    try {
      const data = await loadCustomerWorkspace(user.uid);
      if (data.profile) {
        setProfile(data.profile);
      }
      setKyc(data.kyc);
      setSalaryAccount(data.salaryAccount);
      setWallets(data.wallets);
      setBeneficiaries(data.beneficiaries);
      setSplitRules(data.splitRules);
      setSalaryPayments(data.salaryPayments);
      setSplitExecutions(data.splitExecutions);
      setSplitExecutionItems(data.splitExecutionItems);
      setTransactions(data.transactions);
      setLedgerAccounts(data.ledgerAccounts);
      setLedgerEntries(data.ledgerEntries);
      setNotifications(data.notifications);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load workspace data.');
    } finally {
      setLoading(false);
    }
  }, [user.uid]);

  useEffect(() => {
    void refreshWorkspace();
  }, [refreshWorkspace]);

  const syncIncomingPaystackDeposits = useCallback(
    async (manual = false) => {
      const activeAccount = salaryAccountRef.current;
      if (!activeAccount || activeAccount.provider !== 'paystack_dva') return;

      if (paystackSyncPromiseRef.current) {
        if (!manual) return;
        await paystackSyncPromiseRef.current.catch(() => {});
      }

      if (manual) {
        setPaystackSyncBusy(true);
        setPaystackSyncFeedback(null);
      }

      const run = (async () => {
        try {
          const deposits = await syncPaystackDvaDeposits({
            accountNumber: activeAccount.accountNumber,
            providerReference: activeAccount.providerReference,
            triggerRequery: manual,
          });
          const existingRefs = new Set<string>();
          for (const p of salaryPaymentsRef.current) {
            if (p.reference) existingRefs.add(p.reference);
            if (p.idempotencyKey?.startsWith('psk_dva_')) {
              existingRefs.add(p.idempotencyKey.slice('psk_dva_'.length));
            }
          }

          let syncedCount = 0;
          let syncedTotalKobo = 0;
          for (const dep of deposits) {
            if (existingRefs.has(dep.reference) || attemptedPaystackRefsRef.current.has(dep.reference)) {
              continue;
            }
            attemptedPaystackRefsRef.current.add(dep.reference);
            try {
              await processConfirmedSalaryPaymentAndSplit({
                targetUid: user.uid,
                initiatedBy: 'user',
                initiatedByUid: user.uid,
                amountKobo: dep.amountKobo,
                provider: 'paystack_sandbox',
                providerReference: dep.reference,
                idempotencyKey: `psk_dva_${dep.reference}`,
              });
              syncedCount += 1;
              syncedTotalKobo += dep.amountKobo;
            } catch (err) {
              if (err instanceof Error && err.message.includes('Duplicate salary payment')) {
                continue;
              }
              attemptedPaystackRefsRef.current.delete(dep.reference);
              throw err;
            }
          }

          if (syncedCount > 0) {
            await refreshWorkspace();
            setPaystackSyncFeedback({
              type: 'success',
              message: `Synced ${syncedCount} deposit${syncedCount === 1 ? '' : 's'} (${formatKoboToNaira(syncedTotalKobo)}) and ran active split rules.`,
            });
          } else if (manual) {
            setPaystackSyncFeedback({
              type: 'info',
              message:
                deposits.length > 0
                  ? `Up to date — all ${deposits.length} Paystack transfer(s) to ${activeAccount.accountNumber} are already recorded.`
                  : `No settled Paystack transfers found for ${activeAccount.accountNumber} yet.`,
            });
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Unable to sync Paystack deposits.';
          setError(message);
          if (manual) {
            setPaystackSyncFeedback({ type: 'error', message });
          }
        } finally {
          paystackSyncPromiseRef.current = null;
          if (manual) setPaystackSyncBusy(false);
        }
      })();

      paystackSyncPromiseRef.current = run;
      await run;
    },
    [user.uid, refreshWorkspace],
  );

  const syncFnRef = useRef(syncIncomingPaystackDeposits);
  useEffect(() => {
    syncFnRef.current = syncIncomingPaystackDeposits;
  }, [syncIncomingPaystackDeposits]);

  const paystackDvaProvider = salaryAccount?.provider;
  const paystackDvaNumber = salaryAccount?.accountNumber;
  const paystackDvaRef = salaryAccount?.providerReference;

  useEffect(() => {
    if (loading || paystackDvaProvider !== 'paystack_dva' || !paystackDvaNumber) return;

    void syncFnRef.current(false);

    const intervalId = window.setInterval(() => {
      void syncFnRef.current(false);
    }, 15_000);

    const handleFocus = () => {
      void syncFnRef.current(false);
    };
    window.addEventListener('focus', handleFocus);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleFocus);
    };
  }, [loading, paystackDvaProvider, paystackDvaNumber, paystackDvaRef]);

  useEffect(() => {
    if (!activeTopModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveTopModal(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTopModal]);

  const totalWalletBalanceKobo = useMemo(
    () => wallets.reduce((sum, w) => sum + w.balanceKobo, 0),
    [wallets],
  );
  const unreadNotifications = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications],
  );
  const activeRules = useMemo(
    () => splitRules.filter((r) => r.status === 'active'),
    [splitRules],
  );
  const onboardingStatus = useMemo(() => {
    const signupDone = true;
    const kycDone = profile.kycStatus === 'Approved';
    const incomeDone = Boolean(
      profile.employerName?.trim() ||
        (profile.expectedMonthlySalaryKobo ?? 0) > 0 ||
        profile.expectedSalaryDate?.trim(),
    );
    const walletDone = wallets.length > 0;
    const recipientDone = beneficiaries.length > 0;
    const rulesDone = splitRules.length > 0;
    const completedChecklistLevels =
      (incomeDone ? 1 : 0) +
      (walletDone ? 1 : 0) +
      (recipientDone ? 1 : 0) +
      (rulesDone ? 1 : 0);
    const firstIncompleteChecklistStep: ChecklistStepNumber = !incomeDone
      ? 1
      : !walletDone
        ? 2
        : !recipientDone
          ? 3
          : 4;
    const setupDone = rulesDone || Boolean(profile.onboardingCompleted);
    const completedCount = (signupDone ? 1 : 0) + (kycDone ? 1 : 0) + (setupDone ? 1 : 0);
    const completionPct =
      kycDone && setupDone
        ? 100
        : (signupDone ? 20 : 0) +
          (kycDone ? 40 : 0) +
          completedChecklistLevels * 10;

    return {
      signupDone,
      kycDone,
      incomeDone,
      walletDone,
      recipientDone,
      rulesDone,
      completedChecklistLevels,
      firstIncompleteChecklistStep,
      setupDone,
      completedCount,
      completionPct,
      needsOnboarding: !kycDone || !setupDone,
    };
  }, [
    profile.kycStatus,
    profile.employerName,
    profile.expectedMonthlySalaryKobo,
    profile.expectedSalaryDate,
    profile.onboardingCompleted,
    wallets.length,
    beneficiaries.length,
    splitRules.length,
  ]);

  // Real allocation breakdown (wallets vs beneficiaries) from recorded transactions
  const { walletAllocatedKobo, beneficiaryAllocatedKobo } = useMemo(() => {
    let walletTotal = 0;
    let beneficiaryTotal = 0;
    for (const tx of transactions) {
      if (tx.status !== 'Successful') continue;
      if (tx.category === 'wallet_allocation') {
        walletTotal += tx.amountKobo;
      } else if (tx.category === 'beneficiary_transfer') {
        beneficiaryTotal += tx.amountKobo;
      }
    }
    return { walletAllocatedKobo: walletTotal, beneficiaryAllocatedKobo: beneficiaryTotal };
  }, [transactions]);

  // Real cash flow grouped by month from transactions (no fake/demo data)
  const monthlyCashFlow = useMemo(() => {
    const bucketMap = new Map<
      string,
      { key: string; label: string; walletKobo: number; beneficiaryKobo: number; salaryKobo: number }
    >();

    const now = new Date();
    const monthKeys: Array<{ key: string; label: string }> = [];
    for (let offset = cashFlowMonths - 1; offset >= 0; offset -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - offset, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
      monthKeys.push({ key, label });
      bucketMap.set(key, { key, label, walletKobo: 0, beneficiaryKobo: 0, salaryKobo: 0 });
    }

    for (const tx of transactions) {
      if (tx.status !== 'Successful') continue;
      const d = toDateFromTimestamp(tx.createdAt);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const entry = bucketMap.get(key);
      if (!entry) continue;
      if (tx.category === 'wallet_allocation') {
        entry.walletKobo += tx.amountKobo;
      } else if (tx.category === 'beneficiary_transfer') {
        entry.beneficiaryKobo += tx.amountKobo;
      } else if (tx.category === 'salary_received') {
        entry.salaryKobo += tx.amountKobo;
      }
    }

    const buckets = monthKeys.map((m) => bucketMap.get(m.key)!);
    const maxMag = buckets.reduce(
      (max, b) => Math.max(max, b.walletKobo, b.beneficiaryKobo),
      0,
    );
    const hasData = transactions.some(
      (t) =>
        t.status === 'Successful' &&
        (t.category === 'wallet_allocation' || t.category === 'beneficiary_transfer'),
    );
    const totalPeriodFlowKobo = buckets.reduce(
      (sum, b) => sum + b.walletKobo + b.beneficiaryKobo,
      0,
    );
    return { buckets, maxMag, hasData, totalPeriodFlowKobo };
  }, [transactions, cashFlowMonths]);

  // Salary allocation percentage relative to confirmed salary received
  const allocationRatePct = useMemo(() => {
    const received = salaryAccount?.totalReceivedKobo ?? 0;
    const allocated = salaryAccount?.totalAllocatedKobo ?? 0;
    if (received <= 0) return null;
    return Math.min(100, Math.round((allocated / received) * 100));
  }, [salaryAccount]);

  // Salary Partition Donut segments (driven purely by real salaryAccount & split totals)
  const partitionArc = useMemo(() => {
    const received = salaryAccount?.totalReceivedKobo ?? 0;
    const balance = salaryAccount?.balanceKobo ?? 0;
    const totalMovement = walletAllocatedKobo + beneficiaryAllocatedKobo + balance;
    if (received <= 0 || totalMovement <= 0) {
      return {
        hasData: false,
        remainingPct: 0,
        walletDash: 0,
        beneficiaryDash: 0,
        beneficiaryOffset: 0,
      };
    }
    const circumference = 2 * Math.PI * 52; // r = 52 -> ~326.73
    const walletFrac = walletAllocatedKobo / totalMovement;
    const beneficiaryFrac = beneficiaryAllocatedKobo / totalMovement;
    const remainingPct = Math.max(0, Math.round((balance / totalMovement) * 100));
    const walletDash = Math.max(0, walletFrac * circumference);
    const beneficiaryDash = Math.max(0, beneficiaryFrac * circumference);
    return {
      hasData: true,
      remainingPct,
      circumference,
      walletDash,
      beneficiaryDash,
      beneficiaryOffset: -walletDash,
    };
  }, [salaryAccount, walletAllocatedKobo, beneficiaryAllocatedKobo]);

  // Recent Activity & Splits filtered list
  const filteredTransactions = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    return transactions.filter((t) => {
      if (activityFilter === 'wallets' && t.category !== 'wallet_allocation') return false;
      if (activityFilter === 'beneficiaries' && t.category !== 'beneficiary_transfer') return false;
      if (!q) return true;
      return (
        t.destinationName.toLowerCase().includes(q) ||
        t.reference.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q)
      );
    });
  }, [transactions, activityFilter, activitySearch]);

  const recentNotifications = notifications.slice(0, 3);
  const currentNotif = recentNotifications[notifSlideIndex % Math.max(1, recentNotifications.length)];

  async function handleCopyAccount() {
    if (!salaryAccount) return;
    await navigator.clipboard.writeText(salaryAccount.accountNumber);
    setCopiedAccount(true);
    setTimeout(() => setCopiedAccount(false), 2000);
  }

  async function handleSandboxDeposit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    let amountKobo = 0;
    try {
      amountKobo = parseNairaInputToKobo(simDepositInput);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid Naira amount.');
      return;
    }
    if (amountKobo <= 0) {
      setError('Enter a positive salary amount.');
      return;
    }
    setSimBusy(true);
    try {
      const ref = `SBX_SAL_${Date.now().toString(36).toUpperCase()}`;
      await processConfirmedSalaryPaymentAndSplit({
        targetUid: user.uid,
        initiatedBy: 'user',
        initiatedByUid: user.uid,
        amountKobo,
        provider: 'assessment_demo',
        providerReference: ref,
        idempotencyKey: `usr_${user.uid.slice(0, 8)}_${Date.now()}`,
      });
      await refreshWorkspace();
      setShowAccountModal(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deposit simulation failed.');
    } finally {
      setSimBusy(false);
    }
  }

  const topNavItems: Array<{
    id: CustomerTab;
    label: string;
    isActive: boolean;
    icon: typeof LayoutDashboard;
  }> = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      isActive: tab === 'dashboard',
      icon: LayoutDashboard,
    },
    {
      id: 'history',
      label: 'Transactions',
      isActive: tab === 'history',
      icon: FileText,
    },
    {
      id: 'wallets',
      label: 'Destination',
      isActive: tab === 'wallets' || tab === 'beneficiaries',
      icon: WalletIcon,
    },
    {
      id: 'rules',
      label: 'Split Rules',
      isActive: tab === 'rules',
      icon: Split,
    },
  ];

  const userInitials = `${profile.firstName?.[0] ?? ''}${profile.lastName?.[0] ?? ''}`.toUpperCase() || 'U';
  const nextPaydayLabel = computeNextPaydayLabel(profile.expectedSalaryDate);
  const fundStatusReady = Boolean(salaryAccount && salaryAccount.balanceKobo > 0 && activeRules.length > 0);

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      {/* Figma Full-Desktop Top Navigation Bar */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          {/* Left: Paysplit Brand Logo */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="md:hidden p-1.5 rounded-lg border border-slate-200 text-slate-700 cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setTab('dashboard')}
              className="cursor-pointer"
            >
              <PaysplitLogo darkText />
            </button>
          </div>

          {/* Center: Desktop Primary Navigation Tabs */}
          <nav className="hidden md:flex items-center gap-8 h-full">
            {topNavItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSelectedDestWalletId(null);
                  setAutoOpenCreateWallet(false);
                  setTab(item.id);
                }}
                className={`h-full inline-flex items-center text-sm transition-colors border-b-2 whitespace-nowrap shrink-0 cursor-pointer ${
                  item.isActive
                    ? 'border-[#33A7F5] text-slate-900 font-semibold'
                    : 'border-transparent text-slate-500 hover:text-slate-900 font-medium'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Right: Search, Bell, and User Profile Pill */}
          <div className="flex items-center gap-2.5 shrink-0 relative">
            <button
              type="button"
              onClick={() => {
                if (tab !== 'dashboard') {
                  setTab('dashboard');
                }
                setTimeout(() => {
                  searchInputRef.current?.focus();
                  searchInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }, 80);
              }}
              aria-label="Search activity and splits"
              className="w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center cursor-pointer"
            >
              <Search className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setTab('notifications')}
              aria-label="Notifications"
              className="relative w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {unreadNotifications > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#33A7F5]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTopModal('profile')}
              aria-label="Open account profile modal"
              className="inline-flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer"
            >
              {profile.photoDataUrl || user.photoURL ? (
                <img
                  src={profile.photoDataUrl || user.photoURL || ''}
                  alt={profile.firstName}
                  className="w-6 h-6 rounded-full object-cover shrink-0"
                />
              ) : (
                <span className="w-6 h-6 rounded-full bg-[#33A7F5]/15 text-[#0284C7] text-[11px] font-bold flex items-center justify-center shrink-0">
                  {userInitials}
                </span>
              )}
              <span className="hidden sm:inline text-xs font-semibold text-slate-800 max-w-[96px] truncate">
                {profile.firstName}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative z-50 w-68 bg-white h-full border-r border-slate-200 flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <PaysplitLogo darkText />
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-1 cursor-pointer"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {[
                { id: 'dashboard' as CustomerTab, label: 'Dashboard', icon: LayoutDashboard },
                { id: 'history' as CustomerTab, label: 'Transactions', icon: FileText },
                { id: 'wallets' as CustomerTab, label: 'Destination · Wallets', icon: WalletIcon },
                { id: 'beneficiaries' as CustomerTab, label: 'Destination · Beneficiaries', icon: Building2 },
                { id: 'rules' as CustomerTab, label: 'Split Rules', icon: Split },
                {
                  id: 'notifications' as CustomerTab,
                  label: `Notifications${unreadNotifications > 0 ? ` (${unreadNotifications})` : ''}`,
                  icon: Bell,
                },
                { id: 'onboarding' as CustomerTab, label: 'Onboarding & KYC', icon: Shield },
                { id: 'settings' as CustomerTab, label: 'Profile & Settings', icon: Settings },
              ].map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedDestWalletId(null);
                      setAutoOpenCreateWallet(false);
                      setTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg cursor-pointer ${
                      active ? 'bg-sky-50 text-[#0284C7]' : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200 space-y-2">
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  setActiveTopModal('logout');
                }}
                className="w-full py-2 px-3 text-xs font-medium text-red-600 text-left cursor-pointer"
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      {loading ? (
        <div className="max-w-[1320px] w-full mx-auto p-6 space-y-6">
          <div className="h-52 rounded-2xl bg-slate-900/90 animate-pulse" />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
            ))}
          </div>
        </div>
      ) : tab === 'dashboard' ? (
        <div className="flex-1 flex flex-col">
          {/* Dark Obsidian-Teal Dashboard Header Banner (matches Figma exactly) */}
          <section
            className="text-white border-b border-white/10"
            style={{
              backgroundImage: [
                'radial-gradient(58% 85% at 52% 45%, rgba(51, 167, 245, 0.20) 0%, rgba(51, 167, 245, 0.06) 74.9%, rgba(51, 167, 245, 0) 100%)',
                'linear-gradient(180deg, #000000 0%, #121212 100%)',
              ].join(', '),
            }}
          >
            <div className="max-w-[1320px] mx-auto px-4 sm:px-8 py-7 sm:py-9 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              {/* Left: Greeting & Date */}
              <div>
                <h1 className="text-2xl sm:text-3xl font-medium tracking-tight font-display">
                  {getTimeGreeting()}, {profile.firstName}!
                </h1>
                <p className="mt-1.5 text-xs sm:text-sm text-slate-400">
                  {new Date().toLocaleDateString('en-US', {
                    weekday: 'long',
                    month: 'long',
                    day: 'numeric',
                    year: 'numeric',
                  })}
                </p>
              </div>

              {/* Center: Floating Notification Glass Card with subtle tilted ghost cards behind */}
              <div className="relative w-full lg:w-[360px]">
                <div
                  aria-hidden="true"
                  className="hidden sm:block pointer-events-none absolute inset-y-2 left-10 -right-7 rounded-2xl border border-white/10 bg-white/[0.025] backdrop-blur-sm rotate-[3deg] opacity-65"
                />
                <div
                  aria-hidden="true"
                  className="hidden sm:block pointer-events-none absolute inset-y-3 left-16 -right-11 rounded-2xl border border-white/5 bg-white/[0.015] backdrop-blur-xs rotate-[6deg] opacity-40"
                />

                <div className="relative z-10 w-full rounded-2xl border border-white/12 bg-white/[0.05] backdrop-blur-md p-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 text-slate-300 font-medium">
                      <Bell className="w-3.5 h-3.5 text-slate-300" />
                      Notification
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (!currentNotif && onboardingStatus.needsOnboarding) {
                          setActiveTopModal('checklist');
                        } else {
                          setTab('notifications');
                        }
                      }}
                      className="inline-flex items-center gap-0.5 text-[#33A7F5] hover:text-sky-300 font-medium cursor-pointer"
                    >
                      View <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <p className="mt-3 text-xs sm:text-sm text-slate-100 leading-relaxed min-h-[42px]">
                    {currentNotif
                      ? currentNotif.message
                      : onboardingStatus.needsOnboarding
                        ? 'Welcome to Paysplit! Your next step is to complete onboarding to unlock splitting and get a dedicated account number.'
                        : 'No notifications yet. Salary deposit alerts and split execution updates will appear here.'}
                  </p>

                  <div className="mt-3 flex items-center justify-center gap-1.5">
                    {(recentNotifications.length > 0 ? recentNotifications : [null]).map((n, idx) => (
                      <button
                        key={n ? n.id : idx}
                        type="button"
                        onClick={() => setNotifSlideIndex(idx)}
                        aria-label={`Notification ${idx + 1}`}
                        className={`h-1 rounded-full transition-all cursor-pointer ${
                          idx === notifSlideIndex % Math.max(1, recentNotifications.length)
                            ? 'w-5 bg-[#33A7F5]'
                            : 'w-2 bg-white/25'
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              {/* Right: Export & + Create Wallet */}
              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (transactions.length > 0) {
                      void exportStatementPdf(profile, transactions);
                    } else {
                      setTab('history');
                    }
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-white/15 bg-white/[0.05] hover:bg-white/10 text-xs sm:text-sm font-medium text-white whitespace-nowrap cursor-pointer"
                >
                  <span>Export</span>
                  <Upload className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDestWalletId(null);
                    setAutoOpenCreateWallet(true);
                    setTab('wallets');
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs sm:text-sm font-semibold text-white whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Create Wallet</span>
                </button>
              </div>
            </div>
          </section>

          {/* Complete Onboarding Banner (Page 2 empty/unverified state) */}
          {onboardingStatus.needsOnboarding && (
            <section className="bg-white">
              <div className="max-w-[1320px] mx-auto px-4 sm:px-8 pt-6">
                <div className="rounded-2xl border border-[#C7E6FD] bg-gradient-to-r from-[#EFF8FF] via-[#F9FCFF] to-[#EFF8FF] px-5 sm:px-7 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start sm:items-center gap-4">
                    <div className="w-10 h-10 rounded-full bg-[#DCEEFF] text-[#33A7F5] flex items-center justify-center shrink-0">
                      <FileText className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-slate-900">Complete Onboarding</div>
                      <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                        Verify your account to unlock splitting and get a dedicated account number
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTopModal('checklist')}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs sm:text-sm font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>Complete Onboarding</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* Balance & 3 KPI Cards White Band */}
          <section className="bg-white border-b border-slate-200/80">
            <div className="max-w-[1320px] mx-auto px-4 sm:px-8 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
              {/* Left Unboxed Salary Account Balance */}
              <div className="lg:col-span-4 space-y-2">
                <div className="text-sm text-slate-600">Salary Account Balance</div>
                <div className="flex items-center gap-3">
                  <div className="text-3xl sm:text-[34px] font-bold tracking-tight text-slate-900 font-mono-tabular">
                    {hideBalance
                      ? '₦••••••'
                      : formatDashNaira(salaryAccount?.balanceKobo ?? 0, '₦0.00')}
                  </div>
                  <button
                    type="button"
                    onClick={() => setHideBalance((v) => !v)}
                    aria-label={hideBalance ? 'Show balance' : 'Hide balance'}
                    className="w-7 h-7 rounded-full border border-slate-200 text-slate-500 hover:text-slate-900 flex items-center justify-center cursor-pointer"
                  >
                    {hideBalance ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>

                {salaryAccount ? (
                  <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
                    <span className="font-mono-tabular">
                      {salaryAccount.maskedAccountNumber} {salaryAccount.accountName}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowAccountModal(true)}
                      className="text-[#33A7F5] font-medium hover:underline cursor-pointer"
                    >
                      View Account Details
                    </button>
                  </div>
                ) : (
                  <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
                    <span>No dedicated account yet</span>
                    <button
                      type="button"
                      onClick={() => setTab('onboarding')}
                      className="text-[#33A7F5] font-medium hover:underline cursor-pointer"
                    >
                      Complete onboarding
                    </button>
                  </div>
                )}
              </div>

              {/* Right 3 Soft-Blue KPI Cards */}
              <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-3 gap-4">
                {/* Split Allocation */}
                <div className="bg-[#F6FAFE] border border-slate-100 rounded-2xl p-5 flex flex-col justify-between">
                  <div className="flex items-center justify-between">
                    <span className="text-xs sm:text-sm font-medium text-slate-600">Split Allocation</span>
                    <button
                      type="button"
                      onClick={() => setTab('rules')}
                      aria-label="Open split rules"
                      className="text-slate-400 hover:text-slate-800 cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="mt-4 text-2xl font-bold text-slate-900 font-mono-tabular">
                    {formatDashNaira(salaryAccount?.totalAllocatedKobo ?? 0, '₦0.0')}
                  </div>
                  <div className="mt-3 flex items-center justify-between text-[11px]">
                    <span className="text-slate-500">
                      {activeRules.length === 0
                        ? 'No set rule'
                        : `${activeRules.length} Split${activeRules.length === 1 ? '' : 's'} running`}
                    </span>
                    <span className="text-[#16A34A] font-medium">
                      {allocationRatePct !== null ? `↑ ${allocationRatePct}% of Salary` : '↑ -'}
                    </span>
                  </div>
                </div>

                {/* Total in Wallets */}
                <div className="bg-[#F6FAFE] border border-slate-100 rounded-2xl p-5 flex flex-col justify-between">
                  <div className="flex items-center justify-between">
                    <span className="text-xs sm:text-sm font-medium text-slate-600">Total in Wallets</span>
                    <button
                      type="button"
                      onClick={() => setTab('wallets')}
                      aria-label="Open wallets"
                      className="text-slate-400 hover:text-slate-800 cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="mt-4 text-2xl font-bold text-slate-900 font-mono-tabular">
                    {formatDashNaira(totalWalletBalanceKobo, '₦0.0')}
                  </div>
                  <div className="mt-3 flex items-center justify-between text-[11px]">
                    <span className="text-slate-500">Active wallets</span>
                    <span className={wallets.length === 0 ? 'text-slate-500 font-medium' : 'text-slate-800 font-medium'}>
                      {wallets.length === 0
                        ? 'No wallet created'
                        : `${wallets.length} Target wallet${wallets.length === 1 ? '' : 's'}`}
                    </span>
                  </div>
                </div>

                {/* Expected Next Split Run */}
                <div className="bg-[#F6FAFE] border border-slate-100 rounded-2xl p-5 flex flex-col justify-between">
                  <div className="flex items-center justify-between">
                    <span className="text-xs sm:text-sm font-medium text-slate-600">
                      Expected Next Split Run
                    </span>
                    <button
                      type="button"
                      onClick={() => setTab('settings')}
                      aria-label="Configure payday schedule"
                      className="text-slate-400 hover:text-slate-800 cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="mt-4 text-2xl font-bold text-slate-900">
                    {!salaryAccount || activeRules.length === 0 || !profile.expectedSalaryDate?.trim()
                      ? '-'
                      : nextPaydayLabel}
                  </div>
                  <div className="mt-3 flex items-center justify-between text-[11px]">
                    <span className="text-slate-500">Fund Status:</span>
                    <span
                      className={`px-2 py-0.5 rounded font-medium ${
                        fundStatusReady
                          ? 'bg-emerald-50 text-[#16A34A]'
                          : 'bg-red-50 text-[#DC2626]'
                      }`}
                    >
                      {fundStatusReady ? 'Ready' : 'Unavailable'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Main Dashboard Body */}
          <main className="max-w-[1320px] w-full mx-auto px-4 sm:px-8 py-6 space-y-6">
            {error && (
              <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                {error}
              </div>
            )}

            {/* Middle Grid: Cash Flow Chart + Salary Partition Donut */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Salary Allocation & Split Cash Flow */}
              <div className="lg:col-span-8 bg-white border border-slate-200/80 rounded-2xl p-6 flex flex-col justify-between">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h2 className="text-base font-medium text-slate-800">
                      Salary Allocation &amp; Split Cash Flow
                    </h2>
                    <div className="mt-2 flex items-baseline gap-2.5">
                      <span className="text-2xl sm:text-[26px] font-bold text-slate-900 font-mono-tabular">
                        {formatDashNaira(monthlyCashFlow.totalPeriodFlowKobo, '₦0.0')}
                      </span>
                      <span className="text-xs text-slate-500">
                        {monthlyCashFlow.hasData
                          ? `across last ${cashFlowMonths} months`
                          : 'No activity yet'}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    <span className="inline-flex items-center gap-1.5 text-slate-600">
                      <span className="w-2 h-2 rounded-full bg-[#33A7F5]" />
                      Wallets
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-slate-600">
                      <span className="w-2 h-2 rounded-full bg-slate-900" />
                      Beneficiaries
                    </span>
                    <select
                      aria-label="Cash flow timeframe"
                      value={cashFlowMonths}
                      onChange={(e) => setCashFlowMonths(Number(e.target.value) as 6 | 9)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium cursor-pointer"
                    >
                      <option value={6}>Last 6 months</option>
                      <option value={9}>Last 9 months</option>
                    </select>
                  </div>
                </div>

                {(() => {
                  const axisMax = monthlyCashFlow.hasData
                    ? Math.max(100_000, Math.ceil(monthlyCashFlow.maxMag / 100_000) * 100_000)
                    : 6_500_000;
                  const yTicks = monthlyCashFlow.hasData
                    ? [
                        formatAxisNaira(axisMax),
                        formatAxisNaira(Math.round(axisMax * 0.68)),
                        formatAxisNaira(Math.round(axisMax * 0.35)),
                        '₦0',
                        formatAxisNaira(-Math.round(axisMax * 0.35)),
                        formatAxisNaira(-Math.round(axisMax * 0.68)),
                        formatAxisNaira(-axisMax),
                      ]
                    : ['₦65k', '₦45k', '₦25k', '₦0', '-₦25k', '-₦45k', '-₦65k'];

                  return (
                    <div className="mt-6">
                      <div className="flex gap-3">
                        {/* Left Y-axis currency scale */}
                        <div className="h-64 flex flex-col justify-between text-[11px] text-slate-400 font-mono-tabular pr-1 py-0.5 select-none shrink-0 text-right min-w-[44px]">
                          {yTicks.map((tick, idx) => (
                            <span key={idx}>{tick}</span>
                          ))}
                        </div>

                        {/* Chart grid & bars */}
                        <div className="flex-1 min-w-0">
                          <div className="h-64 relative flex items-stretch gap-2 sm:gap-3">
                            {/* Horizontal dashed gridlines */}
                            <div
                              aria-hidden="true"
                              className="absolute inset-0 flex flex-col justify-between pointer-events-none"
                            >
                              {yTicks.map((_, idx) => (
                                <div
                                  key={idx}
                                  className={
                                    idx === 3
                                      ? 'border-t border-dashed border-slate-300'
                                      : 'border-t border-dashed border-slate-100'
                                  }
                                />
                              ))}
                            </div>

                            {monthlyCashFlow.buckets.map((bucket, idx) => {
                              const posPct =
                                axisMax > 0
                                  ? Math.round((bucket.walletKobo / axisMax) * 92)
                                  : 0;
                              const negPct =
                                axisMax > 0
                                  ? Math.round((bucket.beneficiaryKobo / axisMax) * 92)
                                  : 0;
                              const isHovered = hoveredMonthKey === bucket.key;
                              return (
                                <div
                                  key={bucket.key}
                                  onMouseEnter={() => setHoveredMonthKey(bucket.key)}
                                  onMouseLeave={() => setHoveredMonthKey(null)}
                                  className="flex-1 flex flex-col items-center relative group"
                                >
                                  {/* Subtle vertical dashed column divider */}
                                  {idx > 0 && (
                                    <div
                                      aria-hidden="true"
                                      className="absolute left-0 top-0 bottom-0 border-l border-dashed border-slate-100 pointer-events-none"
                                    />
                                  )}

                                  {/* Vertical dashed hover crosshair */}
                                  {isHovered && monthlyCashFlow.hasData && (
                                    <div
                                      aria-hidden="true"
                                      className="absolute inset-y-0 left-1/2 -translate-x-1/2 border-l border-dashed border-slate-500/80 pointer-events-none z-10"
                                    />
                                  )}

                                  {/* Positive half (Wallets) */}
                                  <div className="h-1/2 w-full flex items-end justify-center pb-0.5 relative z-10">
                                    {bucket.walletKobo > 0 && (
                                      <div
                                        className={`w-full max-w-[44px] rounded-t-md border-t-2 border-[#33A7F5] transition-all ${
                                          isHovered
                                            ? 'bg-[#33A7F5]'
                                            : 'bg-gradient-to-b from-[#33A7F5]/65 to-[#33A7F5]/10'
                                        }`}
                                        style={{ height: `${Math.max(10, posPct)}%` }}
                                      />
                                    )}
                                  </div>

                                  {/* Negative half (Beneficiaries) */}
                                  <div className="h-1/2 w-full flex items-start justify-center pt-0.5 relative z-10">
                                    {bucket.beneficiaryKobo > 0 && (
                                      <div
                                        className={`w-full max-w-[44px] rounded-b-md border-b-2 border-slate-900 transition-all ${
                                          isHovered
                                            ? 'bg-slate-900'
                                            : 'bg-gradient-to-t from-slate-900/55 to-slate-900/10'
                                        }`}
                                        style={{ height: `${Math.max(10, negPct)}%` }}
                                      />
                                    )}
                                  </div>

                                  {isHovered && (bucket.walletKobo > 0 || bucket.beneficiaryKobo > 0) && (
                                    <div className="absolute top-2 left-1/2 -translate-x-1/2 z-20 w-44 rounded-xl bg-white border border-slate-200 shadow-md p-2.5 text-[11px] pointer-events-none">
                                      <div className="font-semibold text-slate-700 mb-1">{bucket.label}</div>
                                      <div className="flex items-center justify-between text-slate-800">
                                        <span className="inline-flex items-center gap-1">
                                          <span className="w-1.5 h-1.5 rounded-full bg-[#33A7F5]" />
                                          Wallets
                                        </span>
                                        <span className="font-mono-tabular font-semibold">
                                          +{formatKoboToNaira(bucket.walletKobo)}
                                        </span>
                                      </div>
                                      <div className="mt-0.5 flex items-center justify-between text-slate-800">
                                        <span className="inline-flex items-center gap-1">
                                          <span className="w-1.5 h-1.5 rounded-full bg-slate-900" />
                                          Beneficiaries
                                        </span>
                                        <span className="font-mono-tabular font-semibold">
                                          -{formatKoboToNaira(bucket.beneficiaryKobo)}
                                        </span>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-400">
                            {monthlyCashFlow.buckets.map((bucket) => (
                              <span key={bucket.key} className="flex-1 text-center truncate">
                                {bucket.label}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Salary Partition Donut Card */}
              <div className="lg:col-span-4 bg-white border border-slate-200/80 rounded-2xl p-6 flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-medium text-slate-800">Salary Partition</h2>
                  <button
                    type="button"
                    onClick={() => setTab('rules')}
                    className="inline-flex items-center gap-0.5 text-xs font-medium text-[#33A7F5] hover:underline cursor-pointer"
                  >
                    See rules <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="my-5 flex items-center justify-center relative">
                  <svg className="w-44 h-44 -rotate-90" viewBox="0 0 128 128" aria-label="Salary Partition chart">
                    <circle
                      cx="64"
                      cy="64"
                      r="52"
                      fill="none"
                      stroke="#E2E8F0"
                      strokeWidth="10"
                    />
                    {partitionArc.hasData && partitionArc.walletDash > 0 && (
                      <circle
                        cx="64"
                        cy="64"
                        r="52"
                        fill="none"
                        stroke="#33A7F5"
                        strokeWidth="10"
                        strokeLinecap="round"
                        strokeDasharray={`${partitionArc.walletDash} ${partitionArc.circumference}`}
                      />
                    )}
                    {partitionArc.hasData && partitionArc.beneficiaryDash > 0 && (
                      <circle
                        cx="64"
                        cy="64"
                        r="52"
                        fill="none"
                        stroke="#0F172A"
                        strokeWidth="10"
                        strokeLinecap="round"
                        strokeDasharray={`${partitionArc.beneficiaryDash} ${partitionArc.circumference}`}
                        strokeDashoffset={partitionArc.beneficiaryOffset}
                      />
                    )}
                  </svg>

                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-4">
                    <span className="text-[11px] text-slate-500">Salary Remaining</span>
                    <span className="mt-0.5 text-lg font-bold text-slate-900 font-mono-tabular">
                      {formatDashNaira(salaryAccount?.balanceKobo ?? 0, '₦0.0')}
                    </span>
                    <span className="mt-0.5 text-[11px] font-medium text-[#16A34A]">
                      {partitionArc.hasData ? `${partitionArc.remainingPct}% Left` : '-% Left'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setTab('wallets')}
                    className="border-l-2 border-[#33A7F5] pl-3 text-left group cursor-pointer"
                  >
                    <div className="text-sm font-bold text-slate-900 font-mono-tabular">
                      {formatDashNaira(walletAllocatedKobo, '₦0.0')}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 flex items-center justify-between">
                      <span>Wallets</span>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-700" />
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTab('beneficiaries')}
                    className="border-l-2 border-slate-900 pl-3 text-left group cursor-pointer"
                  >
                    <div className="text-sm font-bold text-slate-900 font-mono-tabular">
                      {formatDashNaira(beneficiaryAllocatedKobo, '₦0.0')}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 flex items-center justify-between">
                      <span>Beneficiaries</span>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-700" />
                    </div>
                  </button>
                </div>
              </div>
            </div>

            {/* Bottom Grid: Recent Activity & Splits + Wallets */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Recent Activity & Splits */}
              <div className="lg:col-span-8 bg-white border border-slate-200/80 rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-base font-medium text-slate-800">Recent Activity &amp; Splits</h2>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        ref={searchInputRef}
                        type="text"
                        value={activitySearch}
                        onChange={(e) => setActivitySearch(e.target.value)}
                        placeholder="Search"
                        className="pl-8 pr-3 py-1.5 w-36 sm:w-44 text-xs border border-slate-200 rounded-lg bg-[#FAFBFD] focus:outline-none focus:ring-2 focus:ring-[#33A7F5]"
                      />
                    </div>

                    <div className="inline-flex p-0.5 rounded-lg bg-slate-100 text-xs">
                      {(
                        [
                          ['all', 'All Transactions'],
                          ['wallets', 'Wallets'],
                          ['beneficiaries', 'Beneficiaries'],
                        ] as const
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setActivityFilter(id)}
                          className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap cursor-pointer ${
                            activityFilter === id
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-100">
                  <table className="w-full text-left border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-slate-100 bg-[#FAFBFD] text-xs font-medium text-slate-500">
                        <th className="py-3 pl-4 pr-2 w-8">
                          <span className="block w-3.5 h-3.5 rounded-[3px] border border-slate-200 bg-white" />
                        </th>
                        <th className="py-3 pr-4">Destination / Rule</th>
                        <th className="py-3 pr-4">Category</th>
                        <th className="py-3 pr-4">Date</th>
                        <th className="py-3 pr-4">Status</th>
                        <th className="py-3 pr-2 text-right">Amount</th>
                        <th className="py-3 pr-3 w-6" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredTransactions.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-14 px-4 text-center">
                            <p className="text-sm font-semibold text-slate-700">No activity yet</p>
                            <p className="mt-1 text-xs text-slate-400">
                              Activities will be displayed here.
                            </p>
                          </td>
                        </tr>
                      ) : (
                        filteredTransactions.slice(0, 5).map((t) => {
                          const catLabel =
                            t.category === 'wallet_allocation'
                              ? 'Savings'
                              : t.category === 'beneficiary_transfer'
                                ? 'Beneficiary'
                                : t.category === 'salary_received'
                                  ? 'Salary'
                                  : t.category === 'wallet_to_salary'
                                    ? 'Transfer'
                                    : 'Reversal';
                          return (
                            <tr
                              key={t.id}
                              onClick={() => setSelectedDashboardTx(t)}
                              className="hover:bg-slate-50/70 cursor-pointer"
                            >
                              <td className="py-3.5 pl-4 pr-2">
                                <span className="block w-3.5 h-3.5 rounded-[3px] border border-slate-200 bg-white" />
                              </td>
                              <td className="py-3.5 pr-4 font-medium text-slate-900">
                                <div className="flex items-center gap-2.5">
                                  <img
                                    src="/assets/aistudio/paysplit_icon_c7e426d8.png"
                                    alt=""
                                    className="w-5 h-5 rounded object-contain shrink-0"
                                  />
                                  <span className="truncate">{t.destinationName}</span>
                                </div>
                              </td>
                              <td className="py-3.5 pr-4">
                                <span className="inline-block px-2.5 py-0.5 rounded-md border border-slate-200 text-[11px] font-medium text-slate-600 bg-white">
                                  {catLabel}
                                </span>
                              </td>
                              <td className="py-3.5 pr-4 text-slate-600 whitespace-nowrap">
                                {toDateFromTimestamp(t.createdAt).toLocaleDateString('en-US', {
                                  month: 'short',
                                  day: 'numeric',
                                  year: 'numeric',
                                })}
                              </td>
                              <td className="py-3.5 pr-4">
                                <span
                                  className={`inline-block px-2.5 py-0.5 rounded text-[11px] font-medium ${
                                    t.status === 'Successful'
                                      ? 'bg-emerald-50 text-[#16A34A]'
                                      : t.status === 'Pending'
                                        ? 'bg-amber-50 text-[#D97706]'
                                        : 'bg-red-50 text-[#DC2626]'
                                  }`}
                                >
                                  {t.status}
                                </span>
                              </td>
                              <td
                                className={`py-3.5 pr-2 text-right font-mono-tabular font-semibold whitespace-nowrap ${
                                  t.direction === 'credit' ? 'text-[#16A34A]' : 'text-[#33A7F5]'
                                }`}
                              >
                                {t.direction === 'credit' ? '+' : '-'}
                                {formatKoboToNaira(t.amountKobo)}
                              </td>
                              <td className="py-3.5 pr-3 text-right text-slate-400">
                                <ChevronRight className="w-4 h-4 inline" />
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {transactions.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                    <span>
                      Showing {Math.min(5, filteredTransactions.length)} of {transactions.length} activity entries
                    </span>
                    <button
                      type="button"
                      onClick={() => setTab('history')}
                      className="inline-flex items-center gap-0.5 text-[#33A7F5] font-medium hover:underline cursor-pointer"
                    >
                      View Full Ledger <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {/* Wallets Pastel Card Stack */}
              <div className="lg:col-span-4 bg-white border border-slate-200/80 rounded-2xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-medium text-slate-800">Wallets</h2>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDestWalletId(null);
                      setAutoOpenCreateWallet(false);
                      setTab('wallets');
                    }}
                    aria-label="Manage wallets"
                    className="text-slate-400 hover:text-slate-800 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                {wallets.length === 0 ? (
                  <div className="py-10 text-center px-4">
                    <p className="text-sm font-semibold text-slate-700">No wallet yet</p>
                    <p className="mt-1.5 text-xs text-slate-400 max-w-[230px] mx-auto">
                      You have no wallet to display yet. Create a wallet
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDestWalletId(null);
                        setAutoOpenCreateWallet(true);
                        setTab('wallets');
                      }}
                      className="mt-4 inline-flex items-center justify-center px-5 py-2.5 text-xs font-semibold bg-[#33A7F5] text-white rounded-lg hover:bg-[#2295E8] cursor-pointer"
                    >
                      Create Wallet
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {wallets.slice(0, 4).map((w) => {
                      const style = getWalletCardAppearance(w);
                      const Icon = style.Icon;
                      return (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => {
                            setAutoOpenCreateWallet(false);
                            setSelectedDestWalletId(w.id);
                            setTab('wallets');
                          }}
                          className={`w-full rounded-xl border p-3.5 flex items-center justify-between gap-3 text-left transition-transform hover:scale-[1.01] cursor-pointer ${style.cardBg}`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className={`w-9 h-9 rounded-lg ${style.iconBg} text-white flex items-center justify-center shrink-0`}
                            >
                              <Icon className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-slate-900 truncate">{w.name}</div>
                              <div className="text-xs text-slate-500 truncate">{w.category}</div>
                            </div>
                          </div>
                          <div className="text-sm font-bold text-slate-900 font-mono-tabular shrink-0">
                            {formatKoboToNaira(w.balanceKobo, {
                              showDecimals: w.balanceKobo % 100 !== 0,
                            })}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </main>
        </div>
      ) : (
        /* Inner Tabs (Transactions, Destination Wallets/Beneficiaries, Split Rules, Onboarding/KYC, Notifications, Settings) */
        <main className="flex-1 p-4 sm:p-6 max-w-[1320px] w-full mx-auto space-y-6">
          {error && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
              {error}
            </div>
          )}

          {tab === 'onboarding' && (
            <OnboardingKycView
              profile={profile}
              kyc={kyc}
              salaryAccount={salaryAccount}
              onRefresh={refreshWorkspace}
              onSkipToWorkspace={() => setTab('dashboard')}
              onContinueToChecklist={() => {
                setTab('dashboard');
                setChecklistInitialStep(onboardingStatus.firstIncompleteChecklistStep);
                setShowSetupChecklistModal(true);
              }}
            />
          )}

          {(tab === 'wallets' || tab === 'beneficiaries') && (
            <DestinationsView
              uid={user.uid}
              profile={profile}
              initialSection={tab === 'beneficiaries' ? 'beneficiaries' : 'wallets'}
              initialSelectedWalletId={selectedDestWalletId}
              autoOpenCreateWallet={autoOpenCreateWallet}
              onClearInitialTriggers={() => {
                setSelectedDestWalletId(null);
                setAutoOpenCreateWallet(false);
              }}
              onSectionChange={(sec) => setTab(sec === 'beneficiaries' ? 'beneficiaries' : 'wallets')}
              onNavigateDashboard={() => setTab('dashboard')}
              wallets={wallets}
              beneficiaries={beneficiaries}
              splitRules={splitRules}
              transactions={transactions}
              executions={splitExecutions}
              executionItems={splitExecutionItems}
              onRefresh={refreshWorkspace}
              onNavigateToCreateRule={(type, id) => {
                setPreselectedDest({ type, id });
                setTab('rules');
              }}
            />
          )}

          {tab === 'rules' && (
            <SplitRulesView
              profile={profile}
              salaryAccount={salaryAccount}
              salaryPayments={salaryPayments}
              wallets={wallets}
              beneficiaries={beneficiaries}
              splitRules={splitRules}
              transactions={transactions}
              executionItems={splitExecutionItems}
              preselectedDest={preselectedDest}
              onClearPreselect={() => setPreselectedDest(null)}
              onNavigateDashboard={() => setTab('dashboard')}
              onRefresh={refreshWorkspace}
            />
          )}

          {tab === 'history' && (
            <HistoryAndReceiptsView
              uid={user.uid}
              profile={profile}
              executions={splitExecutions}
              executionItems={splitExecutionItems}
              transactions={transactions}
              ledgerEntries={ledgerEntries}
              onNavigateDashboard={() => setTab('dashboard')}
              onRefresh={refreshWorkspace}
            />
          )}

          {tab === 'notifications' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h2 className="text-xl font-bold text-slate-900">Notifications</h2>
              {notifications.length === 0 ? (
                <p className="text-sm text-slate-500">No notifications yet.</p>
              ) : (
                <div className="divide-y divide-slate-200">
                  {notifications.map((n) => (
                    <div key={n.id} className="py-4 flex items-start justify-between gap-4">
                      <div>
                        <div className="text-sm font-semibold text-slate-900">
                          {n.title}{' '}
                          {!n.read && <span className="text-xs font-medium text-[#0284C7]">· Unread</span>}
                        </div>
                        <p className="mt-1 text-sm text-slate-600">{n.message}</p>
                        <div className="mt-1 text-xs text-slate-400">
                          {n.emailSent ? 'In-app & email notification logged' : 'In-app only'}
                        </div>
                      </div>
                      {!n.read && (
                        <button
                          type="button"
                          onClick={async () => {
                            await markNotificationRead(n.id);
                            await refreshWorkspace();
                          }}
                          className="text-xs font-medium text-[#0284C7] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Mark read
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'settings' && (
            <ProfileSettingsView
              user={user}
              profile={profile}
              kyc={kyc}
              salaryAccount={salaryAccount}
              wallets={wallets}
              onNavigateDashboard={() => setTab('dashboard')}
              onNavigateKyc={() => setTab('onboarding')}
              onOpenWallet={(walletId) => {
                setAutoOpenCreateWallet(false);
                setSelectedDestWalletId(walletId);
                setTab('wallets');
              }}
              onCreateWallet={() => {
                setSelectedDestWalletId(null);
                setAutoOpenCreateWallet(true);
                setTab('wallets');
              }}
              onRefresh={refreshWorkspace}
            />
          )}
        </main>
      )}

      {/* Salary Account Details & Sandbox Deposit Modal */}
      {showAccountModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 space-y-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Dedicated Salary Collection Account</h3>
                <p className="text-xs text-slate-500">
                  {salaryAccount?.provisioningStatus ?? 'Not Provisioned'} · {salaryPayments.length} confirmed deposit(s)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAccountModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {salaryAccount ? (
              <>
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="text-xs text-slate-500">{salaryAccount.bankName}</div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-2xl font-bold text-slate-900 font-mono-tabular">
                      {salaryAccount.accountNumber}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyAccount()}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg hover:bg-slate-100 cursor-pointer"
                    >
                      {copiedAccount ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedAccount ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div className="text-xs text-slate-700">{salaryAccount.accountName}</div>
                  {salaryAccount.provider === 'paystack_dva' && (
                    <div className="pt-2 border-t border-slate-200/80 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-slate-500">
                          Incoming Paystack DVA transfers sync &amp; split automatically.
                        </span>
                        <button
                          type="button"
                          disabled={paystackSyncBusy}
                          onClick={() => void syncIncomingPaystackDeposits(true)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-100 disabled:opacity-50 cursor-pointer shrink-0"
                        >
                          <RefreshCw className={`w-3 h-3 ${paystackSyncBusy ? 'animate-spin' : ''}`} />
                          {paystackSyncBusy ? 'Syncing...' : 'Sync Deposits'}
                        </button>
                      </div>
                      {paystackSyncFeedback && (
                        <div
                          className={`p-2.5 rounded-lg text-[11px] border ${
                            paystackSyncFeedback.type === 'error'
                              ? 'bg-red-50 border-red-200 text-red-700'
                              : paystackSyncFeedback.type === 'success'
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                : 'bg-sky-50 border-sky-200 text-sky-800'
                          }`}
                        >
                          {paystackSyncFeedback.message}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <form onSubmit={handleSandboxDeposit} className="p-4 rounded-xl bg-[#F6FAFE] border border-sky-100 space-y-3">
                  <label htmlFor="sim-dep-modal" className="block text-xs font-semibold text-slate-800">
                    Test Confirmed Salary Deposit (Assessment Sandbox · NGN)
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="sim-dep-modal"
                      type="text"
                      value={simDepositInput}
                      onChange={(e) => setSimDepositInput(e.target.value)}
                      className="flex-1 px-3 py-2 text-sm font-mono-tabular bg-white border border-slate-200 rounded-lg"
                    />
                    <button
                      type="submit"
                      disabled={simBusy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#33A7F5] text-white rounded-lg hover:bg-[#2295E8] disabled:opacity-50 cursor-pointer"
                    >
                      <PlayCircle className="w-4 h-4" />
                      {simBusy ? 'Processing...' : 'Confirm & Split'}
                    </button>
                  </div>
                </form>

                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAccountModal(false);
                      setTab('rules');
                    }}
                    className="text-xs font-semibold text-[#33A7F5] hover:underline cursor-pointer"
                  >
                    Run Manual Split Now →
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAccountModal(false)}
                    className="px-4 py-2 text-xs font-semibold bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </>
            ) : (
              <div className="space-y-4">
                <p className="text-sm text-slate-600">
                  Complete BVN or NIN verification first, then provision your dedicated NGN salary collection account.
                </p>
                <div className="flex items-center gap-3">
                  {profile.kycStatus === 'Approved' ? (
                    <button
                      type="button"
                      disabled={provisionBusy}
                      onClick={async () => {
                        setProvisionBusy(true);
                        try {
                          await provisionSalaryAccount(user.uid, profile);
                          await refreshWorkspace();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Provisioning failed.');
                        } finally {
                          setProvisionBusy(false);
                        }
                      }}
                      className="px-4 py-2 text-xs font-semibold bg-[#33A7F5] text-white rounded-lg hover:bg-[#2295E8] disabled:opacity-50 cursor-pointer"
                    >
                      {provisionBusy ? 'Provisioning...' : 'Provision Salary Account'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setShowAccountModal(false);
                        setTab('onboarding');
                      }}
                      className="px-4 py-2 text-xs font-semibold bg-[#33A7F5] text-white rounded-lg hover:bg-[#2295E8] cursor-pointer"
                    >
                      Complete KYC First
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {/* Backdrop-Blurred Top-Right Modals (Profile, Onboarding Completeness Checklist, Sign Out) */}
      {activeTopModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-sm"
          onClick={() => setActiveTopModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={
              activeTopModal === 'profile'
                ? 'Account Profile'
                : activeTopModal === 'checklist'
                  ? 'Complete Onboarding'
                  : 'Sign out confirmation'
            }
            onClick={(e) => e.stopPropagation()}
            className="fixed top-4 right-4 sm:top-6 sm:right-8 z-50 w-[calc(100vw-2rem)] max-w-[390px] rounded-2xl bg-white shadow-2xl border border-slate-100 overflow-hidden"
          >
            {activeTopModal === 'profile' && (
              <div className="p-5 sm:p-6 space-y-5">
                {/* Header: Avatar, Full Name + Tier, Completeness Badge, Close */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {profile.photoDataUrl || user.photoURL ? (
                      <img
                        src={profile.photoDataUrl || user.photoURL || ''}
                        alt={`${profile.firstName} ${profile.lastName}`}
                        className="w-10 h-10 rounded-full object-cover shrink-0"
                      />
                    ) : (
                      <span className="w-10 h-10 rounded-full bg-[#33A7F5]/15 text-[#0284C7] text-sm font-bold flex items-center justify-center shrink-0">
                        {userInitials}
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">
                        {profile.firstName} {profile.lastName}
                      </div>
                      <div className="text-xs text-slate-500">
                        {profile.kycStatus === 'Approved' ? 'Tier 2' : 'Tier 1'}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveTopModal('checklist')}
                      className="px-2.5 py-1 rounded-full bg-[#EFF8FF] border border-[#C7E6FD] text-[11px] font-semibold text-[#0284C7] hover:bg-[#E0F2FE] cursor-pointer"
                    >
                      {onboardingStatus.completedCount}/3 complete
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTopModal(null)}
                      aria-label="Close modal"
                      className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Account Details Box */}
                <div className="pt-4 border-t border-slate-100 space-y-3 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-slate-500">Account Number:</span>
                    {salaryAccount ? (
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular font-semibold text-slate-900">
                          {salaryAccount.accountNumber}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyAccount()}
                          aria-label="Copy account number"
                          className="p-1 rounded border border-emerald-200 bg-emerald-50 text-[#16A34A] hover:bg-emerald-100 cursor-pointer"
                        >
                          {copiedAccount ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setActiveTopModal('checklist')}
                        className="text-[#33A7F5] font-medium hover:underline cursor-pointer"
                      >
                        Not provisioned yet · Complete onboarding
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="text-slate-500">Account Name:</span>
                    <span className="font-medium text-slate-900 truncate">
                      {salaryAccount?.accountName ?? `${profile.firstName} ${profile.lastName}`}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="text-slate-500">Bank Name:</span>
                    <span className="font-medium text-slate-900 truncate">
                      {salaryAccount?.bankName ?? 'Not assigned yet'}
                    </span>
                  </div>
                </div>

                {/* Footer Actions */}
                <div className="pt-2 grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveTopModal('logout')}
                    className="py-2.5 px-4 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                  >
                    Log Out
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTopModal(null);
                      setTab('settings');
                    }}
                    className="py-2.5 px-4 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white cursor-pointer"
                  >
                    View Profile
                  </button>
                </div>
              </div>
            )}

            {activeTopModal === 'checklist' && (
              <div className="p-5 sm:p-6 space-y-5">
                {/* Header */}
                <div className="flex items-center justify-between border-b border-slate-100 pb-3.5">
                  <h3 className="text-sm font-semibold text-slate-900">Complete Onboarding</h3>
                  <button
                    type="button"
                    onClick={() => setActiveTopModal(null)}
                    aria-label="Close onboarding checklist"
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Summary + Circular Progress Ring */}
                <div className="flex items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="text-sm font-semibold text-slate-900">
                      Complete your account setup
                    </div>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      Verify your account to upgrade to a Tier 2. Unlock splitting and get a dedicated account number
                    </p>
                  </div>

                  <div className="relative w-20 h-20 shrink-0 flex items-center justify-center">
                    <svg className="w-20 h-20 -rotate-90" viewBox="0 0 80 80" aria-label="Onboarding completion progress">
                      <circle
                        cx="40"
                        cy="40"
                        r="32"
                        fill="none"
                        stroke="#EFF8FF"
                        strokeWidth="6"
                      />
                      <circle
                        cx="40"
                        cy="40"
                        r="32"
                        fill="none"
                        stroke="#33A7F5"
                        strokeWidth="6"
                        strokeLinecap="round"
                        strokeDasharray={201.06}
                        strokeDashoffset={201.06 * (1 - onboardingStatus.completionPct / 100)}
                      />
                    </svg>
                    <span className="absolute text-sm font-bold text-slate-900 font-mono-tabular">
                      {onboardingStatus.completionPct}%
                    </span>
                  </div>
                </div>

                {/* 3 Checklist Step Cards */}
                <div className="space-y-3">
                  {/* Step 1: Signup Account */}
                  <div className="rounded-xl border border-slate-200 px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900">Signup Account</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Create your Paysplit account
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F0FDF4] border border-[#DCFCE7] text-[11px] font-semibold text-[#16A34A] shrink-0">
                      Done
                      <span className="w-3.5 h-3.5 rounded-full bg-[#16A34A] text-white flex items-center justify-center">
                        <Check className="w-2.5 h-2.5" />
                      </span>
                    </span>
                  </div>

                  {/* Step 2: Complete KYC */}
                  <div className="rounded-xl border border-slate-200 px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900">Complete KYC</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Verify using a government-issued ID
                      </div>
                    </div>
                    {onboardingStatus.kycDone ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F0FDF4] border border-[#DCFCE7] text-[11px] font-semibold text-[#16A34A] shrink-0">
                        Done
                        <span className="w-3.5 h-3.5 rounded-full bg-[#16A34A] text-white flex items-center justify-center">
                          <Check className="w-2.5 h-2.5" />
                        </span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTopModal(null);
                          setTab('onboarding');
                        }}
                        className="px-4 py-1.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white shrink-0 cursor-pointer"
                      >
                        Start
                      </button>
                    )}
                  </div>

                  {/* Step 3: Setup Checklist */}
                  <div className="rounded-xl border border-slate-200 px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900">Setup Checklist</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Add salary source and set your first rule ({onboardingStatus.completedChecklistLevels}/4 levels completed)
                      </div>
                    </div>
                    {onboardingStatus.setupDone &&
                    onboardingStatus.completedChecklistLevels === 4 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTopModal(null);
                          setChecklistInitialStep(1);
                          setShowSetupChecklistModal(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F0FDF4] border border-[#DCFCE7] text-[11px] font-semibold text-[#16A34A] shrink-0 hover:bg-[#DCFCE7]/60 cursor-pointer"
                      >
                        Done
                        <span className="w-3.5 h-3.5 rounded-full bg-[#16A34A] text-white flex items-center justify-center">
                          <Check className="w-2.5 h-2.5" />
                        </span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTopModal(null);
                          setChecklistInitialStep(
                            onboardingStatus.firstIncompleteChecklistStep,
                          );
                          setShowSetupChecklistModal(true);
                        }}
                        className="px-4 py-1.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white shrink-0 cursor-pointer"
                      >
                        {onboardingStatus.completedChecklistLevels > 0
                          ? 'Continue'
                          : 'Start'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTopModal === 'logout' && (
              <div className="p-6 space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">Sign out of Paysplit?</h3>
                    <p className="mt-1.5 text-xs text-slate-500 leading-relaxed">
                      If you sign out You&apos;ll need to sign in again to access your account.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTopModal(null)}
                    aria-label="Close sign out modal"
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => setActiveTopModal(null)}
                    className="py-2.5 px-4 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTopModal(null);
                      void logOut();
                    }}
                    className="py-2.5 px-4 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white cursor-pointer"
                  >
                    Sign out
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {selectedDashboardTx && (
        <TransactionDetailsModal
          uid={user.uid}
          profile={profile}
          tx={selectedDashboardTx}
          executions={splitExecutions}
          executionItems={splitExecutionItems}
          onClose={() => setSelectedDashboardTx(null)}
          onRefresh={refreshWorkspace}
        />
      )}

      <SetupChecklistModal
        open={showSetupChecklistModal}
        uid={user.uid}
        profile={profile}
        wallets={wallets}
        beneficiaries={beneficiaries}
        splitRules={splitRules}
        initialStep={checklistInitialStep}
        onClose={() => setShowSetupChecklistModal(false)}
        onRefresh={refreshWorkspace}
      />
    </div>
  );
}
