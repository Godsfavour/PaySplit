import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, LogOut, Search, Send, Shield, Users } from 'lucide-react';
import type { User } from 'firebase/auth';
import { formatBpsToPercent, formatKoboToNaira, parseNairaInputToKobo } from '../domain/currency.ts';
import type {
  AdminAuditLog,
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
} from '../domain/types.ts';
import { logOut } from '../lib/firebase.ts';
import {
  adminInitiateSalaryPayIn,
  adminUpdateUserKycStatus,
  loadAdminOverviewData,
  loadCustomerWorkspace,
} from '../services/paysplitService.ts';

interface AdminConsoleProps {
  adminUser: User;
  onSwitchToCustomer: () => void;
}

export function AdminConsole({ adminUser, onSwitchToCustomer }: AdminConsoleProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'overview' | 'users' | 'payin' | 'audit'>('overview');

  const [profiles, setProfiles] = useState<UserProfile[]>([]);
  const [payments, setPayments] = useState<SalaryPayment[]>([]);
  const [executions, setExecutions] = useState<SplitExecution[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);

  // Selected user inspection state
  const [selectedUid, setSelectedUid] = useState<string>('');
  const [inspectedUser, setInspectedUser] = useState<{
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
  } | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  // Admin Pay-In state
  const [payinAmountInput, setPayinAmountInput] = useState('600000');
  const [payinSubmitting, setPayinSubmitting] = useState(false);
  const [payinResult, setPayinResult] = useState<Awaited<ReturnType<typeof adminInitiateSalaryPayIn>> | null>(null);
  const [simOverrides, setSimOverrides] = useState<Record<string, 'Successful' | 'Pending' | 'Failed'>>({});

  const refreshAdmin = useCallback(async () => {
    setError('');
    try {
      const data = await loadAdminOverviewData();
      setProfiles(data.profiles);
      setPayments(data.salaryPayments);
      setExecutions(data.splitExecutions);
      setAuditLogs(data.auditLogs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin metrics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAdmin();
  }, [refreshAdmin]);

  const inspectUser = useCallback(async (uid: string) => {
    if (!uid) return;
    setSelectedUid(uid);
    setInspectLoading(true);
    setError('');
    setPayinResult(null);
    setSimOverrides({});
    try {
      const ws = await loadCustomerWorkspace(uid);
      setInspectedUser(ws);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not inspect user.');
    } finally {
      setInspectLoading(false);
    }
  }, []);

  const filteredProfiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return profiles;
    return profiles.filter(
      (p) =>
        `${p.firstName} ${p.lastName}`.toLowerCase().includes(q) ||
        p.email.toLowerCase().includes(q) ||
        p.kycStatus.toLowerCase().includes(q),
    );
  }, [profiles, search]);

  const verifiedCount = useMemo(
    () => profiles.filter((p) => p.kycStatus === 'Approved').length,
    [profiles],
  );
  const totalConfirmedSalaryKobo = useMemo(
    () => payments.reduce((sum, p) => sum + p.amountKobo, 0),
    [payments],
  );

  async function handleAdminPayIn(e: React.FormEvent) {
    e.preventDefault();
    if (!inspectedUser?.profile || !inspectedUser.salaryAccount) return;
    setError('');
    setNotice('');
    let amountKobo = 0;
    try {
      amountKobo = parseNairaInputToKobo(payinAmountInput);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid Naira amount.');
      return;
    }
    if (amountKobo <= 0) {
      setError('Enter a positive salary amount.');
      return;
    }

    setPayinSubmitting(true);
    try {
      const res = await adminInitiateSalaryPayIn({
        adminUser,
        targetProfile: inspectedUser.profile,
        targetSalaryAccount: inspectedUser.salaryAccount,
        amountKobo,
        transferOutcomeOverrides: simOverrides,
      });
      setPayinResult(res);
      setNotice(
        `Confirmed pay-in (${res.providerReference}) executed (${res.calculation.status}).`,
      );
      await refreshAdmin();
      await inspectUser(inspectedUser.profile.uid);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin pay-in failed.');
    } finally {
      setPayinSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      <header className="bg-slate-900 text-white border-b border-slate-800 px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Shield className="w-5 h-5 text-[#38A5F4]" />
          <div>
            <div className="text-base font-bold tracking-tight font-display">
              PaySplit Administration Console
            </div>
            <div className="text-xs text-slate-400">{adminUser.email}</div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onSwitchToCustomer}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 rounded-lg hover:bg-slate-700 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Customer View
          </button>
          <button
            type="button"
            onClick={() => void logOut()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </header>

      <div className="max-w-[1200px] w-full mx-auto px-6 py-6 space-y-6">
        <div className="inline-flex p-1 bg-slate-200/70 rounded-lg text-xs font-medium">
          {(
            [
              ['overview', 'Overview'],
              ['users', 'Manage Users'],
              ['payin', 'Admin Salary Pay-In'],
              ['audit', 'Audit Logs'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`px-4 py-2 rounded-md cursor-pointer ${
                activeTab === id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {error && (
          <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>
        )}
        {notice && (
          <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
            {notice}
          </div>
        )}

        {activeTab === 'overview' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Total Registered Users</div>
                <div className="mt-2 text-2xl font-bold text-slate-900 font-mono-tabular">
                  {loading ? '—' : profiles.length}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Verified Users (KYC Approved)</div>
                <div className="mt-2 text-2xl font-bold text-[#16A34A] font-mono-tabular">
                  {loading ? '—' : verifiedCount}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Unverified Users</div>
                <div className="mt-2 text-2xl font-bold text-[#D97706] font-mono-tabular">
                  {loading ? '—' : Math.max(0, profiles.length - verifiedCount)}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Total Confirmed Salary Paid</div>
                <div className="mt-2 text-2xl font-bold text-slate-900 font-mono-tabular">
                  {loading ? '—' : formatKoboToNaira(totalConfirmedSalaryKobo)}
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h3 className="text-base font-semibold text-slate-900">Recent Platform Split Executions</h3>
              {executions.length === 0 ? (
                <p className="text-sm text-slate-500">No split executions recorded across platform yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                        <th className="py-2.5 pr-4">Execution ID</th>
                        <th className="py-2.5 pr-4">Type</th>
                        <th className="py-2.5 pr-4 text-right">Salary</th>
                        <th className="py-2.5 pr-4 text-right">Allocated</th>
                        <th className="py-2.5 pr-4 text-right">Remaining</th>
                        <th className="py-2.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {executions.slice(0, 10).map((ex) => (
                        <tr key={ex.id}>
                          <td className="py-2.5 pr-4 font-mono-tabular">{ex.id}</td>
                          <td className="py-2.5 pr-4">{ex.executionType}</td>
                          <td className="py-2.5 pr-4 text-right font-mono-tabular">
                            {formatKoboToNaira(ex.originalSalaryKobo)}
                          </td>
                          <td className="py-2.5 pr-4 text-right font-mono-tabular">
                            {formatKoboToNaira(ex.allocatedAmountKobo)}
                          </td>
                          <td className="py-2.5 pr-4 text-right font-mono-tabular">
                            {formatKoboToNaira(ex.remainingSalaryKobo)}
                          </td>
                          <td className="py-2.5 font-medium">{ex.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'users' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#38A5F4]" />
                  Registered Customers
                </h3>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, email, KYC status..."
                  className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>

              <div className="divide-y divide-slate-200 max-h-[480px] overflow-y-auto">
                {filteredProfiles.map((p) => (
                  <button
                    key={p.uid}
                    type="button"
                    onClick={() => void inspectUser(p.uid)}
                    className={`w-full py-3 px-2 text-left hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer ${
                      selectedUid === p.uid ? 'bg-sky-50/80' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 truncate">
                        {p.firstName} {p.lastName}
                      </div>
                      <div className="text-xs text-slate-500 truncate">{p.email}</div>
                    </div>
                    <span className="text-xs font-medium text-slate-700 shrink-0">{p.kycStatus}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
              {!selectedUid ? (
                <div className="py-12 text-center text-sm text-slate-500">
                  Select a customer on the left to inspect their KYC status, salary account, wallets, beneficiaries, split rules, and transaction history.
                </div>
              ) : inspectLoading ? (
                <div className="py-12 text-center text-sm text-slate-500">Loading customer details...</div>
              ) : inspectedUser?.profile ? (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
                    <div>
                      <h3 className="text-lg font-bold text-slate-900">
                        {inspectedUser.profile.firstName} {inspectedUser.profile.lastName}
                      </h3>
                      <div className="text-xs text-slate-500">
                        {inspectedUser.profile.email} · {inspectedUser.profile.country} · KYC:{' '}
                        <span className="font-semibold text-slate-900">{inspectedUser.profile.kycStatus}</span>
                      </div>
                      {inspectedUser.kyc && (
                        <div className="text-xs text-slate-500 mt-1">
                          {inspectedUser.kyc.idType}: {inspectedUser.kyc.maskedIdentifier} · Liveness:{' '}
                          {inspectedUser.kyc.livenessStatus}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {(['Approved', 'Action Required', 'Rejected', 'Re-verification Required'] as KycStatus[]).map(
                        (st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={async () => {
                              await adminUpdateUserKycStatus(adminUser, inspectedUser.profile!.uid, st);
                              await refreshAdmin();
                              await inspectUser(inspectedUser.profile!.uid);
                            }}
                            className="px-2.5 py-1 text-xs font-medium border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                          >
                            Set {st}
                          </button>
                        ),
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                      <div className="text-slate-500">Salary Account (Masked)</div>
                      {inspectedUser.salaryAccount ? (
                        <>
                          <div className="mt-1 font-semibold text-slate-900">
                            {inspectedUser.salaryAccount.bankName} · {inspectedUser.salaryAccount.maskedAccountNumber}
                          </div>
                          <div className="mt-0.5 font-mono-tabular text-slate-700">
                            Balance: {formatKoboToNaira(inspectedUser.salaryAccount.balanceKobo)}
                          </div>
                        </>
                      ) : (
                        <div className="mt-1 text-slate-500">Not provisioned</div>
                      )}
                    </div>
                    <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                      <div className="text-slate-500">Configured Resources</div>
                      <div className="mt-1 font-semibold text-slate-900">
                        {inspectedUser.wallets.length} Wallets · {inspectedUser.beneficiaries.length} Beneficiaries ·{' '}
                        {inspectedUser.splitRules.length} Split Rules
                      </div>
                      <div className="mt-0.5 text-slate-600">
                        {inspectedUser.splitExecutions.length} Split Runs · {inspectedUser.transactions.length} Txns
                      </div>
                    </div>
                  </div>

                  <div>
                    <h4 className="text-xs font-semibold text-slate-600 mb-2">Active Split Rules</h4>
                    {inspectedUser.splitRules.length === 0 ? (
                      <p className="text-xs text-slate-500">No rules configured.</p>
                    ) : (
                      <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg text-xs">
                        {inspectedUser.splitRules
                          .slice()
                          .sort((a, b) => a.priority - b.priority)
                          .map((r) => (
                            <div key={r.id} className="px-3 py-2 flex items-center justify-between">
                              <span>
                                P{r.priority} · {r.name} ({r.destinationName})
                              </span>
                              <span className="font-mono-tabular font-semibold">
                                {r.allocationMethod === 'percentage'
                                  ? formatBpsToPercent(r.allocationValue)
                                  : formatKoboToNaira(r.allocationValue)}
                              </span>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        )}

        {activeTab === 'payin' && (
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div>
              <h3 className="text-lg font-bold text-slate-900">Admin-Initiated Test Salary Pay-In</h3>
              <p className="text-sm text-slate-600">
                Select an eligible user (KYC Approved + Provisioned Salary Account), review their active rules, confirm the test pay-in through the provider adapter, and execute the core split engine.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="admin-user-select" className="block text-xs font-medium text-slate-700 mb-1">
                  Eligible Customer
                </label>
                <select
                  id="admin-user-select"
                  value={selectedUid}
                  onChange={(e) => void inspectUser(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  <option value="">Select a customer...</option>
                  {profiles.map((p) => (
                    <option key={p.uid} value={p.uid}>
                      {p.firstName} {p.lastName} ({p.email}) — KYC: {p.kycStatus}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="admin-payin-amt" className="block text-xs font-medium text-slate-700 mb-1">
                  Test Salary Amount (NGN)
                </label>
                <input
                  id="admin-payin-amt"
                  type="text"
                  value={payinAmountInput}
                  onChange={(e) => setPayinAmountInput(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            {inspectedUser?.profile && (
              <form onSubmit={handleAdminPayIn} className="space-y-4 border-t border-slate-200 pt-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="text-slate-500">Eligibility Check</div>
                    <div className="mt-1 font-semibold text-slate-900">
                      KYC: {inspectedUser.profile.kycStatus} · Account:{' '}
                      {inspectedUser.salaryAccount?.provisioningStatus ?? 'Not Provisioned'}
                    </div>
                  </div>
                  <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="text-slate-500">Active Split Rules</div>
                    <div className="mt-1 font-semibold text-slate-900">
                      {inspectedUser.splitRules.filter((r) => r.status === 'active').length} active rule(s)
                    </div>
                  </div>
                </div>

                {inspectedUser.splitRules.filter((r) => r.status === 'active').length > 0 && (
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold">
                          <th className="py-2 px-3">Priority</th>
                          <th className="py-2 px-3">Rule</th>
                          <th className="py-2 px-3">Destination</th>
                          <th className="py-2 px-3">Allocation</th>
                          <th className="py-2 px-3">External Transfer Simulation</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {inspectedUser.splitRules
                          .filter((r) => r.status === 'active')
                          .sort((a, b) => a.priority - b.priority)
                          .map((r) => (
                            <tr key={r.id}>
                              <td className="py-2 px-3 font-mono-tabular font-semibold">P{r.priority}</td>
                              <td className="py-2 px-3">{r.name}</td>
                              <td className="py-2 px-3">{r.destinationName}</td>
                              <td className="py-2 px-3 font-mono-tabular">
                                {r.allocationMethod === 'percentage'
                                  ? formatBpsToPercent(r.allocationValue)
                                  : formatKoboToNaira(r.allocationValue)}
                              </td>
                              <td className="py-2 px-3">
                                {r.destinationType === 'beneficiary' ? (
                                  <select
                                    value={simOverrides[r.id] ?? 'Successful'}
                                    onChange={(e) =>
                                      setSimOverrides((prev) => ({
                                        ...prev,
                                        [r.id]: e.target.value as 'Successful' | 'Pending' | 'Failed',
                                      }))
                                    }
                                    className="px-2 py-1 border border-slate-200 rounded bg-white"
                                  >
                                    <option value="Successful">Successful</option>
                                    <option value="Pending">Pending</option>
                                    <option value="Failed">Failed</option>
                                  </select>
                                ) : (
                                  <span className="text-slate-500">Internal Wallet</span>
                                )}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={
                    payinSubmitting ||
                    inspectedUser.profile.kycStatus !== 'Approved' ||
                    !inspectedUser.salaryAccount
                  }
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-[#38A5F4] text-white rounded-lg hover:bg-[#2295E8] disabled:opacity-50 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  {payinSubmitting ? 'Confirming & Splitting...' : 'Initiate Confirmed Test Pay-In'}
                </button>
              </form>
            )}

            {payinResult && (
              <div className="p-5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="text-sm font-bold text-slate-900">
                  Pay-In Result · Ref: <span className="font-mono-tabular">{payinResult.providerReference}</span>
                </div>
                <div className="text-xs text-slate-600">
                  Confirmed: {formatKoboToNaira(payinResult.calculation.originalSalaryKobo)} · Allocated:{' '}
                  {formatKoboToNaira(payinResult.calculation.allocatedAmountKobo)} · Remaining:{' '}
                  {formatKoboToNaira(payinResult.calculation.remainingSalaryKobo)} · Status:{' '}
                  <span className="font-semibold text-slate-900">{payinResult.calculation.status}</span>
                </div>
                <div className="overflow-x-auto bg-white border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                        <th className="py-2 px-3">Rule</th>
                        <th className="py-2 px-3 text-right">Requested</th>
                        <th className="py-2 px-3 text-right">Actual</th>
                        <th className="py-2 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {payinResult.calculation.items.map((item) => (
                        <tr key={item.ruleId}>
                          <td className="py-2 px-3">
                            P{item.priority} · {item.ruleName} ({item.destinationName})
                          </td>
                          <td className="py-2 px-3 text-right font-mono-tabular">
                            {formatKoboToNaira(item.requestedKobo)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono-tabular font-semibold">
                            {formatKoboToNaira(item.actualKobo)}
                          </td>
                          <td className="py-2 px-3">
                            {item.status}
                            {item.skipReason ? ` (${item.skipReason})` : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'audit' && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                    <th className="py-3 px-4">Admin</th>
                    <th className="py-3 px-4">Action</th>
                    <th className="py-3 px-4">Target UID</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4">Reference</th>
                    <th className="py-3 px-4">Outcome & Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2.5 px-4">{log.adminEmail}</td>
                      <td className="py-2.5 px-4 font-mono-tabular">{log.action}</td>
                      <td className="py-2.5 px-4 font-mono-tabular text-slate-500">{log.targetUid}</td>
                      <td className="py-2.5 px-4 text-right font-mono-tabular">
                        {log.amountKobo > 0 ? formatKoboToNaira(log.amountKobo) : '—'}
                      </td>
                      <td className="py-2.5 px-4 font-mono-tabular">{log.providerReference || '—'}</td>
                      <td className="py-2.5 px-4 text-slate-700">
                        <span className="font-semibold">{log.outcome}</span> · {log.details}
                      </td>
                    </tr>
                  ))}
                  {auditLogs.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-sm text-slate-500">
                        No administrative audit records yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
