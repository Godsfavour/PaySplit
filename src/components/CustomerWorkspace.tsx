import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Building2,
  Check,
  Copy,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  PlayCircle,
  Plus,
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
import {
  loadCustomerWorkspace,
  markNotificationRead,
  processConfirmedSalaryPaymentAndSplit,
  provisionSalaryAccount,
  updateUserProfile,
} from '../services/paysplitService.ts';
import { HistoryAndReceiptsView } from './HistoryAndReceiptsView.tsx';
import { OnboardingKycView } from './OnboardingKycView.tsx';
import { PaysplitLogo } from './PaysplitLogo.tsx';
import { SplitRulesView } from './SplitRulesView.tsx';
import { BeneficiariesView, WalletsView } from './WalletsAndBeneficiaries.tsx';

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
  isAdmin: boolean;
  onSwitchToAdmin: () => void;
}

export function CustomerWorkspace({
  user,
  initialProfile,
  isAdmin,
  onSwitchToAdmin,
}: CustomerWorkspaceProps) {
  const [tab, setTab] = useState<CustomerTab>(
    initialProfile.onboardingCompleted ? 'dashboard' : 'onboarding',
  );
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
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
  const [copiedAccount, setCopiedAccount] = useState(false);

  // Sandbox pay-in simulator modal for verified customers
  const [showSimDeposit, setShowSimDeposit] = useState(false);
  const [simDepositInput, setSimDepositInput] = useState('600000');
  const [simBusy, setSimBusy] = useState(false);

  // Settings form state
  const [settingsPhone, setSettingsPhone] = useState(initialProfile.phone ?? '');
  const [settingsSalaryDay, setSettingsSalaryDay] = useState(initialProfile.expectedSalaryDate ?? '25');
  const [settingsSaved, setSettingsSaved] = useState('');

  const refreshWorkspace = useCallback(async () => {
    setError('');
    try {
      const data = await loadCustomerWorkspace(user.uid);
      if (data.profile) {
        setProfile(data.profile);
        setSettingsPhone(data.profile.phone ?? '');
        setSettingsSalaryDay(data.profile.expectedSalaryDate ?? '25');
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

  const totalWalletBalanceKobo = useMemo(
    () => wallets.reduce((sum, w) => sum + w.balanceKobo, 0),
    [wallets],
  );
  const unreadNotifications = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications],
  );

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
      setShowSimDeposit(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deposit simulation failed.');
    } finally {
      setSimBusy(false);
    }
  }

  const navItems: Array<{ id: CustomerTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'wallets', label: 'Wallets', icon: WalletIcon },
    { id: 'beneficiaries', label: 'Beneficiaries', icon: Building2 },
    { id: 'rules', label: 'Split Rules', icon: Split },
    { id: 'history', label: 'History & Receipts', icon: FileText },
    { id: 'notifications', label: `Notifications${unreadNotifications > 0 ? ` (${unreadNotifications})` : ''}`, icon: Bell },
    { id: 'settings', label: 'Profile & KYC', icon: Settings },
  ];

  const activeTabLabel =
    tab === 'onboarding' ? 'Onboarding & KYC' : navItems.find((i) => i.id === tab)?.label ?? 'Dashboard';

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col border-r border-slate-200 bg-white shrink-0">
        <div className="px-6 py-5 border-b border-slate-200">
          <PaysplitLogo darkText />
          <div className="mt-1.5 text-xs text-slate-500 truncate">
            {profile.firstName} {profile.lastName}
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-50 text-[#0284C7]'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-2">
          {isAdmin && (
            <button
              type="button"
              onClick={onSwitchToAdmin}
              className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-800 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
            >
              <Shield className="w-4 h-4 text-[#38A5F4]" />
              Switch to Admin Console
            </button>
          )}
          <button
            type="button"
            onClick={() => void logOut()}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative z-50 w-64 bg-white h-full border-r border-slate-200 flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <PaysplitLogo darkText />
              <button type="button" onClick={() => setMobileNavOpen(false)} className="p-1 cursor-pointer">
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg cursor-pointer ${
                      tab === item.id ? 'bg-sky-50 text-[#0284C7]' : 'text-slate-700'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200 space-y-2">
              {isAdmin && (
                <button
                  type="button"
                  onClick={onSwitchToAdmin}
                  className="w-full py-2 px-3 text-xs font-semibold bg-slate-100 rounded-lg text-left"
                >
                  Admin Console
                </button>
              )}
              <button
                type="button"
                onClick={() => void logOut()}
                className="w-full py-2 px-3 text-xs font-medium text-slate-600 text-left"
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 rounded-lg border border-slate-200 text-slate-700 cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-500 truncate">
              Paysplit / <span className="font-semibold text-slate-900">{activeTabLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setTab('rules')}
              className="px-3.5 py-2 text-xs font-semibold bg-[#38A5F4] text-white rounded-lg hover:bg-[#2295E8] whitespace-nowrap cursor-pointer"
            >
              Manage Split Rules
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-[1200px] w-full mx-auto space-y-6">
          {error && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
              {error}
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
              ))}
            </div>
          ) : (
            <>
              {tab === 'onboarding' && (
                <OnboardingKycView
                  profile={profile}
                  kyc={kyc}
                  salaryAccount={salaryAccount}
                  onRefresh={refreshWorkspace}
                  onSkipToWorkspace={() => setTab('dashboard')}
                />
              )}

              {tab === 'dashboard' && (
                <div className="space-y-6">
                  {/* Figma Dark Obsidian-Teal Greeting Banner + Overlapping KPI Cards */}
                  <div className="rounded-2xl overflow-hidden border border-slate-200 bg-[#F8FAFC]">
                    <div
                      className="px-6 pt-6 pb-14 text-white flex flex-wrap items-center justify-between gap-4"
                      style={{
                        background:
                          'linear-gradient(125deg, #04080D 0%, #091D2C 55%, #061019 100%)',
                      }}
                    >
                      <div>
                        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight font-display">
                          Welcome back, {profile.firstName}!
                        </h1>
                        <p className="mt-1 text-xs text-slate-400">
                          {new Date().toLocaleDateString('en-NG', {
                            weekday: 'long',
                            month: 'long',
                            day: 'numeric',
                            year: 'numeric',
                          })}
                        </p>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setTab('history')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white whitespace-nowrap cursor-pointer"
                        >
                          Export
                          <Upload className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setTab('wallets')}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#38A5F4] hover:bg-[#2295E8] text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Create Wallet
                        </button>
                      </div>
                    </div>

                    {/* Financial Overview KPIs */}
                    <div className="px-6 -mt-8 pb-6 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                      <div className="bg-white border border-slate-200 rounded-xl p-5">
                        <div className="text-xs text-slate-500">Unallocated Balance</div>
                        <div className="mt-2 text-2xl font-bold text-slate-900 font-mono-tabular">
                          {formatKoboToNaira(salaryAccount?.balanceKobo ?? 0)}
                        </div>
                        <div className="mt-1 text-xs text-slate-500">Salary account remainder</div>
                      </div>

                      <div className="bg-white border border-slate-200 rounded-xl p-5">
                        <div className="text-xs text-slate-500">Confirmed Salary Received</div>
                        <div className="mt-2 text-2xl font-bold text-slate-900 font-mono-tabular">
                          {formatKoboToNaira(salaryAccount?.totalReceivedKobo ?? 0)}
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          {salaryPayments.length} confirmed deposit{salaryPayments.length === 1 ? '' : 's'}
                        </div>
                      </div>

                      <div className="bg-white border border-slate-200 rounded-xl p-5">
                        <div className="text-xs text-slate-500">Split Allocation</div>
                        <div className="mt-2 text-2xl font-bold text-[#0284C7] font-mono-tabular">
                          {formatKoboToNaira(salaryAccount?.totalAllocatedKobo ?? 0)}
                        </div>
                        <div className="mt-1 text-xs text-slate-500">Wallets + external payouts</div>
                      </div>

                      <div className="bg-white border border-slate-200 rounded-xl p-5">
                        <div className="text-xs text-slate-500">Total in Vaults</div>
                        <div className="mt-2 text-2xl font-bold text-slate-900 font-mono-tabular">
                          {formatKoboToNaira(totalWalletBalanceKobo)}
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          {wallets.length} Target Pocket{wallets.length === 1 ? '' : 's'} · Payday:{' '}
                          {profile.expectedSalaryDate ? `Day ${profile.expectedSalaryDate}` : 'Not set'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {profile.kycStatus !== 'Approved' && (
                    <div className="bg-white border border-amber-300 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <div className="text-sm font-semibold text-slate-900">
                          Complete Identity Verification ({profile.kycStatus})
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Verify your BVN or NIN to provision your salary account and enable automated disbursements.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTab('onboarding')}
                        className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Verify Identity Now
                      </button>
                    </div>
                  )}

                  {/* Salary Collection Account + Quick Actions */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                      <div className="flex items-center justify-between">
                        <h3 className="text-base font-semibold text-slate-900">
                          Dedicated Salary Account
                        </h3>
                        <span className="text-xs font-medium text-slate-600">
                          {salaryAccount?.provisioningStatus ?? 'Not Provisioned'}
                        </span>
                      </div>

                      {salaryAccount ? (
                        <>
                          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                            <div className="text-xs text-slate-500">{salaryAccount.bankName}</div>
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-xl font-bold text-slate-900 font-mono-tabular">
                                {salaryAccount.accountNumber}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleCopyAccount()}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-white border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer"
                              >
                                {copiedAccount ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
                                {copiedAccount ? 'Copied' : 'Copy'}
                              </button>
                            </div>
                            <div className="text-xs text-slate-700">{salaryAccount.accountName}</div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => setShowSimDeposit((v) => !v)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#38A5F4] text-white rounded-lg hover:bg-[#2295E8] cursor-pointer"
                            >
                              <PlayCircle className="w-4 h-4" />
                              Test Confirmed Salary Deposit
                            </button>
                            <button
                              type="button"
                              onClick={() => setTab('rules')}
                              className="px-3.5 py-2 text-xs font-semibold bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer"
                            >
                              Manual Run Now
                            </button>
                          </div>

                          {showSimDeposit && (
                            <form
                              onSubmit={handleSandboxDeposit}
                              className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3"
                            >
                              <label htmlFor="sim-dep" className="block text-xs font-medium text-slate-700">
                                Assessment Sandbox Salary Amount (NGN)
                              </label>
                              <div className="flex gap-2">
                                <input
                                  id="sim-dep"
                                  type="text"
                                  value={simDepositInput}
                                  onChange={(e) => setSimDepositInput(e.target.value)}
                                  className="flex-1 px-3 py-2 text-sm font-mono-tabular bg-white border border-slate-200 rounded-lg"
                                />
                                <button
                                  type="submit"
                                  disabled={simBusy}
                                  className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                                >
                                  {simBusy ? 'Processing...' : 'Confirm & Auto-Split'}
                                </button>
                              </div>
                            </form>
                          )}
                        </>
                      ) : (
                        <div className="space-y-3">
                          <p className="text-xs text-slate-600">
                            Verify your KYC first, then provision your dedicated NGN salary collection account.
                          </p>
                          <button
                            type="button"
                            disabled={profile.kycStatus !== 'Approved'}
                            onClick={async () => {
                              try {
                                await provisionSalaryAccount(user.uid, profile);
                                await refreshWorkspace();
                              } catch (err) {
                                setError(err instanceof Error ? err.message : 'Provisioning failed.');
                              }
                            }}
                            className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg disabled:opacity-45 cursor-pointer"
                          >
                            Provision Salary Account
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Recent Split Executions */}
                    <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                      <div className="flex items-center justify-between">
                        <h3 className="text-base font-semibold text-slate-900">Recent Split Activity</h3>
                        <button
                          type="button"
                          onClick={() => setTab('history')}
                          className="text-xs font-medium text-[#0284C7] hover:underline cursor-pointer"
                        >
                          View All
                        </button>
                      </div>

                      {splitExecutions.length === 0 ? (
                        <p className="text-sm text-slate-500 py-6">
                          No split executions yet. Once a salary payment is confirmed, your split breakdown will appear here.
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-200">
                          {splitExecutions.slice(0, 4).map((ex) => (
                            <div key={ex.id} className="py-3 flex items-center justify-between gap-4 text-sm">
                              <div>
                                <div className="font-medium text-slate-900">
                                  {ex.executionType === 'automatic' ? 'Automatic Split' : 'Manual Run Now'}
                                </div>
                                <div className="text-xs text-slate-500">
                                  Allocated {formatKoboToNaira(ex.allocatedAmountKobo)} of{' '}
                                  {formatKoboToNaira(ex.originalSalaryKobo)} · Remaining{' '}
                                  {formatKoboToNaira(ex.remainingSalaryKobo)}
                                </div>
                              </div>
                              <div className="text-xs font-semibold text-slate-800">{ex.status}</div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Wallets & Recent Transactions */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                      <div className="flex items-center justify-between">
                        <h3 className="text-base font-semibold text-slate-900">Wallet Balances</h3>
                        <button
                          type="button"
                          onClick={() => setTab('wallets')}
                          className="text-xs font-medium text-[#0284C7] hover:underline cursor-pointer"
                        >
                          Manage Wallets
                        </button>
                      </div>
                      {wallets.length === 0 ? (
                        <p className="text-sm text-slate-500">No wallets created yet.</p>
                      ) : (
                        <div className="divide-y divide-slate-200">
                          {wallets.slice(0, 5).map((w) => (
                            <div key={w.id} className="py-3 flex items-center justify-between text-sm">
                              <div>
                                <div className="font-medium text-slate-900">{w.name}</div>
                                <div className="text-xs text-slate-500">{w.category}</div>
                              </div>
                              <div className="font-mono-tabular font-semibold text-slate-900">
                                {formatKoboToNaira(w.balanceKobo)}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                      <div className="flex items-center justify-between">
                        <h3 className="text-base font-semibold text-slate-900">Recent Transactions</h3>
                        <button
                          type="button"
                          onClick={() => setTab('history')}
                          className="text-xs font-medium text-[#0284C7] hover:underline cursor-pointer"
                        >
                          Statements
                        </button>
                      </div>
                      {transactions.length === 0 ? (
                        <p className="text-sm text-slate-500">No transactions recorded yet.</p>
                      ) : (
                        <div className="divide-y divide-slate-200">
                          {transactions.slice(0, 5).map((t) => (
                            <div key={t.id} className="py-3 flex items-center justify-between text-sm">
                              <div>
                                <div className="font-medium text-slate-900">{t.destinationName}</div>
                                <div className="text-xs text-slate-500">
                                  {t.reference} · {t.status}
                                </div>
                              </div>
                              <div className="font-mono-tabular font-semibold text-slate-900">
                                {t.direction === 'credit' ? '+' : '-'}
                                {formatKoboToNaira(t.amountKobo)}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'wallets' && (
                <WalletsView
                  uid={user.uid}
                  wallets={wallets}
                  splitRules={splitRules}
                  transactions={transactions}
                  onRefresh={refreshWorkspace}
                  onNavigateToCreateRule={(type, id) => {
                    setPreselectedDest({ type, id });
                    setTab('rules');
                  }}
                />
              )}

              {tab === 'beneficiaries' && (
                <BeneficiariesView
                  uid={user.uid}
                  beneficiaries={beneficiaries}
                  splitRules={splitRules}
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
                  wallets={wallets}
                  beneficiaries={beneficiaries}
                  splitRules={splitRules}
                  preselectedDest={preselectedDest}
                  onClearPreselect={() => setPreselectedDest(null)}
                  onRefresh={refreshWorkspace}
                />
              )}

              {tab === 'history' && (
                <HistoryAndReceiptsView
                  profile={profile}
                  executions={splitExecutions}
                  executionItems={splitExecutionItems}
                  transactions={transactions}
                  ledgerEntries={ledgerEntries}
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
                <div className="space-y-6">
                  <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                    <h2 className="text-xl font-bold text-slate-900">Profile & Account Settings</h2>
                    {settingsSaved && (
                      <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                        {settingsSaved}
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                      <div>
                        <div className="text-xs text-slate-500">Full Name</div>
                        <div className="mt-1 font-medium text-slate-900">
                          {profile.firstName} {profile.lastName}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">Email</div>
                        <div className="mt-1 font-medium text-slate-900">{profile.email}</div>
                      </div>
                      <div>
                        <label htmlFor="set-phone" className="block text-xs text-slate-500 mb-1">
                          Phone Number
                        </label>
                        <input
                          id="set-phone"
                          type="tel"
                          value={settingsPhone}
                          onChange={(e) => setSettingsPhone(e.target.value)}
                          className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                        />
                      </div>
                      <div>
                        <label htmlFor="set-sal-day" className="block text-xs text-slate-500 mb-1">
                          Expected Salary Day (Informational)
                        </label>
                        <input
                          id="set-sal-day"
                          type="text"
                          value={settingsSalaryDay}
                          onChange={(e) => setSettingsSalaryDay(e.target.value)}
                          className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await updateUserProfile(user.uid, {
                          phone: settingsPhone.trim(),
                          expectedSalaryDate: settingsSalaryDay.trim(),
                        });
                        setSettingsSaved('Profile settings updated.');
                        await refreshWorkspace();
                      }}
                      className="px-4 py-2 text-sm font-semibold bg-[#38A5F4] text-white rounded-lg hover:bg-[#2295E8] cursor-pointer"
                    >
                      Save Settings
                    </button>
                  </div>

                  <OnboardingKycView
                    profile={profile}
                    kyc={kyc}
                    salaryAccount={salaryAccount}
                    onRefresh={refreshWorkspace}
                    onSkipToWorkspace={() => setTab('dashboard')}
                  />
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
