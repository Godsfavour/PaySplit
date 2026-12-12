import { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
  Users,
  Wallet as WalletIcon,
  X,
} from 'lucide-react';
import {
  formatBpsToPercent,
  formatKoboToNaira,
  parseNairaInputToKobo,
  parsePercentInputToBps,
} from '../domain/currency.ts';
import { calculateSplitAllocation } from '../domain/splitEngine.ts';
import type {
  Beneficiary,
  SalaryAccount,
  SalaryPayment,
  SplitExecutionItem,
  SplitRule,
  TransactionRecord,
  UserProfile,
  Wallet,
} from '../domain/types.ts';
import {
  deleteSplitRule,
  executeManualRunNow,
  upsertSplitRule,
} from '../services/paysplitService.ts';

interface SplitRulesViewProps {
  profile: UserProfile;
  salaryAccount: SalaryAccount | null;
  salaryPayments?: SalaryPayment[];
  wallets: Wallet[];
  beneficiaries: Beneficiary[];
  splitRules: SplitRule[];
  transactions?: TransactionRecord[];
  executionItems?: SplitExecutionItem[];
  preselectedDest?: { type: 'wallet' | 'beneficiary'; id: string } | null;
  onClearPreselect: () => void;
  onNavigateDashboard: () => void;
  onRefresh: () => Promise<void>;
}

const PAGE_SIZE = 10;

const BAR_SEGMENT_STYLES = [
  { bg: '#33A7F5', stripe: '#1D96E8', dot: '#33A7F5' },
  { bg: '#22D3EE', stripe: '#06B6D4', dot: '#22D3EE' },
  { bg: '#0F172A', stripe: '#1E293B', dot: '#0F172A' },
  { bg: '#0369A1', stripe: '#0284C7', dot: '#0369A1' },
  { bg: '#38BDF8', stripe: '#0EA5E9', dot: '#38BDF8' },
  { bg: '#1E3A8A', stripe: '#1D4ED8', dot: '#1E3A8A' },
];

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

export function SplitRulesView({
  profile,
  salaryAccount,
  salaryPayments = [],
  wallets,
  beneficiaries,
  splitRules,
  transactions = [],
  executionItems = [],
  preselectedDest,
  onClearPreselect,
  onNavigateDashboard,
  onRefresh,
}: SplitRulesViewProps) {
  // Modal state (Page 2)
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<SplitRule | null>(null);
  const [ruleName, setRuleName] = useState('');
  const [priority, setPriority] = useState('1');
  const [destType, setDestType] = useState<'wallet' | 'beneficiary'>('wallet');
  const [selectedWalletId, setSelectedWalletId] = useState('');
  const [selectedBenId, setSelectedBenId] = useState('');
  const [method, setMethod] = useState<'fixed' | 'percentage'>('fixed');
  const [valueInput, setValueInput] = useState('');
  const [status, setStatus] = useState<'active' | 'paused'>('active');

  // Table search, status filter, pagination, inline delete/pause
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'paused'>('all');
  const [page, setPage] = useState(1);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [togglingRuleId, setTogglingRuleId] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Manual Run Now modal state
  const [showRunModal, setShowRunModal] = useState(false);
  const [simOverrides, setSimOverrides] = useState<
    Record<string, 'Successful' | 'Pending' | 'Failed'>
  >({});

  const sortedRules = useMemo(() => {
    return splitRules.slice().sort((a, b) => a.priority - b.priority);
  }, [splitRules]);

  const activeRules = useMemo(
    () => sortedRules.filter((r) => r.status === 'active'),
    [sortedRules],
  );

  // Handle preselected destination coming from Destinations (Create Rule / Reconfigure Rule)
  useEffect(() => {
    if (!preselectedDest) return;
    const existing = splitRules.find(
      (r) => r.destinationType === preselectedDest.type && r.destinationId === preselectedDest.id,
    );
    setError('');
    if (existing) {
      setEditingRule(existing);
      setRuleName(existing.name);
      setPriority(String(existing.priority));
      setDestType(existing.destinationType);
      if (existing.destinationType === 'wallet') {
        setSelectedWalletId(existing.destinationId);
        setSelectedBenId(beneficiaries[0]?.id ?? '');
      } else {
        setSelectedBenId(existing.destinationId);
        setSelectedWalletId(wallets[0]?.id ?? '');
      }
      setMethod(existing.allocationMethod);
      setValueInput(String(existing.allocationValue / 100));
      setStatus(existing.status);
    } else {
      setEditingRule(null);
      setDestType(preselectedDest.type);
      if (preselectedDest.type === 'wallet') {
        const w = wallets.find((item) => item.id === preselectedDest.id);
        setSelectedWalletId(preselectedDest.id);
        setSelectedBenId(beneficiaries[0]?.id ?? '');
        setRuleName(w ? `${w.name} Split` : '');
      } else {
        const b = beneficiaries.find((item) => item.id === preselectedDest.id);
        setSelectedBenId(preselectedDest.id);
        setSelectedWalletId(wallets[0]?.id ?? '');
        setRuleName(b ? `${b.name} Split` : '');
      }
      setMethod('fixed');
      setValueInput('');
      setPriority(String(Math.min(20, splitRules.length + 1)));
      setStatus('active');
    }
    setModalOpen(true);
    onClearPreselect();
  }, [preselectedDest, splitRules, wallets, beneficiaries, onClearPreselect]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (modalOpen) setModalOpen(false);
        if (showRunModal) setShowRunModal(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modalOpen, showRunModal]);

  const openAddRuleModal = () => {
    setEditingRule(null);
    setRuleName('');
    setPriority(String(Math.min(20, splitRules.length + 1)));
    const defaultType: 'wallet' | 'beneficiary' =
      wallets.length > 0 ? 'wallet' : beneficiaries.length > 0 ? 'beneficiary' : 'wallet';
    setDestType(defaultType);
    setSelectedWalletId(wallets[0]?.id ?? '');
    setSelectedBenId(beneficiaries[0]?.id ?? '');
    setMethod('fixed');
    setValueInput('');
    setStatus('active');
    setError('');
    setModalOpen(true);
  };

  const openEditRuleModal = (rule: SplitRule) => {
    setEditingRule(rule);
    setRuleName(rule.name);
    setPriority(String(rule.priority));
    setDestType(rule.destinationType);
    if (rule.destinationType === 'wallet') {
      setSelectedWalletId(rule.destinationId);
      setSelectedBenId(beneficiaries[0]?.id ?? '');
    } else {
      setSelectedBenId(rule.destinationId);
      setSelectedWalletId(wallets[0]?.id ?? '');
    }
    setMethod(rule.allocationMethod);
    setValueInput(String(rule.allocationValue / 100));
    setStatus(rule.status);
    setError('');
    setModalOpen(true);
  };

  // Monthly Salary Baseline & Segmented Allocation Progress (strictly live Firestore data)
  const latestSalaryKobo = useMemo(() => {
    const confirmed = salaryPayments.find(
      (p) =>
        p.status === 'Confirmed' ||
        p.status === 'Split Completed' ||
        p.status === 'Partially Split',
    );
    if (confirmed && confirmed.amountKobo > 0) return confirmed.amountKobo;
    return salaryAccount?.balanceKobo ?? 0;
  }, [salaryPayments, salaryAccount]);

  const baselineAllocationPreview = useMemo(() => {
    if (latestSalaryKobo <= 0) return null;
    return calculateSplitAllocation({
      originalSalaryKobo: latestSalaryKobo,
      availableFundsKobo: latestSalaryKobo,
      rules: activeRules,
    });
  }, [latestSalaryKobo, activeRules]);

  const totalAllocatedBaselineKobo = baselineAllocationPreview?.allocatedAmountKobo ?? 0;
  const spendRemainderKobo =
    latestSalaryKobo > 0
      ? baselineAllocationPreview?.remainingSalaryKobo ?? latestSalaryKobo
      : 0;
  const allocationPct =
    latestSalaryKobo > 0
      ? Math.min(100, Math.round((totalAllocatedBaselineKobo / latestSalaryKobo) * 100))
      : 0;

  const progressSegments = useMemo(() => {
    if (latestSalaryKobo <= 0 || !baselineAllocationPreview) return [];
    return activeRules
      .map((rule, idx) => {
        const item = baselineAllocationPreview.items.find((i) => i.ruleId === rule.id);
        const amt = item?.requestedKobo ?? 0;
        const widthPct = latestSalaryKobo > 0 ? (amt / latestSalaryKobo) * 100 : 0;
        const style = BAR_SEGMENT_STYLES[idx % BAR_SEGMENT_STYLES.length];
        return {
          rule,
          amountKobo: amt,
          widthPct: Math.max(0, Math.min(100, widthPct)),
          style,
        };
      })
      .filter((seg) => seg.widthPct > 0);
  }, [latestSalaryKobo, baselineAllocationPreview, activeRules]);

  // Current month allocated totals per rule
  const currentMonthAllocatedByRule = useMemo(() => {
    const now = new Date();
    const curY = now.getFullYear();
    const curM = now.getMonth();
    const map: Record<string, number> = {};

    executionItems.forEach((item) => {
      if (item.status !== 'Successful' || item.actualKobo <= 0) return;
      const d = toDateObj(item.createdAt);
      if (d && d.getFullYear() === curY && d.getMonth() === curM) {
        map[item.ruleId] = (map[item.ruleId] ?? 0) + item.actualKobo;
      }
    });

    if (Object.keys(map).length === 0 && transactions.length > 0) {
      transactions.forEach((t) => {
        if (t.status !== 'Successful') return;
        if (t.category !== 'wallet_allocation' && t.category !== 'beneficiary_transfer') return;
        const d = toDateObj(t.createdAt);
        if (!d || d.getFullYear() !== curY || d.getMonth() !== curM) return;
        const matchedRule = splitRules.find(
          (r) => r.destinationType === t.destinationType && r.destinationId === t.destinationId,
        );
        if (matchedRule) {
          map[matchedRule.id] = (map[matchedRule.id] ?? 0) + t.amountKobo;
        }
      });
    }
    return map;
  }, [executionItems, transactions, splitRules]);

  // Available salary balance for Manual Run Now
  const availableFundsKobo = salaryAccount?.balanceKobo ?? 0;
  const manualPreview = useMemo(() => {
    if (availableFundsKobo <= 0) return null;
    return calculateSplitAllocation({
      originalSalaryKobo: availableFundsKobo,
      availableFundsKobo,
      rules: sortedRules,
      transferOutcomeOverrides: simOverrides,
    });
  }, [availableFundsKobo, sortedRules, simOverrides]);

  // Table filtering & pagination
  const filteredRules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedRules.filter((r) => {
      if (statusFilter === 'active' && r.status !== 'active') return false;
      if (statusFilter === 'paused' && r.status !== 'paused') return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.destinationName.toLowerCase().includes(q) ||
        r.destinationType.toLowerCase().includes(q)
      );
    });
  }, [sortedRules, searchQuery, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredRules.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRules = filteredRules.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const startEntry = filteredRules.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const endEntry = Math.min(filteredRules.length, safePage * PAGE_SIZE);

  const pageNumbers: number[] = [];
  for (let i = 1; i <= totalPages; i += 1) {
    if (i === 1 || i === totalPages || Math.abs(i - safePage) <= 1) {
      pageNumbers.push(i);
    }
  }

  const totalDestinationsCount = wallets.length + beneficiaries.length;

  async function handleSaveRule(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');

    const chosenId = destType === 'wallet' ? selectedWalletId : selectedBenId;
    const chosenName =
      destType === 'wallet'
        ? wallets.find((w) => w.id === chosenId)?.name
        : beneficiaries.find((b) => b.id === chosenId)?.name;

    if (!chosenId || !chosenName) {
      setError(
        destType === 'wallet'
          ? 'Create or select a Wallet first.'
          : 'Create or select a Beneficiary first.',
      );
      return;
    }

    if (!ruleName.trim()) {
      setError('Rule name is required.');
      return;
    }

    const prioNum = Number.parseInt(priority, 10);
    if (!Number.isInteger(prioNum) || prioNum < 1 || prioNum > 100) {
      setError('Priority must be between 1 and 100.');
      return;
    }

    let allocationValue = 0;
    try {
      allocationValue =
        method === 'percentage'
          ? parsePercentInputToBps(valueInput)
          : parseNairaInputToKobo(valueInput);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enter a valid allocation value.');
      return;
    }

    if (allocationValue <= 0) {
      setError('Allocation value must be greater than zero.');
      return;
    }

    setLoading(true);
    try {
      const existingForDest = splitRules.find(
        (r) => r.destinationType === destType && r.destinationId === chosenId,
      );
      await upsertSplitRule(profile.uid, {
        name: ruleName.trim(),
        destinationType: destType,
        destinationId: chosenId,
        destinationName: chosenName,
        allocationMethod: method,
        allocationValue,
        priority: prioNum,
        status: editingRule ? status : 'active',
      });
      await onRefresh();
      setModalOpen(false);
      setNotice(
        existingForDest
          ? `Updated split rule "${ruleName.trim()}" for ${chosenName}.`
          : `Activated split rule "${ruleName.trim()}".`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save split rule.');
    } finally {
      setLoading(false);
    }
  }

  async function handleToggleRuleStatus(rule: SplitRule) {
    setTogglingRuleId(rule.id);
    setError('');
    try {
      await upsertSplitRule(profile.uid, {
        name: rule.name,
        destinationType: rule.destinationType,
        destinationId: rule.destinationId,
        destinationName: rule.destinationName,
        allocationMethod: rule.allocationMethod,
        allocationValue: rule.allocationValue,
        priority: rule.priority,
        status: rule.status === 'active' ? 'paused' : 'active',
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update rule status.');
    } finally {
      setTogglingRuleId(null);
    }
  }

  async function handleConfirmRunNow() {
    if (profile.kycStatus !== 'Approved') {
      setError('Complete KYC verification before executing financial disbursements.');
      return;
    }
    setError('');
    setNotice('');
    setLoading(true);
    try {
      const idempotencyKey = `man_${profile.uid.slice(0, 8)}_${Date.now()}`;
      const res = await executeManualRunNow({
        uid: profile.uid,
        idempotencyKey,
        transferOutcomeOverrides: simOverrides,
      });
      await onRefresh();
      setShowRunModal(false);
      setNotice(
        `Manual split executed (${res.calculation.status}): ${formatKoboToNaira(res.calculation.allocatedAmountKobo)} allocated, ${formatKoboToNaira(res.calculation.remainingSalaryKobo)} remaining.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Manual split execution failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Page Title, Breadcrumb & Primary Action (Page 1) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight font-display">
            Split Rules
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
            <span className="text-slate-500 font-medium">Split Rules</span>
          </nav>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {availableFundsKobo > 0 && activeRules.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setError('');
                setSimOverrides({});
                setShowRunModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 whitespace-nowrap cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 text-[#33A7F5]" />
              <span>Run Now</span>
            </button>
          )}
          <button
            type="button"
            disabled={totalDestinationsCount === 0}
            onClick={openAddRuleModal}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white disabled:opacity-45 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add New Rule</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {notice}
        </div>
      )}

      {/* Main Outer White Card */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6 space-y-6">
        {/* Soft-Blue Monthly Salary Baseline & Multi-Segment Progress Card */}
        <div className="rounded-xl border border-[#E0F2FE] bg-gradient-to-b from-[#EFF8FF] to-[#F8FCFF] p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div>
              <div className="text-xs font-medium text-slate-600">Monthly Salary Baseline</div>
              <div className="mt-1.5 text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight font-mono-tabular">
                {formatKoboToNaira(latestSalaryKobo, {
                  showDecimals: latestSalaryKobo % 100 !== 0,
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-8">
              <div>
                <div className="text-xs font-medium text-slate-500">Total Allocated</div>
                <div className="mt-1 text-lg font-bold text-slate-900 font-mono-tabular">
                  {formatKoboToNaira(totalAllocatedBaselineKobo, {
                    showDecimals: totalAllocatedBaselineKobo % 100 !== 0,
                  })}
                </div>
              </div>
              <div>
                <div className="text-xs font-medium text-slate-500">Spend Account Remainder</div>
                <div className="mt-1 text-lg font-bold text-[#16A34A] font-mono-tabular">
                  {formatKoboToNaira(spendRemainderKobo, {
                    showDecimals: spendRemainderKobo % 100 !== 0,
                  })}
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600">
                Allocation Progress:{' '}
                <strong className="font-semibold text-slate-900">{allocationPct}% of Salary</strong>
              </span>
              <span className="text-slate-600 font-mono-tabular">
                {formatKoboToNaira(spendRemainderKobo, {
                  showDecimals: spendRemainderKobo % 100 !== 0,
                })}{' '}
                unallocated
              </span>
            </div>

            {/* Striped Multi-Segment Allocation Bar */}
            <div className="h-5 w-full rounded-md bg-slate-200/70 overflow-hidden flex">
              {progressSegments.map((seg) => (
                <div
                  key={seg.rule.id}
                  title={`${seg.rule.destinationName}: ${formatKoboToNaira(seg.amountKobo)}`}
                  className="h-full transition-all duration-300"
                  style={{
                    width: `${seg.widthPct}%`,
                    backgroundColor: seg.style.bg,
                    backgroundImage: `repeating-linear-gradient(-45deg, ${seg.style.bg}, ${seg.style.bg} 6px, ${seg.style.stripe} 6px, ${seg.style.stripe} 12px)`,
                  }}
                />
              ))}
            </div>

            {/* Segment Legend */}
            <div className="pt-1 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600">
              {activeRules.map((rule, idx) => {
                const style = BAR_SEGMENT_STYLES[idx % BAR_SEGMENT_STYLES.length];
                return (
                  <span key={rule.id} className="inline-flex items-center gap-2">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: style.dot }}
                    />
                    <span>{rule.destinationName}</span>
                  </span>
                );
              })}
              <span className="inline-flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-slate-300 shrink-0" />
                <span>Spend Balance</span>
              </span>
            </div>
          </div>
        </div>

        {/* Manual Run Now Review Panel */}
        {showRunModal && manualPreview && (
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Review &amp; Confirm Manual Split (Run Now)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Available Salary Funds:{' '}
                  <span className="font-mono-tabular font-semibold text-slate-900">
                    {formatKoboToNaira(availableFundsKobo)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowRunModal(false)}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-semibold text-slate-500">
                    <th className="py-2 pr-4">Priority</th>
                    <th className="py-2 pr-4">Rule &amp; Destination</th>
                    <th className="py-2 pr-4 text-right">Expected Allocation</th>
                    <th className="py-2 pr-4">Transfer Mode</th>
                    <th className="py-2">Projected Outcome</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {manualPreview.items.map((item) => (
                    <tr key={item.ruleId}>
                      <td className="py-2.5 pr-4 font-mono-tabular font-semibold">P{item.priority}</td>
                      <td className="py-2.5 pr-4">
                        <div className="font-medium text-slate-900">{item.ruleName}</div>
                        <div className="text-[11px] text-slate-500">{item.destinationName}</div>
                      </td>
                      <td className="py-2.5 pr-4 text-right font-mono-tabular">
                        {formatKoboToNaira(item.requestedKobo)}
                      </td>
                      <td className="py-2.5 pr-4">
                        {item.destinationType === 'beneficiary' ? (
                          <select
                            value={simOverrides[item.ruleId] ?? 'Successful'}
                            onChange={(e) =>
                              setSimOverrides((prev) => ({
                                ...prev,
                                [item.ruleId]: e.target.value as 'Successful' | 'Pending' | 'Failed',
                              }))
                            }
                            className="px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                          >
                            <option value="Successful">Successful</option>
                            <option value="Pending">Pending (Reconcilable)</option>
                            <option value="Failed">Failed (Retain Funds)</option>
                          </select>
                        ) : (
                          <span className="text-slate-500">Internal Ledger</span>
                        )}
                      </td>
                      <td className="py-2.5 font-medium">
                        {item.status === 'Successful' ? (
                          <span className="text-[#16A34A]">
                            Successful ({formatKoboToNaira(item.actualKobo)})
                          </span>
                        ) : item.status === 'Pending' ? (
                          <span className="text-[#D97706]">Pending Confirmation</span>
                        ) : item.status === 'Failed' ? (
                          <span className="text-[#DC2626]">Failed · {item.skipReason}</span>
                        ) : (
                          <span className="text-[#D97706]">Skipped · {item.skipReason}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-3 border-t border-slate-100">
              <div className="text-xs text-slate-600">
                Projected Allocated:{' '}
                <strong className="font-mono-tabular text-slate-900">
                  {formatKoboToNaira(manualPreview.allocatedAmountKobo)}
                </strong>{' '}
                · Remaining:{' '}
                <strong className="font-mono-tabular text-[#33A7F5]">
                  {formatKoboToNaira(manualPreview.remainingSalaryKobo)}
                </strong>
              </div>
              <button
                type="button"
                disabled={loading || profile.kycStatus !== 'Approved'}
                onClick={() => void handleConfirmRunNow()}
                className="px-4 py-2 text-xs font-semibold bg-[#33A7F5] text-white rounded-lg hover:bg-[#2295E8] disabled:opacity-50 cursor-pointer"
              >
                {loading ? 'Executing Split...' : 'Confirm & Execute Split'}
              </button>
            </div>
          </div>
        )}

        {/* All Salary Rules Table Card (Page 1) */}
        <div className="rounded-xl border border-slate-200/80 bg-white overflow-hidden">
          <div className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100">
            <h2 className="text-sm font-semibold text-slate-900">All Salary Rules</h2>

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
                    { id: 'active', label: 'Active' },
                    { id: 'paused', label: 'Paused' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setStatusFilter(opt.id);
                      setPage(1);
                    }}
                    className={`px-3 py-1 rounded-md cursor-pointer ${
                      statusFilter === opt.id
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
                  <th className="py-3 pr-4">Rule Name</th>
                  <th className="py-3 pr-4">Destination</th>
                  <th className="py-3 pr-4">Method</th>
                  <th className="py-3 pr-4">Date Created</th>
                  <th className="py-3 pr-4">Allocated This Month</th>
                  <th className="py-3 pr-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pagedRules.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-500">
                      {totalDestinationsCount === 0
                        ? 'Create a Wallet or Beneficiary in Destination first, then configure your split rules.'
                        : 'No split rules configured yet. Click + Add New Rule to automate your salary allocations.'}
                    </td>
                  </tr>
                ) : (
                  pagedRules.map((rule) => {
                    const matchedBen =
                      rule.destinationType === 'beneficiary'
                        ? beneficiaries.find((b) => b.id === rule.destinationId)
                        : undefined;
                    const destDisplay =
                      rule.destinationType === 'wallet'
                        ? `${rule.destinationName} (wallet)`
                        : matchedBen
                          ? `${rule.destinationName} (${matchedBen.bankName})`
                          : `${rule.destinationName} (beneficiary)`;
                    const monthAllocatedKobo = currentMonthAllocatedByRule[rule.id] ?? 0;

                    return (
                      <tr key={rule.id} className="hover:bg-slate-50/70">
                        <td className="py-3.5 pl-5 pr-2">
                          <span className="block w-3.5 h-3.5 rounded-[3px] border border-slate-200 bg-white" />
                        </td>
                        <td className="py-3.5 pr-4 font-medium text-slate-900">
                          <div className="flex items-center gap-2">
                            <span>{rule.name}</span>
                            {rule.status === 'paused' && (
                              <span className="px-2 py-0.5 rounded bg-amber-50 text-[#D97706] text-[10px] font-semibold">
                                Paused
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 pr-4 text-slate-700">{destDisplay}</td>
                        <td className="py-3.5 pr-4 font-mono-tabular font-medium text-slate-800">
                          {rule.allocationMethod === 'percentage'
                            ? formatBpsToPercent(rule.allocationValue)
                            : formatKoboToNaira(rule.allocationValue, {
                                showDecimals: rule.allocationValue % 100 !== 0,
                              })}
                        </td>
                        <td className="py-3.5 pr-4 text-slate-600 whitespace-nowrap">
                          {formatDateTimeLabel(rule.createdAt)}
                        </td>
                        <td className="py-3.5 pr-4 font-mono-tabular font-semibold text-slate-900">
                          {formatKoboToNaira(monthAllocatedKobo, {
                            showDecimals: monthAllocatedKobo % 100 !== 0,
                          })}
                        </td>
                        <td className="py-3.5 pr-5 text-right">
                          {confirmDeleteId === rule.id ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={async () => {
                                  await deleteSplitRule(rule.id);
                                  setConfirmDeleteId(null);
                                  await onRefresh();
                                }}
                                className="px-2 py-1 rounded bg-red-600 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1 rounded border border-slate-200 text-slate-600 text-[11px] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={togglingRuleId === rule.id}
                                onClick={() => void handleToggleRuleStatus(rule)}
                                aria-label={
                                  rule.status === 'active'
                                    ? `Pause ${rule.name}`
                                    : `Resume ${rule.name}`
                                }
                                title={rule.status === 'active' ? 'Pause rule' : 'Activate rule'}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                              >
                                {rule.status === 'active' ? (
                                  <Pause className="w-3.5 h-3.5" />
                                ) : (
                                  <Play className="w-3.5 h-3.5 text-[#16A34A]" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditRuleModal(rule)}
                                aria-label={`Edit ${rule.name}`}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-[#33A7F5] hover:bg-sky-50 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(rule.id)}
                                aria-label={`Delete ${rule.name}`}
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

          {/* Pagination Footer */}
          <div className="px-5 py-3.5 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-500">
            <span>
              {filteredRules.length === 0
                ? 'Showing 0 of 0 rule entries'
                : `Showing ${startEntry}–${endEntry} of ${filteredRules.length} rule entries`}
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
      </div>

      {/* CREATE / EDIT SPLIT RULE MODAL (Page 2) */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setModalOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="bg-white rounded-2xl max-w-xl w-full shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Wavy Grey Header Banner */}
            <div className="relative py-5 px-6 bg-[#F8FAFC] border-b border-slate-100 text-center overflow-hidden">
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
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close Create Split Rule"
                className="absolute right-4 top-4 z-10 p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-white/80 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
              <h3 className="relative z-10 text-base sm:text-lg font-semibold text-slate-900 tracking-tight">
                {editingRule ? 'Edit Split Rule' : 'Create Split Rule'}
              </h3>
              <p className="relative z-10 mt-1 text-xs text-slate-500">
                Configure automatic distribution of incoming funds accordingly
              </p>
            </div>

            <form onSubmit={handleSaveRule} className="p-6 space-y-5">
              {error && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {error}
                </div>
              )}

              {/* Row 1: Rule Name & Priority */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                <div className="sm:col-span-7">
                  <label htmlFor="sr-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Rule Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="sr-name"
                    type="text"
                    value={ruleName}
                    onChange={(e) => setRuleName(e.target.value)}
                    placeholder="e.g. Monthly Rent Reserve"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#33A7F5]"
                  />
                </div>

                <div className="sm:col-span-5">
                  <label htmlFor="sr-prio" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Priority
                  </label>
                  <select
                    id="sr-prio"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-white font-mono-tabular focus:outline-none focus:border-[#33A7F5]"
                  >
                    {Array.from({ length: 20 }, (_, i) => i + 1).map((p) => (
                      <option key={p} value={String(p)}>
                        {p === 1 ? '1 (Highest)' : String(p)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Row 2: Destination Type Radio Cards */}
              <div>
                <span className="block text-xs font-medium text-slate-700 mb-2">
                  Destination Type <span className="text-red-500">*</span>
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setDestType('wallet');
                      if (!selectedWalletId && wallets[0]) {
                        setSelectedWalletId(wallets[0].id);
                      }
                    }}
                    className={`p-3.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                      destType === 'wallet'
                        ? 'border-slate-900 bg-white shadow-xs'
                        : 'border-slate-200 bg-white hover:bg-slate-50/70'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-800 flex items-center justify-center shrink-0">
                        <WalletIcon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900">Move to Wallet</div>
                        <div className="text-[11px] text-slate-500 truncate">
                          Internal budget, savings account
                        </div>
                      </div>
                    </div>
                    <span
                      className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                        destType === 'wallet' ? 'border-slate-900' : 'border-slate-300'
                      }`}
                    >
                      {destType === 'wallet' && (
                        <span className="w-2 h-2 rounded-full bg-slate-900" />
                      )}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setDestType('beneficiary');
                      if (!selectedBenId && beneficiaries[0]) {
                        setSelectedBenId(beneficiaries[0].id);
                      }
                    }}
                    className={`p-3.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                      destType === 'beneficiary'
                        ? 'border-slate-900 bg-white shadow-xs'
                        : 'border-slate-200 bg-white hover:bg-slate-50/70'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-800 flex items-center justify-center shrink-0">
                        <Users className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900">
                          Send to Beneficiary
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          External bank payout
                        </div>
                      </div>
                    </div>
                    <span
                      className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                        destType === 'beneficiary' ? 'border-slate-900' : 'border-slate-300'
                      }`}
                    >
                      {destType === 'beneficiary' && (
                        <span className="w-2 h-2 rounded-full bg-slate-900" />
                      )}
                    </span>
                  </button>
                </div>
              </div>

              {/* Row 3: Select Wallet / Select Beneficiary */}
              {destType === 'wallet' ? (
                <div>
                  <label htmlFor="sr-wallet" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Select Wallet <span className="text-red-500">*</span>
                  </label>
                  {wallets.length === 0 ? (
                    <div className="p-3 rounded-xl border border-dashed border-slate-200 text-xs text-slate-500">
                      No wallets found. Create a wallet under Destination first.
                    </div>
                  ) : (
                    <select
                      id="sr-wallet"
                      value={selectedWalletId}
                      onChange={(e) => setSelectedWalletId(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-[#33A7F5]"
                    >
                      {wallets.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} (current bal: {formatKoboToNaira(w.balanceKobo, { showDecimals: true })})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ) : (
                <div>
                  <label htmlFor="sr-ben" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Select Beneficiary <span className="text-red-500">*</span>
                  </label>
                  {beneficiaries.length === 0 ? (
                    <div className="p-3 rounded-xl border border-dashed border-slate-200 text-xs text-slate-500">
                      No beneficiaries found. Add a beneficiary under Destination first.
                    </div>
                  ) : (
                    <select
                      id="sr-ben"
                      value={selectedBenId}
                      onChange={(e) => setSelectedBenId(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-[#33A7F5]"
                    >
                      {beneficiaries.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.bankName} · {b.maskedAccountNumber})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              {/* Row 4: Allocation Method & Value */}
              <div className="space-y-2.5">
                <span className="block text-xs font-medium text-slate-700">
                  Allocation Method &amp; Value <span className="text-red-500">*</span>
                </span>

                <div className="inline-flex p-1 bg-slate-100 rounded-lg text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setMethod('fixed')}
                    className={`px-3.5 py-1.5 rounded-md cursor-pointer ${
                      method === 'fixed'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Fix Amount (₦)
                  </button>
                  <button
                    type="button"
                    onClick={() => setMethod('percentage')}
                    className={`px-3.5 py-1.5 rounded-md cursor-pointer ${
                      method === 'percentage'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Percentage (%)
                  </button>
                </div>

                <input
                  id="sr-val"
                  type="text"
                  inputMode="decimal"
                  value={valueInput}
                  onChange={(e) => setValueInput(e.target.value)}
                  placeholder={method === 'percentage' ? 'e.g. 15' : 'e.g. ₦30,000'}
                  className="w-full px-3.5 py-2.5 text-sm font-mono-tabular border border-slate-200 rounded-xl focus:outline-none focus:border-[#33A7F5]"
                />
              </div>

              {editingRule && (
                <div>
                  <span className="block text-xs font-medium text-slate-700 mb-1.5">Rule Status</span>
                  <div className="inline-flex p-1 bg-slate-100 rounded-lg text-xs font-medium">
                    <button
                      type="button"
                      onClick={() => setStatus('active')}
                      className={`px-3.5 py-1.5 rounded-md cursor-pointer ${
                        status === 'active'
                          ? 'bg-white text-[#16A34A] shadow-xs font-semibold'
                          : 'text-slate-600'
                      }`}
                    >
                      Active
                    </button>
                    <button
                      type="button"
                      onClick={() => setStatus('paused')}
                      className={`px-3.5 py-1.5 rounded-md cursor-pointer ${
                        status === 'paused'
                          ? 'bg-white text-[#D97706] shadow-xs font-semibold'
                          : 'text-slate-600'
                      }`}
                    >
                      Paused
                    </button>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={
                  loading ||
                  (destType === 'wallet' && wallets.length === 0) ||
                  (destType === 'beneficiary' && beneficiaries.length === 0)
                }
                className="w-full py-3 px-4 rounded-xl bg-[#33A7F5] hover:bg-[#2295E8] text-sm font-semibold text-white disabled:opacity-50 cursor-pointer"
              >
                {loading
                  ? 'Saving...'
                  : editingRule
                    ? 'Update Split Rule'
                    : 'Activate Split Rule'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
