import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Briefcase,
  Check,
  CheckCircle2,
  ChevronDown,
  FileText,
  Loader2,
  Share2,
  Wallet as WalletIcon,
  X,
} from 'lucide-react';
import {
  formatKoboToNaira,
  parseNairaInputToKobo,
  parsePercentInputToBps,
} from '../domain/currency.ts';
import {
  BENEFICIARY_CATEGORIES,
  NIGERIAN_BANKS,
  WALLET_CATEGORIES,
  type AllocationMethod,
  type Beneficiary,
  type DestinationType,
  type SplitRule,
  type UserProfile,
  type Wallet,
  type WalletAccentColor,
} from '../domain/types.ts';
import {
  createBeneficiary,
  createWallet,
  resolveNigerianBankAccount,
  updateUserProfile,
  upsertSplitRule,
} from '../services/paysplitService.ts';
import { SearchableBankSelect } from './SearchableBankSelect.tsx';

export type ChecklistStepNumber = 1 | 2 | 3 | 4;

interface SetupChecklistModalProps {
  open: boolean;
  uid: string;
  profile: UserProfile;
  wallets: Wallet[];
  beneficiaries: Beneficiary[];
  splitRules: SplitRule[];
  initialStep?: ChecklistStepNumber;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

const ACCENT_OPTIONS: Array<{
  value: WalletAccentColor;
  label: string;
  dotClass: string;
}> = [
  { value: 'green', label: 'Green', dotClass: 'bg-[#16A34A]' },
  { value: 'orange', label: 'Orange', dotClass: 'bg-[#F97316]' },
  { value: 'purple', label: 'Purple', dotClass: 'bg-[#7C3AED]' },
  { value: 'blue', label: 'Blue', dotClass: 'bg-[#33A7F5]' },
];

function formatOrdinalDay(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

export function SetupChecklistModal({
  open,
  uid,
  profile,
  wallets,
  beneficiaries,
  splitRules,
  initialStep = 1,
  onClose,
  onRefresh,
}: SetupChecklistModalProps) {
  const [step, setStep] = useState<ChecklistStepNumber>(initialStep);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Session caches for newly created Firestore records so Step 4 sees them immediately
  const [sessionWallets, setSessionWallets] = useState<Wallet[]>([]);
  const [sessionBeneficiaries, setSessionBeneficiaries] = useState<Beneficiary[]>([]);

  // Step 1: Salary Income Source (never prefilled with demo data)
  const [employerName, setEmployerName] = useState('');
  const [salaryAmountInput, setSalaryAmountInput] = useState('');
  const [paydayDay, setPaydayDay] = useState('');

  // Step 2: Create First Wallet
  const [walletName, setWalletName] = useState('');
  const [walletCategory, setWalletCategory] = useState<string>(WALLET_CATEGORIES[0]);
  const [walletTargetInput, setWalletTargetInput] = useState('');
  const [walletAccent, setWalletAccent] = useState<WalletAccentColor>('green');
  const [accentMenuOpen, setAccentMenuOpen] = useState(false);
  const [noTargetAmount, setNoTargetAmount] = useState(false);
  const accentDropdownRef = useRef<HTMLDivElement | null>(null);

  // Step 3: Create First Recipient/Beneficiary
  const [benBankCode, setBenBankCode] = useState('');
  const [benAccountNumber, setBenAccountNumber] = useState('');
  const [benCategory, setBenCategory] = useState<string>('Emergency');
  const [benNarration, setBenNarration] = useState('');
  const [resolvedAccountName, setResolvedAccountName] = useState('');
  const [resolvingAccount, setResolvingAccount] = useState(false);
  const [resolveError, setResolveError] = useState('');

  // Step 4: Create First Split Rule
  const [ruleName, setRuleName] = useState('');
  const [rulePriority, setRulePriority] = useState('10');
  const [ruleDestType, setRuleDestType] = useState<DestinationType>('wallet');
  const [ruleDestId, setRuleDestId] = useState('');
  const [ruleMethod, setRuleMethod] = useState<AllocationMethod>('percentage');
  const [ruleValueInput, setRuleValueInput] = useState('');

  // Merge persisted records with session records cleanly (deduped by id)
  const allWallets = useMemo(() => {
    const map = new Map<string, Wallet>();
    for (const w of wallets) map.set(w.id, w);
    for (const w of sessionWallets) map.set(w.id, w);
    return Array.from(map.values());
  }, [wallets, sessionWallets]);

  const allBeneficiaries = useMemo(() => {
    const map = new Map<string, Beneficiary>();
    for (const b of beneficiaries) map.set(b.id, b);
    for (const b of sessionBeneficiaries) map.set(b.id, b);
    return Array.from(map.values());
  }, [beneficiaries, sessionBeneficiaries]);

  const incomeDone = Boolean(
    profile.employerName?.trim() ||
      (profile.expectedMonthlySalaryKobo ?? 0) > 0 ||
      profile.expectedSalaryDate?.trim(),
  );
  const walletDone = allWallets.length > 0;
  const recipientDone = allBeneficiaries.length > 0;
  const rulesDone = splitRules.length > 0;

  const completedLevelsCount =
    (incomeDone ? 1 : 0) +
    (walletDone ? 1 : 0) +
    (recipientDone ? 1 : 0) +
    (rulesDone ? 1 : 0);

  // Sync modal state only on open
  useEffect(() => {
    if (!open) return;
    setStep(initialStep);
    setError('');
    setEmployerName(profile.employerName ?? '');
    setSalaryAmountInput(
      profile.expectedMonthlySalaryKobo && profile.expectedMonthlySalaryKobo > 0
        ? String(Math.round(profile.expectedMonthlySalaryKobo / 100))
        : '',
    );
    setPaydayDay(profile.expectedSalaryDate ?? '');
    setAccentMenuOpen(false);
  }, [
    open,
    initialStep,
    profile.employerName,
    profile.expectedMonthlySalaryKobo,
    profile.expectedSalaryDate,
  ]);

  // Keep Step 4 destination selection valid when switching destination type or creating destinations
  useEffect(() => {
    if (ruleDestType === 'wallet') {
      if (allWallets.length === 0) {
        if (ruleDestId !== '') setRuleDestId('');
        return;
      }
      if (!allWallets.some((w) => w.id === ruleDestId)) {
        setRuleDestId(allWallets[0].id);
      }
    } else {
      if (allBeneficiaries.length === 0) {
        if (ruleDestId !== '') setRuleDestId('');
        return;
      }
      if (!allBeneficiaries.some((b) => b.id === ruleDestId)) {
        setRuleDestId(allBeneficiaries[0].id);
      }
    }
  }, [ruleDestType, allWallets, allBeneficiaries, ruleDestId]);

  // Escape key closes modal
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  // Close accent color menu on outside click
  useEffect(() => {
    if (!accentMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (
        accentDropdownRef.current &&
        !accentDropdownRef.current.contains(e.target as Node)
      ) {
        setAccentMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [accentMenuOpen]);

  // Live Paystack bank account lookup in Step 3
  useEffect(() => {
    const digits = benAccountNumber.replace(/\D/g, '');
    if (!open || !benBankCode || digits.length !== 10) {
      setResolvedAccountName('');
      setResolveError('');
      setResolvingAccount(false);
      return;
    }

    let cancelled = false;
    setResolvingAccount(true);
    setResolveError('');

    const timer = window.setTimeout(() => {
      void resolveNigerianBankAccount(digits, benBankCode)
        .then((res) => {
          if (cancelled) return;
          setResolvedAccountName(res.accountName);
          setResolveError('');
        })
        .catch((err) => {
          if (cancelled) return;
          setResolvedAccountName('');
          setResolveError(
            err instanceof Error
              ? err.message
              : 'Unable to verify bank account details.',
          );
        })
        .finally(() => {
          if (!cancelled) setResolvingAccount(false);
        });
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, benBankCode, benAccountNumber]);

  if (!open) return null;

  const currentAccentOption =
    ACCENT_OPTIONS.find((opt) => opt.value === walletAccent) ?? ACCENT_OPTIONS[0];

  const handleStep1Next = async () => {
    setError('');
    const trimmedEmployer = employerName.trim();
    const cleanedSalary = salaryAmountInput.trim();
    const trimmedPayday = paydayDay.trim();

    if (!trimmedEmployer && !cleanedSalary && !trimmedPayday) {
      if (incomeDone) {
        setStep(2);
        return;
      }
      setError(
        'Enter your employer or expected monthly salary, or click Skip to set this later.',
      );
      return;
    }

    let salaryKobo: number | undefined;
    if (cleanedSalary) {
      try {
        salaryKobo = parseNairaInputToKobo(cleanedSalary);
      } catch {
        setError('Enter a valid monthly salary amount in Naira.');
        return;
      }
      if (salaryKobo <= 0) {
        setError('Monthly salary amount must be greater than zero.');
        return;
      }
    }

    setBusy(true);
    try {
      const updates: Parameters<typeof updateUserProfile>[1] = {};
      if (trimmedEmployer) updates.employerName = trimmedEmployer.slice(0, 120);
      if (salaryKobo !== undefined) updates.expectedMonthlySalaryKobo = salaryKobo;
      if (trimmedPayday) updates.expectedSalaryDate = trimmedPayday.slice(0, 20);

      if (Object.keys(updates).length > 0) {
        await updateUserProfile(uid, updates);
        await onRefresh();
      }
      setStep(2);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save salary details.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleStep2Next = async () => {
    setError('');
    const trimmedName = walletName.trim();

    if (!trimmedName) {
      if (walletDone) {
        setStep(3);
        return;
      }
      setError('Enter a wallet name or click "Skip this step" to add one later.');
      return;
    }

    if (trimmedName.length > 80) {
      setError('Wallet name must be 80 characters or fewer.');
      return;
    }

    let targetKobo = 0;
    if (!noTargetAmount && walletTargetInput.trim()) {
      try {
        targetKobo = parseNairaInputToKobo(walletTargetInput.trim());
      } catch {
        setError('Enter a valid budget target amount in Naira.');
        return;
      }
    }

    setBusy(true);
    try {
      const created = await createWallet(uid, {
        name: trimmedName,
        category: walletCategory || WALLET_CATEGORIES[0],
        description: '',
        targetKobo,
        accentColor: walletAccent,
      });
      setSessionWallets((prev) => [...prev, created]);
      setRuleDestType('wallet');
      setRuleDestId(created.id);
      setWalletName('');
      setWalletTargetInput('');
      setNoTargetAmount(false);
      await onRefresh();
      setStep(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create wallet.');
    } finally {
      setBusy(false);
    }
  };

  const handleStep3Next = async () => {
    setError('');
    const digits = benAccountNumber.replace(/\D/g, '');
    const hasAnyInput = Boolean(benBankCode || digits || benNarration.trim());

    if (!hasAnyInput) {
      if (recipientDone) {
        setStep(4);
        return;
      }
      setError(
        'Select a bank and enter a 10-digit account number, or click "Skip this step".',
      );
      return;
    }

    if (!benBankCode) {
      setError('Select the recipient bank.');
      return;
    }

    if (digits.length !== 10) {
      setError('Enter a valid 10-digit Nigerian bank account number.');
      return;
    }

    if (resolvingAccount) {
      setError('Please wait for account verification to finish.');
      return;
    }

    if (!resolvedAccountName.trim()) {
      setError(
        resolveError ||
          'Verify the 10-digit account number before saving this recipient.',
      );
      return;
    }

    const bank = NIGERIAN_BANKS.find((b) => b.code === benBankCode);
    if (!bank) {
      setError('Selected bank is invalid.');
      return;
    }

    setBusy(true);
    try {
      const created = await createBeneficiary(uid, {
        name: resolvedAccountName.trim().slice(0, 80),
        category: benCategory || 'Emergency',
        bankName: bank.name,
        bankCode: bank.code,
        accountNumber: digits,
        accountName: resolvedAccountName.trim().slice(0, 120),
        narration: benNarration.trim().slice(0, 140),
      });
      setSessionBeneficiaries((prev) => [...prev, created]);
      if (allWallets.length === 0) {
        setRuleDestType('beneficiary');
        setRuleDestId(created.id);
      }
      setBenBankCode('');
      setBenAccountNumber('');
      setBenNarration('');
      setResolvedAccountName('');
      await onRefresh();
      setStep(4);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save beneficiary.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteSetup = async () => {
    setError('');
    const trimmedRuleName = ruleName.trim();
    const cleanedValue = ruleValueInput.trim();

    // If the user already has at least one rule and left the form blank, complete onboarding
    if (!trimmedRuleName && !cleanedValue && rulesDone) {
      setBusy(true);
      try {
        if (!profile.onboardingCompleted) {
          await updateUserProfile(uid, { onboardingCompleted: true });
          await onRefresh();
        }
        onClose();
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to complete onboarding setup.',
        );
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!trimmedRuleName) {
      setError('Enter a rule name (e.g., Rent Reserve or Family Support).');
      return;
    }
    if (trimmedRuleName.length > 80) {
      setError('Rule name must be 80 characters or fewer.');
      return;
    }

    const priorityNum = Number.parseInt(rulePriority, 10);
    if (!Number.isFinite(priorityNum) || priorityNum < 1 || priorityNum > 100) {
      setError('Priority must be a whole number between 1 and 100.');
      return;
    }

    const selectedDest =
      ruleDestType === 'wallet'
        ? allWallets.find((w) => w.id === ruleDestId)
        : allBeneficiaries.find((b) => b.id === ruleDestId);

    if (!selectedDest) {
      setError(
        ruleDestType === 'wallet'
          ? 'Create or select a destination wallet in Level 2 first.'
          : 'Create or select a beneficiary in Level 3 first.',
      );
      return;
    }

    if (!cleanedValue) {
      setError(
        ruleMethod === 'fixed'
          ? 'Enter a fixed Naira allocation amount.'
          : 'Enter a percentage allocation value (1% - 100%).',
      );
      return;
    }

    let allocationValue = 0;
    try {
      allocationValue =
        ruleMethod === 'fixed'
          ? parseNairaInputToKobo(cleanedValue)
          : parsePercentInputToBps(cleanedValue);
    } catch {
      setError(
        ruleMethod === 'fixed'
          ? 'Enter a valid Naira amount.'
          : 'Enter a valid percentage between 0.01% and 100%.',
      );
      return;
    }

    if (allocationValue <= 0) {
      setError('Allocation value must be greater than zero.');
      return;
    }
    if (ruleMethod === 'percentage' && allocationValue > 10000) {
      setError('Percentage allocation cannot exceed 100%.');
      return;
    }

    setBusy(true);
    try {
      await upsertSplitRule(uid, {
        name: trimmedRuleName,
        destinationType: ruleDestType,
        destinationId: selectedDest.id,
        destinationName: selectedDest.name.slice(0, 120),
        allocationMethod: ruleMethod,
        allocationValue,
        priority: priorityNum,
        status: 'active',
      });
      await updateUserProfile(uid, { onboardingCompleted: true });
      await onRefresh();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save split rule.',
      );
    } finally {
      setBusy(false);
    }
  };

  const stepperNodes: Array<{
    num: ChecklistStepNumber;
    label: string;
    done: boolean;
    Icon: typeof Briefcase;
  }> = [
    { num: 1, label: 'Salary Info', done: incomeDone, Icon: Briefcase },
    { num: 2, label: 'Savings Vault', done: walletDone, Icon: WalletIcon },
    { num: 3, label: 'Beneficiary', done: recipientDone, Icon: FileText },
    { num: 4, label: 'Split Strategy', done: rulesDone, Icon: Share2 },
  ];

  const beneficiaryCategoryOptions = Array.from(
    new Set(['Emergency', ...BENEFICIARY_CATEGORIES]),
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="setup-checklist-modal-title"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="bg-white rounded-2xl max-w-[600px] w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl border border-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Curved Grey Gradient Header */}
        <div className="relative bg-gradient-to-b from-[#E9EDF2] via-[#F4F6F9] to-white pt-6 pb-4 px-5 sm:px-8 shrink-0 overflow-hidden">
          {/* Subtle Metallic Curved Wave Accent */}
          <svg
            aria-hidden="true"
            viewBox="0 0 600 120"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-x-0 top-0 w-full h-28 opacity-75"
          >
            <path
              d="M0,0 L600,0 L600,56 C470,18 330,104 180,68 C95,48 38,68 0,92 Z"
              fill="#DCE3EC"
            />
            <path
              d="M0,0 L600,0 L600,34 C465,78 340,14 195,46 C95,68 35,44 0,58 Z"
              fill="#E5EBF2"
            />
          </svg>

          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close setup checklist"
            className="relative z-10 ml-auto flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-white/70 transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="relative z-10 text-center -mt-2">
            <h2
              id="setup-checklist-modal-title"
              className="text-xl sm:text-[22px] font-semibold text-slate-900 tracking-tight"
            >
              Configure your Salary Partitions
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              Complete 4 setup levels to activate automated payroll distribution.
            </p>
            <p className="text-xs font-medium text-slate-600 mt-1.5">
              {completedLevelsCount} of 4 levels completed
            </p>
          </div>
        </div>

        {/* 4-Level Stepper */}
        <div className="px-4 sm:px-8 pt-2 pb-4 border-b border-slate-100 shrink-0 bg-white">
          <div className="flex items-start justify-between">
            {stepperNodes.map((node, index) => {
              const isActive = step === node.num;
              const isReached = node.num <= step || node.done;
              const lineActive = index < step - 1;
              const hasActiveEndpointDot = index === step - 1 && step < 4;

              return (
                <div key={node.num} className="contents">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setError('');
                      setStep(node.num);
                    }}
                    className="flex flex-col items-center gap-1.5 min-w-[66px] sm:min-w-[82px] group cursor-pointer focus:outline-none disabled:cursor-not-allowed"
                  >
                    <div
                      className={`relative w-11 h-11 rounded-xl flex items-center justify-center transition-all ${
                        isActive
                          ? 'bg-[#D8EFFD] text-[#33A7F5] ring-2 ring-[#33A7F5]/30'
                          : isReached
                            ? 'bg-[#D8EFFD] text-[#33A7F5]'
                            : 'bg-slate-50 border border-slate-200 text-slate-400 group-hover:border-slate-300'
                      }`}
                    >
                      <node.Icon className="w-5 h-5" />
                      {node.done && (
                        <span
                          title={`${node.label} completed`}
                          className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-[#16A34A] border-2 border-white text-white flex items-center justify-center shadow-xs"
                        >
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </span>
                      )}
                    </div>
                    <span
                      className={`text-[11px] sm:text-xs text-center leading-tight transition-colors ${
                        isActive || node.done
                          ? 'font-semibold text-slate-900'
                          : 'font-medium text-slate-400'
                      }`}
                    >
                      {node.label}
                    </span>
                  </button>

                  {index < stepperNodes.length - 1 && (
                    <div className="flex-1 flex items-center mt-5 px-1 sm:px-2">
                      <div
                        className={`relative w-full h-[2px] rounded-full transition-colors ${
                          lineActive ? 'bg-[#33A7F5]' : 'bg-slate-200'
                        }`}
                      >
                        {hasActiveEndpointDot && (
                          <>
                            <div className="absolute left-0 top-0 h-[2px] w-1/2 bg-[#33A7F5] rounded-full" />
                            <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-[#33A7F5]" />
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Scrollable Step Body */}
        <div className="p-5 sm:p-7 overflow-y-auto flex-1 space-y-5 bg-white">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs sm:text-sm text-red-700">
              {error}
            </div>
          )}

          {/* LEVEL 1: Salary Income Source */}
          {step === 1 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Salary Income Source
                </h3>
                {incomeDone && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[#16A34A]">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Saved
                  </span>
                )}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="checklist-employer"
                  className="block text-xs font-medium text-slate-700"
                >
                  Employer
                </label>
                <input
                  id="checklist-employer"
                  type="text"
                  value={employerName}
                  onChange={(e) => setEmployerName(e.target.value)}
                  placeholder="e.g. Talent Nation"
                  maxLength={120}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="checklist-monthly-salary"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Monthly Salary Amount
                  </label>
                  <input
                    id="checklist-monthly-salary"
                    type="text"
                    inputMode="decimal"
                    value={salaryAmountInput}
                    onChange={(e) => setSalaryAmountInput(e.target.value)}
                    placeholder="e.g. ₦850,000"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 font-mono-tabular focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="checklist-payday"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Expected Payday Day of Month
                  </label>
                  <select
                    id="checklist-payday"
                    value={paydayDay}
                    onChange={(e) => setPaydayDay(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                  >
                    <option value="">Select day of month</option>
                    {Array.from({ length: 31 }, (_, i) => {
                      const label = formatOrdinalDay(i + 1);
                      return (
                        <option key={label} value={label}>
                          {label}
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* LEVEL 2: Create First Wallet */}
          {step === 2 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Create First Wallet
                </h3>
                {walletDone && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[#16A34A]">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {allWallets.length} wallet{allWallets.length === 1 ? '' : 's'} ready
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="checklist-wallet-name"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Wallet Name *
                  </label>
                  <input
                    id="checklist-wallet-name"
                    type="text"
                    value={walletName}
                    onChange={(e) => setWalletName(e.target.value)}
                    placeholder="e.g Children school fees"
                    maxLength={80}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="checklist-wallet-category"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Select Category
                  </label>
                  <select
                    id="checklist-wallet-category"
                    value={walletCategory}
                    onChange={(e) => setWalletCategory(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                  >
                    {WALLET_CATEGORIES.map((category) => (
                      <option key={category} value={category}>
                        {category}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="checklist-wallet-target"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Budget Target Amount (₦)
                  </label>
                  <input
                    id="checklist-wallet-target"
                    type="text"
                    inputMode="decimal"
                    disabled={noTargetAmount}
                    value={noTargetAmount ? '' : walletTargetInput}
                    onChange={(e) => setWalletTargetInput(e.target.value)}
                    placeholder={
                      noTargetAmount ? 'No targeted amount' : 'e.g ₦1,500,000'
                    }
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 font-mono-tabular disabled:bg-slate-50 disabled:text-slate-400 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                  />
                </div>

                <div className="space-y-1.5 relative" ref={accentDropdownRef}>
                  <span className="block text-xs font-medium text-slate-700">
                    Accent Color
                  </span>
                  <button
                    type="button"
                    onClick={() => setAccentMenuOpen((v) => !v)}
                    aria-expanded={accentMenuOpen}
                    aria-haspopup="listbox"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 bg-white text-sm text-slate-900 flex items-center justify-between gap-2 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15 cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <span
                        className={`w-4 h-4 rounded-full ${currentAccentOption.dotClass}`}
                      />
                      <span>{currentAccentOption.label}</span>
                    </span>
                    <ChevronDown className="w-4 h-4 text-slate-400" />
                  </button>

                  {accentMenuOpen && (
                    <div
                      role="listbox"
                      aria-label="Wallet accent color"
                      className="absolute z-20 left-0 right-0 mt-1 rounded-xl border border-slate-200 bg-white shadow-lg py-1"
                    >
                      {ACCENT_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          role="option"
                          aria-selected={walletAccent === opt.value}
                          onClick={() => {
                            setWalletAccent(opt.value);
                            setAccentMenuOpen(false);
                          }}
                          className={`w-full px-3.5 py-2 text-left text-sm flex items-center justify-between hover:bg-slate-50 cursor-pointer ${
                            walletAccent === opt.value
                              ? 'bg-sky-50/70 font-medium text-slate-900'
                              : 'text-slate-700'
                          }`}
                        >
                          <span className="flex items-center gap-2.5">
                            <span
                              className={`w-4 h-4 rounded-full ${opt.dotClass}`}
                            />
                            <span>{opt.label}</span>
                          </span>
                          {walletAccent === opt.value && (
                            <Check className="w-3.5 h-3.5 text-[#33A7F5]" />
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={noTargetAmount}
                    onChange={(e) => setNoTargetAmount(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-[#33A7F5] focus:ring-[#33A7F5]"
                  />
                  <span>No Targeted Amount</span>
                </label>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setError('');
                    setStep(3);
                  }}
                  className="text-xs font-medium text-slate-500 hover:text-slate-900 underline-offset-2 hover:underline cursor-pointer"
                >
                  Skip this step
                </button>
              </div>
            </div>
          )}

          {/* LEVEL 3: Create First Recipient/Beneficiary */}
          {step === 3 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Create First Recipient/Beneficiary
                </h3>
                {recipientDone && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[#16A34A]">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {allBeneficiaries.length} saved
                  </span>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="checklist-bank-name"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Bank Name *
                  </label>
                  <SearchableBankSelect
                    id="checklist-bank-name"
                    value={benBankCode}
                    onChange={setBenBankCode}
                    placeholder="e.g. Access Bank, Moniepoint, PalmPay..."
                    inputClassName="w-full pl-9 pr-9 py-2.5 rounded-lg border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="checklist-account-number"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Account Number (10 Digits)
                    </label>
                    <input
                      id="checklist-account-number"
                      type="text"
                      inputMode="numeric"
                      maxLength={10}
                      value={benAccountNumber}
                      onChange={(e) =>
                        setBenAccountNumber(e.target.value.replace(/\D/g, '').slice(0, 10))
                      }
                      placeholder="e.g 1234567898"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 font-mono-tabular focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="checklist-ben-category"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Select Category
                    </label>
                    <select
                      id="checklist-ben-category"
                      value={benCategory}
                      onChange={(e) => setBenCategory(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                    >
                      {beneficiaryCategoryOptions.map((category) => (
                        <option key={category} value={category}>
                          {category}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Live Bank Account Name Lookup Output */}
                {resolvingAccount && (
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#33A7F5]" />
                    <span>Verifying account name...</span>
                  </div>
                )}

                {!resolvingAccount && resolvedAccountName && (
                  <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#F0FDF4] border border-[#DCFCE7] text-xs font-medium text-[#16A34A]">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{resolvedAccountName}</span>
                  </div>
                )}

                {!resolvingAccount && resolveError && (
                  <div className="space-y-2">
                    <div className="text-xs text-amber-700">{resolveError}</div>
                    <input
                      id="checklist-ben-account-name"
                      type="text"
                      value={resolvedAccountName}
                      onChange={(e) => setResolvedAccountName(e.target.value)}
                      placeholder="Enter account holder name manually"
                      maxLength={120}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <label
                    htmlFor="checklist-ben-narration"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Payment Narration / Reference Note (optional)
                  </label>
                  <input
                    id="checklist-ben-narration"
                    type="text"
                    value={benNarration}
                    onChange={(e) => setBenNarration(e.target.value)}
                    placeholder="e.g., payment for rent"
                    maxLength={140}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setError('');
                    setStep(4);
                  }}
                  className="text-xs font-medium text-slate-500 hover:text-slate-900 underline-offset-2 hover:underline cursor-pointer"
                >
                  Skip this step
                </button>
              </div>
            </div>
          )}

          {/* LEVEL 4: Create First Split Rule */}
          {step === 4 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Create First Split Rule
                </h3>
                {rulesDone && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[#16A34A]">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {splitRules.length} rule{splitRules.length === 1 ? '' : 's'} active
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="checklist-rule-name"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Rule Name *
                  </label>
                  <input
                    id="checklist-rule-name"
                    type="text"
                    value={ruleName}
                    onChange={(e) => setRuleName(e.target.value)}
                    placeholder="e.g. Monthly Rent Reserve"
                    maxLength={80}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="checklist-rule-priority"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Priority
                  </label>
                  <input
                    id="checklist-rule-priority"
                    type="number"
                    min={1}
                    max={100}
                    value={rulePriority}
                    onChange={(e) => setRulePriority(e.target.value)}
                    placeholder="10"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 font-mono-tabular focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <span className="block text-xs font-medium text-slate-700">
                  Destination Type *
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setRuleDestType('wallet')}
                    className={`p-3.5 rounded-xl border text-left flex items-start justify-between gap-3 transition-all cursor-pointer ${
                      ruleDestType === 'wallet'
                        ? 'border-[#33A7F5] bg-[#F4F9FF]'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        Move to Wallet
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Internal budget, savings account.
                      </div>
                    </div>
                    <span
                      className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                        ruleDestType === 'wallet'
                          ? 'border-slate-900 bg-slate-900'
                          : 'border-slate-300 bg-white'
                      }`}
                    >
                      {ruleDestType === 'wallet' && (
                        <span className="w-1.5 h-1.5 rounded-full bg-white" />
                      )}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setRuleDestType('beneficiary')}
                    className={`p-3.5 rounded-xl border text-left flex items-start justify-between gap-3 transition-all cursor-pointer ${
                      ruleDestType === 'beneficiary'
                        ? 'border-[#33A7F5] bg-[#F4F9FF]'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        Send to Beneficiary
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        External bank payout
                      </div>
                    </div>
                    <span
                      className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                        ruleDestType === 'beneficiary'
                          ? 'border-slate-900 bg-slate-900'
                          : 'border-slate-300 bg-white'
                      }`}
                    >
                      {ruleDestType === 'beneficiary' && (
                        <span className="w-1.5 h-1.5 rounded-full bg-white" />
                      )}
                    </span>
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="checklist-rule-dest"
                  className="block text-xs font-medium text-slate-700"
                >
                  {ruleDestType === 'wallet'
                    ? 'Select Wallet *'
                    : 'Select Beneficiary *'}
                </label>

                {ruleDestType === 'wallet' ? (
                  allWallets.length > 0 ? (
                    <select
                      id="checklist-rule-dest"
                      value={ruleDestId}
                      onChange={(e) => setRuleDestId(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                    >
                      {allWallets.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} (current bal:{' '}
                          {formatKoboToNaira(w.balanceKobo, {
                            showDecimals: w.balanceKobo % 100 !== 0,
                          })}
                          )
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-3 text-xs text-slate-600">
                      <span>No wallets created yet.</span>
                      <button
                        type="button"
                        onClick={() => {
                          setError('');
                          setStep(2);
                        }}
                        className="font-semibold text-[#33A7F5] hover:underline cursor-pointer"
                      >
                        Create Wallet in Step 2
                      </button>
                    </div>
                  )
                ) : allBeneficiaries.length > 0 ? (
                  <select
                    id="checklist-rule-dest"
                    value={ruleDestId}
                    onChange={(e) => setRuleDestId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                  >
                    {allBeneficiaries.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.bankName} - {b.maskedAccountNumber})
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-3 text-xs text-slate-600">
                    <span>No beneficiaries saved yet.</span>
                    <button
                      type="button"
                      onClick={() => {
                        setError('');
                        setStep(3);
                      }}
                      className="font-semibold text-[#33A7F5] hover:underline cursor-pointer"
                    >
                      Add Beneficiary in Step 3
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-slate-700">
                  Allocation Method &amp; Value *
                </span>
                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="grid grid-cols-2 rounded-lg border border-slate-200 p-1 bg-slate-50 sm:w-[270px] shrink-0">
                    <button
                      type="button"
                      onClick={() => setRuleMethod('fixed')}
                      className={`py-2 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        ruleMethod === 'fixed'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-500 hover:text-slate-900'
                      }`}
                    >
                      Fix Amount (₦)
                    </button>
                    <button
                      type="button"
                      onClick={() => setRuleMethod('percentage')}
                      className={`py-2 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        ruleMethod === 'percentage'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-500 hover:text-slate-900'
                      }`}
                    >
                      Percentage (%)
                    </button>
                  </div>

                  <input
                    id="checklist-rule-value"
                    type="text"
                    inputMode="decimal"
                    value={ruleValueInput}
                    onChange={(e) => setRuleValueInput(e.target.value)}
                    placeholder={
                      ruleMethod === 'fixed' ? 'e.g ₦30,000' : 'e.g 20%'
                    }
                    className="flex-1 px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 font-mono-tabular focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Sticky Modal Footer */}
        <div className="border-t border-slate-100 px-5 sm:px-7 py-4 bg-white shrink-0">
          {step === 1 && (
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setError('');
                  setStep(2);
                }}
                className="py-3 px-4 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs sm:text-sm font-medium text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
              >
                Skip
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStep1Next()}
                className="py-3 px-4 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs sm:text-sm font-medium text-white transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Next</span>
              </button>
            </div>
          )}

          {step === 2 && (
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setError('');
                  setStep(1);
                }}
                className="py-3 px-4 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs sm:text-sm font-medium text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
              >
                Go Back
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStep2Next()}
                className="py-3 px-4 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs sm:text-sm font-medium text-white transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Next</span>
              </button>
            </div>
          )}

          {step === 3 && (
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setError('');
                  setStep(2);
                }}
                className="py-3 px-4 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs sm:text-sm font-medium text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
              >
                Go Back
              </button>
              <button
                type="button"
                disabled={busy || resolvingAccount}
                onClick={() => void handleStep3Next()}
                className="py-3 px-4 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs sm:text-sm font-medium text-white transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Create Split Rule</span>
              </button>
            </div>
          )}

          {step === 4 && (
            <div className="flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setError('');
                  setStep(3);
                }}
                className="sm:w-32 py-3 px-4 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs sm:text-sm font-medium text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
              >
                Go Back
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCompleteSetup()}
                className="flex-1 py-3 px-4 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs sm:text-sm font-medium text-white transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Complete Setup &amp; Launch Dashboard</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
