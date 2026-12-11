import { useEffect, useMemo, useState } from 'react';
import { Play, Plus, Trash2 } from 'lucide-react';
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
  SplitRule,
  UserProfile,
  Wallet,
} from '../domain/types.ts';
import { deleteSplitRule, executeManualRunNow, upsertSplitRule } from '../services/paysplitService.ts';

interface SplitRulesViewProps {
  profile: UserProfile;
  salaryAccount: SalaryAccount | null;
  wallets: Wallet[];
  beneficiaries: Beneficiary[];
  splitRules: SplitRule[];
  preselectedDest?: { type: 'wallet' | 'beneficiary'; id: string } | null;
  onClearPreselect: () => void;
  onRefresh: () => Promise<void>;
}

export function SplitRulesView({
  profile,
  salaryAccount,
  wallets,
  beneficiaries,
  splitRules,
  preselectedDest,
  onClearPreselect,
  onRefresh,
}: SplitRulesViewProps) {
  const [showForm, setShowForm] = useState(false);
  const [ruleName, setRuleName] = useState('');
  const [destKey, setDestKey] = useState('');
  const [method, setMethod] = useState<'fixed' | 'percentage'>('fixed');
  const [valueInput, setValueInput] = useState('');
  const [priority, setPriority] = useState('1');
  const [status, setStatus] = useState<'active' | 'paused'>('active');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Manual Run Now modal state
  const [showRunModal, setShowRunModal] = useState(false);
  const [simOverrides, setSimOverrides] = useState<Record<string, 'Successful' | 'Pending' | 'Failed'>>({});

  const destinations = useMemo(() => {
    const list: Array<{ key: string; type: 'wallet' | 'beneficiary'; id: string; name: string }> = [
      ...wallets.map((w) => ({
        key: `wallet:${w.id}`,
        type: 'wallet' as const,
        id: w.id,
        name: `${w.name} (Wallet)`,
      })),
      ...beneficiaries.map((b) => ({
        key: `beneficiary:${b.id}`,
        type: 'beneficiary' as const,
        id: b.id,
        name: `${b.name} (${b.bankName})`,
      })),
    ];
    return list;
  }, [wallets, beneficiaries]);

  useEffect(() => {
    if (preselectedDest) {
      const k = `${preselectedDest.type}:${preselectedDest.id}`;
      setDestKey(k);
      const existing = splitRules.find(
        (r) => r.destinationType === preselectedDest.type && r.destinationId === preselectedDest.id,
      );
      if (existing) {
        setRuleName(existing.name);
        setMethod(existing.allocationMethod);
        setValueInput(
          existing.allocationMethod === 'percentage'
            ? String(existing.allocationValue / 100)
            : String(existing.allocationValue / 100),
        );
        setPriority(String(existing.priority));
        setStatus(existing.status);
      } else {
        const dest = destinations.find((d) => d.key === k);
        setRuleName(dest ? `${dest.name.split(' (')[0]} Split` : '');
        setMethod('fixed');
        setValueInput('');
        setPriority(String(splitRules.length + 1));
        setStatus('active');
      }
      setShowForm(true);
      onClearPreselect();
    }
  }, [preselectedDest, splitRules, destinations, onClearPreselect]);

  const sortedRules = useMemo(() => {
    return splitRules.slice().sort((a, b) => a.priority - b.priority);
  }, [splitRules]);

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

  async function handleSaveRule(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    const selectedDest = destinations.find((d) => d.key === destKey);
    if (!selectedDest) {
      setError('Select a Wallet or Beneficiary destination.');
      return;
    }
    if (!ruleName.trim()) {
      setError('Rule name is required.');
      return;
    }
    const prioNum = Number.parseInt(priority, 10);
    if (!Number.isInteger(prioNum) || prioNum < 1 || prioNum > 100) {
      setError('Priority must be an integer between 1 and 100.');
      return;
    }

    let allocationValue = 0;
    try {
      allocationValue =
        method === 'percentage'
          ? parsePercentInputToBps(valueInput)
          : parseNairaInputToKobo(valueInput);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid allocation value.');
      return;
    }
    if (allocationValue <= 0) {
      setError('Allocation value must be greater than zero.');
      return;
    }

    setLoading(true);
    try {
      const existingRule = splitRules.find(
        (r) => r.destinationType === selectedDest.type && r.destinationId === selectedDest.id,
      );
      await upsertSplitRule(profile.uid, {
        name: ruleName,
        destinationType: selectedDest.type,
        destinationId: selectedDest.id,
        destinationName: selectedDest.name.replace(/\s\((Wallet|[^)]+)\)$/, ''),
        allocationMethod: method,
        allocationValue,
        priority: prioNum,
        status,
      });
      await onRefresh();
      setShowForm(false);
      setNotice(
        existingRule
          ? `Updated existing split rule for ${selectedDest.name} (1 rule per destination enforced).`
          : `Saved split rule "${ruleName}".`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save split rule.');
    } finally {
      setLoading(false);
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
        `Manual split executed (${res.calculation.status}): ${formatKoboToNaira(res.calculation.allocatedAmountKobo)} allocated, ${formatKoboToNaira(res.calculation.remainingSalaryKobo)} remaining in salary account.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Manual split execution failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Split Rules</h2>
          <p className="text-sm text-slate-600">
            Rules execute in ascending priority (1 = highest). Each destination supports at most one rule.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            disabled={availableFundsKobo <= 0 || sortedRules.filter((r) => r.status === 'active').length === 0}
            onClick={() => {
              setError('');
              setSimOverrides({});
              setShowRunModal(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-45 whitespace-nowrap cursor-pointer"
          >
            <Play className="w-4 h-4" />
            Run Now
          </button>
          <button
            type="button"
            disabled={destinations.length === 0}
            onClick={() => {
              setDestKey(destinations[0]?.key ?? '');
              setRuleName('');
              setValueInput('');
              setPriority(String(splitRules.length + 1));
              setStatus('active');
              setError('');
              setShowForm(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#38A5F4] rounded-lg hover:bg-[#2295E8] disabled:opacity-45 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Configure Rule
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>
      )}
      {notice && (
        <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      {showForm && (
        <form onSubmit={handleSaveRule} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900">Configure Split Rule</h3>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="sr-dest" className="block text-xs font-medium text-slate-700 mb-1">
                Destination (Wallet or Beneficiary)
              </label>
              <select
                id="sr-dest"
                value={destKey}
                onChange={(e) => setDestKey(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                {destinations.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="sr-name" className="block text-xs font-medium text-slate-700 mb-1">
                Rule Name
              </label>
              <input
                id="sr-name"
                type="text"
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder="e.g. Monthly Emergency Savings"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div>
              <label htmlFor="sr-method" className="block text-xs font-medium text-slate-700 mb-1">
                Allocation Method
              </label>
              <select
                id="sr-method"
                value={method}
                onChange={(e) => setMethod(e.target.value as 'fixed' | 'percentage')}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="fixed">Fixed Amount (₦)</option>
                <option value="percentage">Percentage (%)</option>
              </select>
            </div>
            <div>
              <label htmlFor="sr-val" className="block text-xs font-medium text-slate-700 mb-1">
                {method === 'percentage' ? 'Percentage (%)' : 'Amount (NGN)'}
              </label>
              <input
                id="sr-val"
                type="text"
                value={valueInput}
                onChange={(e) => setValueInput(e.target.value)}
                placeholder={method === 'percentage' ? '10' : '100000'}
                className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="sr-prio" className="block text-xs font-medium text-slate-700 mb-1">
                Priority (1 = First)
              </label>
              <input
                id="sr-prio"
                type="number"
                min={1}
                max={100}
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="sr-status" className="block text-xs font-medium text-slate-700 mb-1">
                Status
              </label>
              <select
                id="sr-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as 'active' | 'paused')}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="active">Active</option>
                <option value="paused">Paused</option>
              </select>
            </div>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={loading}
              className="px-4 py-2 text-sm font-semibold bg-[#38A5F4] text-white rounded-lg hover:bg-[#2295E8] disabled:opacity-60 cursor-pointer"
            >
              {loading ? 'Saving...' : 'Save Split Rule'}
            </button>
          </div>
        </form>
      )}

      {/* Manual Run Now Review & Confirm Modal */}
      {showRunModal && manualPreview && (
        <div className="bg-white border border-slate-300 rounded-xl p-6 space-y-4 shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-200 pb-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">Review & Confirm Manual Split (Run Now)</h3>
              <p className="text-xs text-slate-600 mt-0.5">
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
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                  <th className="py-2 pr-4">Priority</th>
                  <th className="py-2 pr-4">Rule & Destination</th>
                  <th className="py-2 pr-4 text-right">Expected Allocation</th>
                  <th className="py-2 pr-4">Simulated Provider Result</th>
                  <th className="py-2">Projected Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {manualPreview.items.map((item) => (
                  <tr key={item.ruleId}>
                    <td className="py-2.5 pr-4 font-mono-tabular font-semibold">P{item.priority}</td>
                    <td className="py-2.5 pr-4">
                      <div className="font-medium text-slate-900">{item.ruleName}</div>
                      <div className="text-xs text-slate-500">{item.destinationName}</div>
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
                        <span className="text-xs text-slate-500">Internal Ledger</span>
                      )}
                    </td>
                    <td className="py-2.5 text-xs font-medium">
                      {item.status === 'Successful' ? (
                        <span className="text-[#16A34A]">Successful ({formatKoboToNaira(item.actualKobo)})</span>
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

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-3 border-t border-slate-200">
            <div className="text-xs text-slate-600">
              Projected Total Allocated:{' '}
              <span className="font-mono-tabular font-semibold text-slate-900">
                {formatKoboToNaira(manualPreview.allocatedAmountKobo)}
              </span>{' '}
              · Remaining:{' '}
              <span className="font-mono-tabular font-semibold text-[#0284C7]">
                {formatKoboToNaira(manualPreview.remainingSalaryKobo)}
              </span>
            </div>
            <button
              type="button"
              disabled={loading || profile.kycStatus !== 'Approved'}
              onClick={() => void handleConfirmRunNow()}
              className="px-4 py-2 text-sm font-semibold bg-[#38A5F4] text-white rounded-lg hover:bg-[#2295E8] disabled:opacity-50 cursor-pointer"
            >
              {loading ? 'Executing Split...' : 'Confirm & Execute Split'}
            </button>
          </div>
        </div>
      )}

      {/* Rules Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {sortedRules.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm text-slate-600">
              {destinations.length === 0
                ? 'Create at least one Wallet or Beneficiary first, then configure your split rules.'
                : 'No split rules configured yet. Click Configure Rule to automate your salary allocations.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Priority</th>
                  <th className="py-3 px-4">Rule Name</th>
                  <th className="py-3 px-4">Destination</th>
                  <th className="py-3 px-4">Allocation</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {sortedRules.map((rule) => (
                  <tr key={rule.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-4 font-mono-tabular font-semibold text-slate-800">
                      P{rule.priority}
                    </td>
                    <td className="py-3.5 px-4 font-medium text-slate-900">{rule.name}</td>
                    <td className="py-3.5 px-4 text-slate-600">
                      {rule.destinationType === 'wallet' ? 'Wallet' : 'Beneficiary'} · {rule.destinationName}
                    </td>
                    <td className="py-3.5 px-4 font-mono-tabular font-semibold text-slate-900">
                      {rule.allocationMethod === 'percentage'
                        ? formatBpsToPercent(rule.allocationValue)
                        : formatKoboToNaira(rule.allocationValue)}
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`text-xs font-medium ${
                          rule.status === 'active' ? 'text-[#16A34A]' : 'text-slate-500'
                        }`}
                      >
                        {rule.status === 'active' ? 'Active' : 'Paused'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right space-x-2">
                      <button
                        type="button"
                        onClick={() => {
                          setDestKey(`${rule.destinationType}:${rule.destinationId}`);
                          setRuleName(rule.name);
                          setMethod(rule.allocationMethod);
                          setValueInput(String(rule.allocationValue / 100));
                          setPriority(String(rule.priority));
                          setStatus(rule.status);
                          setShowForm(true);
                        }}
                        className="text-xs font-medium text-[#0284C7] hover:underline cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteSplitRule(rule.id);
                          await onRefresh();
                        }}
                        aria-label={`Delete ${rule.name}`}
                        className="inline-flex p-1 text-slate-400 hover:text-red-600 rounded hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
