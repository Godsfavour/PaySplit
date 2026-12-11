import { useState } from 'react';
import { ArrowDownLeft, Building2, Edit3, Plus, Split, Trash2, Wallet as WalletIcon } from 'lucide-react';
import { formatBpsToPercent, formatKoboToNaira, parseNairaInputToKobo } from '../domain/currency.ts';
import {
  BENEFICIARY_CATEGORIES,
  NIGERIAN_BANKS,
  WALLET_CATEGORIES,
  type Beneficiary,
  type SplitRule,
  type TransactionRecord,
  type Wallet,
} from '../domain/types.ts';
import {
  createBeneficiary,
  createWallet,
  deleteBeneficiary,
  deleteWallet,
  resolveNigerianBankAccount,
  transferWalletToSalaryAccount,
  updateWallet,
} from '../services/paysplitService.ts';

interface WalletsViewProps {
  uid: string;
  wallets: Wallet[];
  splitRules: SplitRule[];
  transactions: TransactionRecord[];
  onRefresh: () => Promise<void>;
  onNavigateToCreateRule: (destType: 'wallet' | 'beneficiary', destId: string) => void;
}

export function WalletsView({
  uid,
  wallets,
  splitRules,
  transactions,
  onRefresh,
  onNavigateToCreateRule,
}: WalletsViewProps) {
  const [showForm, setShowForm] = useState(false);
  const [editingWallet, setEditingWallet] = useState<Wallet | null>(null);
  const [selectedWallet, setSelectedWallet] = useState<Wallet | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<string>('Emergency');
  const [description, setDescription] = useState('');
  const [targetInput, setTargetInput] = useState('');
  const [returnAmountInput, setReturnAmountInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  function openCreate() {
    setEditingWallet(null);
    setName('');
    setCategory('Emergency');
    setDescription('');
    setTargetInput('');
    setError('');
    setShowForm(true);
  }

  function openEdit(w: Wallet) {
    setEditingWallet(w);
    setName(w.name);
    setCategory(w.category);
    setDescription(w.description);
    setTargetInput(w.targetKobo > 0 ? String(w.targetKobo / 100) : '');
    setError('');
    setShowForm(true);
  }

  async function handleSave(proceedToRule: boolean) {
    setError('');
    if (!name.trim()) {
      setError('Wallet name is required.');
      return;
    }
    let targetKobo = 0;
    try {
      targetKobo = targetInput.trim() ? parseNairaInputToKobo(targetInput) : 0;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid target amount.');
      return;
    }

    setLoading(true);
    try {
      let targetWalletId = editingWallet?.id ?? '';
      if (editingWallet) {
        await updateWallet(editingWallet.id, { name, category, description, targetKobo });
      } else {
        const created = await createWallet(uid, { name, category, description, targetKobo });
        targetWalletId = created.id;
      }
      await onRefresh();
      setShowForm(false);
      if (proceedToRule && targetWalletId) {
        onNavigateToCreateRule('wallet', targetWalletId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save wallet.');
    } finally {
      setLoading(false);
    }
  }

  async function handleReturnToSalary(wallet: Wallet) {
    setError('');
    let amountKobo = 0;
    try {
      amountKobo = parseNairaInputToKobo(returnAmountInput);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid amount.');
      return;
    }
    if (amountKobo <= 0) {
      setError('Enter a positive Naira amount to return to your salary account.');
      return;
    }
    setLoading(true);
    try {
      await transferWalletToSalaryAccount(uid, wallet.id, amountKobo);
      setReturnAmountInput('');
      await onRefresh();
      setSelectedWallet(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transfer failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Savings Wallets</h2>
          <p className="text-sm text-slate-600">
            Purpose-based NGN savings buckets. Targets are informational and never lock your funds.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#38A5F4] rounded-lg hover:bg-[#2295E8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          New Wallet
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>
      )}

      {showForm && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900">
              {editingWallet ? `Edit Wallet: ${editingWallet.name}` : 'Create Savings Wallet'}
            </h3>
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
              <label htmlFor="w-name" className="block text-xs font-medium text-slate-700 mb-1">
                Wallet Name
              </label>
              <input
                id="w-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. House Rent 2027"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="w-cat" className="block text-xs font-medium text-slate-700 mb-1">
                Category
              </label>
              <select
                id="w-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                {WALLET_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="w-target" className="block text-xs font-medium text-slate-700 mb-1">
                Optional Savings Target (NGN)
              </label>
              <input
                id="w-target"
                type="text"
                value={targetInput}
                onChange={(e) => setTargetInput(e.target.value)}
                placeholder="e.g. 2400000"
                className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="w-desc" className="block text-xs font-medium text-slate-700 mb-1">
                Optional Description
              </label>
              <input
                id="w-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Annual Lekki lease renewal"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleSave(false)}
              className="px-4 py-2 text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              Save Wallet
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleSave(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-[#38A5F4] text-white rounded-lg hover:bg-[#2295E8] disabled:opacity-60 cursor-pointer"
            >
              <Split className="w-4 h-4" />
              Save & Create Split Rule
            </button>
          </div>
        </div>
      )}

      {wallets.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <WalletIcon className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="mt-3 text-base font-semibold text-slate-900">No savings wallets yet</h3>
          <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">
            Create your first Wallet for Rent, Emergency, Education, or Investment—then attach an automated split rule.
          </p>
          <button
            type="button"
            onClick={openCreate}
            className="mt-5 px-4 py-2 text-sm font-semibold text-white bg-[#38A5F4] rounded-lg hover:bg-[#2295E8] cursor-pointer"
          >
            Create First Wallet
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {wallets.map((w) => {
            const linkedRule = splitRules.find(
              (r) => r.destinationType === 'wallet' && r.destinationId === w.id,
            );
            const pct =
              w.targetKobo > 0 ? Math.min(100, Math.round((w.balanceKobo / w.targetKobo) * 100)) : 0;

            return (
              <div
                key={w.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs text-slate-500">{w.category}</div>
                      <h3 className="mt-0.5 text-base font-semibold text-slate-900">{w.name}</h3>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEdit(w)}
                        aria-label={`Edit ${w.name}`}
                        className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 cursor-pointer"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      {w.balanceKobo === 0 && (
                        <button
                          type="button"
                          onClick={async () => {
                            setLoading(true);
                            try {
                              await deleteWallet(w.id);
                              await onRefresh();
                            } finally {
                              setLoading(false);
                            }
                          }}
                          aria-label={`Delete ${w.name}`}
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded-md hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 text-2xl font-bold text-slate-900 font-mono-tabular">
                    {formatKoboToNaira(w.balanceKobo)}
                  </div>

                  {w.targetKobo > 0 && (
                    <div className="mt-3">
                      <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                        <span>Target: {formatKoboToNaira(w.targetKobo, { showDecimals: false })}</span>
                        <span className="font-mono-tabular">{pct}%</span>
                      </div>
                      <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#38A5F4] rounded-full"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {w.description && (
                    <p className="mt-3 text-xs text-slate-500 line-clamp-2">{w.description}</p>
                  )}
                </div>

                <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                  {linkedRule ? (
                    <button
                      type="button"
                      onClick={() => onNavigateToCreateRule('wallet', w.id)}
                      className="text-[#38A5F4] font-medium hover:underline cursor-pointer"
                    >
                      Rule P{linkedRule.priority} ·{' '}
                      {linkedRule.allocationMethod === 'percentage'
                        ? formatBpsToPercent(linkedRule.allocationValue)
                        : formatKoboToNaira(linkedRule.allocationValue, { showDecimals: false })}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onNavigateToCreateRule('wallet', w.id)}
                      className="text-slate-600 font-medium hover:text-slate-900 cursor-pointer"
                    >
                      + Attach Split Rule
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setSelectedWallet(w)}
                    className="text-slate-700 font-medium hover:text-slate-900 cursor-pointer"
                  >
                    Activity & Return
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selectedWallet && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                {selectedWallet.name} — Wallet Activity & Return Funds
              </h3>
              <p className="text-xs text-slate-500">
                Current Balance: <span className="font-mono-tabular font-semibold">{formatKoboToNaira(selectedWallet.balanceKobo)}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedWallet(null)}
              className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              Close
            </button>
          </div>

          {selectedWallet.balanceKobo > 0 && (
            <div className="flex flex-col sm:flex-row items-end gap-3 p-4 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex-1 w-full">
                <label htmlFor="w2s-amt" className="block text-xs font-medium text-slate-700 mb-1">
                  Return Funds to Salary Collection Account (NGN)
                </label>
                <input
                  id="w2s-amt"
                  type="text"
                  value={returnAmountInput}
                  onChange={(e) => setReturnAmountInput(e.target.value)}
                  placeholder="e.g. 25000"
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-lg bg-white"
                />
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleReturnToSalary(selectedWallet)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowDownLeft className="w-4 h-4" />
                Return to Salary Account
              </button>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                  <th className="py-2 pr-4">Reference</th>
                  <th className="py-2 pr-4">Narration</th>
                  <th className="py-2 pr-4 text-right">Amount</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transactions
                  .filter((t) => t.destinationId === selectedWallet.id)
                  .slice(0, 10)
                  .map((t) => (
                    <tr key={t.id}>
                      <td className="py-2.5 pr-4 font-mono-tabular text-xs">{t.reference}</td>
                      <td className="py-2.5 pr-4 text-slate-700">{t.narration}</td>
                      <td className="py-2.5 pr-4 text-right font-mono-tabular font-medium">
                        {formatKoboToNaira(t.amountKobo)}
                      </td>
                      <td className="py-2.5 text-xs">{t.status}</td>
                    </tr>
                  ))}
                {transactions.filter((t) => t.destinationId === selectedWallet.id).length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-4 text-xs text-slate-500 text-center">
                      No wallet allocations recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

interface BeneficiariesViewProps {
  uid: string;
  beneficiaries: Beneficiary[];
  splitRules: SplitRule[];
  onRefresh: () => Promise<void>;
  onNavigateToCreateRule: (destType: 'wallet' | 'beneficiary', destId: string) => void;
}

export function BeneficiariesView({
  uid,
  beneficiaries,
  splitRules,
  onRefresh,
  onNavigateToCreateRule,
}: BeneficiariesViewProps) {
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<string>(BENEFICIARY_CATEGORIES[0]);
  const [bankCode, setBankCode] = useState<string>(NIGERIAN_BANKS[2].code);
  const [accountNumber, setAccountNumber] = useState('');
  const [accountName, setAccountName] = useState('');
  const [narration, setNarration] = useState('');
  const [resolving, setResolving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleLookup() {
    setError('');
    if (accountNumber.replace(/\D/g, '').length !== 10) {
      setError('Enter a 10-digit Nigerian account number to verify.');
      return;
    }
    setResolving(true);
    try {
      const res = await resolveNigerianBankAccount(accountNumber, bankCode);
      setAccountName(res.accountName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Account lookup failed.');
    } finally {
      setResolving(false);
    }
  }

  async function handleSave(proceedToRule: boolean) {
    setError('');
    const selectedBank = NIGERIAN_BANKS.find((b) => b.code === bankCode);
    if (!name.trim() || !accountName.trim() || accountNumber.replace(/\D/g, '').length !== 10) {
      setError('Beneficiary name, 10-digit account number, and account name are required.');
      return;
    }

    setLoading(true);
    try {
      const created = await createBeneficiary(uid, {
        name,
        category,
        bankName: selectedBank?.name ?? 'Nigerian Bank',
        bankCode,
        accountNumber,
        accountName,
        narration,
      });
      await onRefresh();
      setShowForm(false);
      setName('');
      setAccountNumber('');
      setAccountName('');
      setNarration('');
      if (proceedToRule) {
        onNavigateToCreateRule('beneficiary', created.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save beneficiary.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">External Beneficiaries</h2>
          <p className="text-sm text-slate-600">
            Nigerian bank recipients for automated monthly transfers. Sensitive account digits are masked in lists.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setError('');
            setShowForm(true);
          }}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#38A5F4] rounded-lg hover:bg-[#2295E8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Add Beneficiary
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>
      )}

      {showForm && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900">Add Nigerian Bank Beneficiary</h3>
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
              <label htmlFor="b-name" className="block text-xs font-medium text-slate-700 mb-1">
                Beneficiary Label
              </label>
              <input
                id="b-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Mum Upkeep"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="b-cat" className="block text-xs font-medium text-slate-700 mb-1">
                Category
              </label>
              <select
                id="b-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                {BENEFICIARY_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="b-bank" className="block text-xs font-medium text-slate-700 mb-1">
                Nigerian Bank
              </label>
              <select
                id="b-bank"
                value={bankCode}
                onChange={(e) => setBankCode(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                {NIGERIAN_BANKS.map((bank) => (
                  <option key={bank.code} value={bank.code}>
                    {bank.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="b-acct" className="block text-xs font-medium text-slate-700 mb-1">
                10-Digit Account Number
              </label>
              <div className="flex gap-2">
                <input
                  id="b-acct"
                  type="text"
                  inputMode="numeric"
                  maxLength={10}
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  placeholder="0123456789"
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-lg"
                />
                <button
                  type="button"
                  disabled={resolving}
                  onClick={() => void handleLookup()}
                  className="px-3 py-2 text-xs font-semibold bg-slate-100 text-slate-800 rounded-lg hover:bg-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {resolving ? '...' : 'Lookup'}
                </button>
              </div>
            </div>
            <div>
              <label htmlFor="b-acctname" className="block text-xs font-medium text-slate-700 mb-1">
                Account Name
              </label>
              <input
                id="b-acctname"
                type="text"
                value={accountName}
                onChange={(e) => setAccountName(e.target.value)}
                placeholder="Verified account holder"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label htmlFor="b-narr" className="block text-xs font-medium text-slate-700 mb-1">
              Optional Payment Narration
            </label>
            <input
              id="b-narr"
              type="text"
              value={narration}
              onChange={(e) => setNarration(e.target.value)}
              placeholder="Monthly family allowance"
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleSave(false)}
              className="px-4 py-2 text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              Save Beneficiary
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleSave(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-[#38A5F4] text-white rounded-lg hover:bg-[#2295E8] disabled:opacity-60 cursor-pointer"
            >
              <Split className="w-4 h-4" />
              Save & Create Split Rule
            </button>
          </div>
        </div>
      )}

      {beneficiaries.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <Building2 className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="mt-3 text-base font-semibold text-slate-900">No external beneficiaries added</h3>
          <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">
            Add family members, landlords, or service providers to automate transfers on payday.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Beneficiary</th>
                  <th className="py-3 px-4">Bank & Account</th>
                  <th className="py-3 px-4">Split Rule</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {beneficiaries.map((b) => {
                  const linkedRule = splitRules.find(
                    (r) => r.destinationType === 'beneficiary' && r.destinationId === b.id,
                  );
                  return (
                    <tr key={b.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-slate-900">{b.name}</div>
                        <div className="text-xs text-slate-500">
                          {b.category}
                          {b.narration ? ` · ${b.narration}` : ''}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="text-slate-900">{b.bankName}</div>
                        <div className="text-xs text-slate-500 font-mono-tabular">
                          {b.maskedAccountNumber} · {b.accountName}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        {linkedRule ? (
                          <button
                            type="button"
                            onClick={() => onNavigateToCreateRule('beneficiary', b.id)}
                            className="text-xs font-medium text-[#0284C7] hover:underline cursor-pointer"
                          >
                            P{linkedRule.priority} ·{' '}
                            {linkedRule.allocationMethod === 'percentage'
                              ? formatBpsToPercent(linkedRule.allocationValue)
                              : formatKoboToNaira(linkedRule.allocationValue, { showDecimals: false })}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onNavigateToCreateRule('beneficiary', b.id)}
                            className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                          >
                            + Attach Split Rule
                          </button>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteBeneficiary(b.id);
                            await onRefresh();
                          }}
                          aria-label={`Remove ${b.name}`}
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded-md hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
