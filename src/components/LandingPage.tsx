import { useMemo, useState } from 'react';
import { ArrowRight, Bell, CheckCircle2, Lock, Search, ShieldCheck, Split, Upload, Wallet } from 'lucide-react';
import {
  formatBpsToPercent,
  formatKoboToNaira,
  parseNairaInputToKobo,
} from '../domain/currency.ts';
import { calculateSplitAllocation } from '../domain/splitEngine.ts';
import type { SplitRule } from '../domain/types.ts';
import { PaysplitLogo } from './PaysplitLogo.tsx';

interface LandingPageProps {
  onGetStarted: () => void;
  onSignIn: () => void;
  onAdminPortal: () => void;
}

export function LandingPage({ onGetStarted, onSignIn, onAdminPortal }: LandingPageProps) {
  const [simSalaryInput, setSimSalaryInput] = useState('600000');
  const [storeNotice, setStoreNotice] = useState('');

  const simResult = useMemo(() => {
    let salaryKobo = 60_000_000;
    try {
      const parsed = parseNairaInputToKobo(simSalaryInput);
      if (parsed > 0) salaryKobo = parsed;
    } catch {
      salaryKobo = 60_000_000;
    }

    const demoRules: SplitRule[] = [
      {
        id: 'sim_1',
        uid: 'demo',
        name: 'Emergency Reserve',
        destinationType: 'wallet',
        destinationId: 'w1',
        destinationName: 'Emergency Savings Wallet',
        allocationMethod: 'percentage',
        allocationValue: 1000, // 10%
        priority: 1,
        status: 'active',
        createdAtMs: 100,
      },
      {
        id: 'sim_2',
        uid: 'demo',
        name: 'Family Upkeep',
        destinationType: 'beneficiary',
        destinationId: 'b1',
        destinationName: 'Chidinma Okafor (GTBank)',
        allocationMethod: 'fixed',
        allocationValue: 10_000_000, // ₦100,000
        priority: 2,
        status: 'active',
        createdAtMs: 200,
      },
      {
        id: 'sim_3',
        uid: 'demo',
        name: 'Annual Rent Goal',
        destinationType: 'wallet',
        destinationId: 'w2',
        destinationName: 'Rent & Housing Wallet',
        allocationMethod: 'fixed',
        allocationValue: 20_000_000, // ₦200,000
        priority: 3,
        status: 'active',
        createdAtMs: 300,
      },
    ];

    return calculateSplitAllocation({
      originalSalaryKobo: salaryKobo,
      availableFundsKobo: salaryKobo,
      rules: demoRules,
    });
  }, [simSalaryInput]);

  return (
    <div className="min-h-screen bg-[#04080C] text-white">
      {/* Above-the-Fold Figma Dark Hero Container */}
      <div
        className="relative overflow-hidden"
        style={{
          background:
            'radial-gradient(65% 75% at 62% 58%, rgba(16, 62, 88, 0.58) 0%, rgba(7, 22, 34, 0.88) 45%, #04070A 100%)',
        }}
      >
        {/* Exact Figma Top Navigation Bar */}
        <header className="max-w-[1320px] mx-auto px-6 sm:px-10 py-6 flex items-center justify-between gap-8">
          <a href="#top" className="whitespace-nowrap shrink-0">
            <PaysplitLogo />
          </a>

          <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-slate-200">
            <a href="#about" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              About PaySplit
            </a>
            <a href="#blog" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Blog
            </a>
            <a href="#contact" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Contact
            </a>
          </nav>

          <div className="flex items-center gap-6 shrink-0">
            <button
              type="button"
              onClick={onSignIn}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-white hover:text-[#38A5F4] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Login</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onGetStarted}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#38A5F4] rounded-lg hover:bg-[#2295E8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Get Started</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Hero Split */}
        <section
          id="top"
          className="max-w-[1320px] mx-auto px-6 sm:px-10 pt-10 pb-0 lg:pt-14 grid grid-cols-1 lg:grid-cols-12 gap-10 items-end"
        >
          {/* Left Copy Column — Exact Word-for-Word */}
          <div className="lg:col-span-5 pb-14 lg:pb-24">
            <h1 className="text-4xl sm:text-5xl xl:text-[56px] font-medium tracking-tight text-white leading-[1.08] font-display">
              We automate
              <br />
              salary partitions
              <br />
              that ignite
              <br />
              financial clarity.
            </h1>

            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <button
                type="button"
                onClick={() => {
                  setStoreNotice('Paysplit iOS & Android apps are in beta. Launch the full web app via Get Started.');
                }}
                className="inline-flex items-center gap-3 px-4 py-2.5 rounded-lg bg-[#0A0E13] border border-white/15 hover:border-white/35 transition-colors text-left cursor-pointer"
              >
                <svg className="w-5 h-5 fill-white shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.33c.64-.78 1.08-1.86.96-2.94-.93.04-2.06.62-2.72 1.4-.58.68-1.1 1.78-.96 2.84 1.04.08 2.08-.52 2.72-1.3z" />
                </svg>
                <span>
                  <span className="block text-[10px] leading-tight text-slate-300">Download on the</span>
                  <span className="block text-sm font-semibold leading-tight text-white">App Store</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setStoreNotice('Paysplit iOS & Android apps are in beta. Launch the full web app via Get Started.');
                }}
                className="inline-flex items-center gap-3 px-4 py-2.5 rounded-lg bg-[#0A0E13] border border-white/15 hover:border-white/35 transition-colors text-left cursor-pointer"
              >
                <svg className="w-5 h-5 fill-white shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M3.61 1.814L13.793 12 3.61 22.186a1.77 1.77 0 0 1-.61-1.34V3.154c0-.517.22-.998.61-1.34zm11.27 11.272l2.685 2.685-10.74 6.13 8.055-8.815zm3.78-1.957l2.92 1.667c.78.445.78 1.563 0 2.008l-2.92 1.667-2.99-2.671 2.99-2.671zM6.825 2.099l10.74 6.13-2.685 2.685-8.055-8.815z" />
                </svg>
                <span>
                  <span className="block text-[10px] leading-tight text-slate-300">Download on the</span>
                  <span className="block text-sm font-semibold leading-tight text-white">Google play</span>
                </span>
              </button>
            </div>

            {storeNotice && (
              <p className="mt-3 text-xs text-sky-300">{storeNotice}</p>
            )}
          </div>

          {/* Right Angled Laptop UI Showcase matching Figma */}
          <div className="lg:col-span-7 relative">
            <div className="rounded-t-2xl border-t-[10px] border-x-[10px] border-[#1B2028] bg-[#0B1118] shadow-2xl overflow-hidden">
              {/* Top bezel with camera dot */}
              <div className="h-3 bg-[#1B2028] flex items-center justify-center">
                <div className="w-1.5 h-1.5 rounded-full bg-slate-600" />
              </div>

              {/* Inner App Frame */}
              <div className="bg-[#F6F8FB] text-slate-900">
                {/* Dashboard Top Nav */}
                <div className="bg-white border-b border-slate-200 px-4 py-2.5 flex items-center justify-between text-[11px]">
                  <div className="flex items-center gap-2 font-bold text-slate-900">
                    <span className="w-3.5 h-3.5 rounded-full bg-[#38A5F4] inline-block" />
                    <span>Paysplit</span>
                  </div>
                  <div className="hidden sm:flex items-center gap-4 text-slate-500">
                    <span className="font-semibold text-slate-900 border-b-2 border-[#38A5F4] pb-1">
                      Dashboard
                    </span>
                    <span>Transactions</span>
                    <span>My Wallet</span>
                    <span>Split Rules</span>
                  </div>
                  <div className="flex items-center gap-2 text-slate-500">
                    <Search className="w-3.5 h-3.5" />
                    <Bell className="w-3.5 h-3.5" />
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-800 font-medium">
                      Paul
                    </span>
                  </div>
                </div>

                {/* Dark Greeting Hero Inside Laptop */}
                <div
                  className="px-5 pt-5 pb-12 text-white relative"
                  style={{
                    background:
                      'linear-gradient(125deg, #04080D 0%, #091D2C 55%, #061019 100%)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-base font-semibold">Good Afternoon, Paul!</div>
                      <div className="text-[10px] text-slate-400">Saturday, December 25th, 2025</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/10 text-[10px] font-medium">
                        Export <Upload className="w-3 h-3" />
                      </span>
                      <span className="px-3 py-1.5 rounded-md bg-[#38A5F4] text-white text-[10px] font-semibold">
                        + Create Wallet
                      </span>
                    </div>
                  </div>
                </div>

                {/* Overlapping 4 KPI Cards */}
                <div className="px-5 -mt-8 pb-5 space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="bg-white border border-slate-200 rounded-xl p-3">
                      <div className="text-[10px] text-slate-500">Unallocated Balance</div>
                      <div className="mt-1 text-base font-bold font-mono-tabular text-slate-900">
                        ₦850,000
                      </div>
                      <div className="mt-1 text-[9px] text-slate-400">
                        Direct deposit via Access Bank PLC{' '}
                        <span className="text-[#38A5F4] font-medium">Configure</span>
                      </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-3">
                      <div className="text-[10px] text-slate-500">Split Allocation</div>
                      <div className="mt-1 text-base font-bold font-mono-tabular text-slate-900">
                        ₦612,500
                      </div>
                      <div className="mt-1 text-[9px] text-emerald-600 font-medium">
                        + 72% of Salary
                      </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-3">
                      <div className="text-[10px] text-slate-500">Total in Vaults</div>
                      <div className="mt-1 text-base font-bold font-mono-tabular text-slate-900">
                        ₦1,610,000
                      </div>
                      <div className="mt-1 text-[9px] text-slate-400">4 Target Pockets</div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-3">
                      <div className="text-[10px] text-slate-500">Next Split Run</div>
                      <div className="mt-1 text-base font-bold text-slate-900">Nov 25, 2026</div>
                      <div className="mt-1 text-[9px] text-red-500">Fund Status · Unavailable</div>
                    </div>
                  </div>

                  {/* Bottom Cash Flow & Partition Row */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-7 bg-white border border-slate-200 rounded-xl p-3.5">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-semibold text-slate-800">
                          Salary Allocation &amp; Split Cash Flow
                        </span>
                        <span className="text-slate-400">Dec 01 – Dec 09</span>
                      </div>
                      <div className="mt-1 text-sm font-bold font-mono-tabular text-slate-900">
                        ₦850,000 <span className="text-[10px] font-normal text-emerald-600">+16% from last month</span>
                      </div>
                      <div className="mt-3 h-16 flex items-end gap-2">
                        {[38, 62, 50, 74, 88, 68, 92, 54].map((h, i) => (
                          <div
                            key={i}
                            className="flex-1 rounded-t bg-[#38A5F4]/80"
                            style={{ height: `${h}%` }}
                          />
                        ))}
                      </div>
                    </div>

                    <div className="sm:col-span-5 bg-white border border-slate-200 rounded-xl p-3.5 flex flex-col justify-between">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-semibold text-slate-800">Salary Partition</span>
                        <span className="text-[#38A5F4] font-medium">Edit rule &gt;</span>
                      </div>
                      <div className="my-2 text-center">
                        <div className="text-[10px] text-slate-400">Spend Account Remainder</div>
                        <div className="text-base font-bold font-mono-tabular text-slate-900">
                          ₦237,500
                        </div>
                        <div className="text-[9px] text-slate-400">28% Left for Living</div>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden flex">
                        <div className="bg-[#38A5F4] w-[42%]" />
                        <div className="bg-slate-800 w-[30%]" />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            {/* Laptop base lip */}
            <div className="h-3.5 bg-gradient-to-b from-[#2A313C] to-[#12161C] rounded-b-lg border-x border-b border-white/10" />
          </div>
        </section>
      </div>

      {/* About PaySplit + Interactive Kobo Split Breakdown */}
      <section id="about" className="bg-white text-slate-900 border-t border-slate-200 py-16">
        <div className="max-w-[1200px] mx-auto px-6">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div>
              <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
                Live Kobo Split Breakdown
              </h2>
              <p className="mt-2 text-sm text-slate-600 max-w-2xl">
                Test how PaySplit evaluates percentage and fixed rules in ascending priority. Percentage rules compute from the original confirmed salary; fixed rules never partially execute.
              </p>
            </div>
            <div className="w-full md:w-72">
              <label htmlFor="sim-salary" className="block text-xs font-medium text-slate-600 mb-1.5">
                Confirmed Salary Deposit (NGN)
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-500">
                  ₦
                </span>
                <input
                  id="sim-salary"
                  type="text"
                  value={simSalaryInput}
                  onChange={(e) => setSimSalaryInput(e.target.value)}
                  className="w-full pl-8 pr-4 py-2.5 text-sm font-mono-tabular font-semibold bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#38A5F4]"
                />
              </div>
            </div>
          </div>

          <div className="mt-8 border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Priority</th>
                    <th className="py-3 px-4">Rule &amp; Destination</th>
                    <th className="py-3 px-4">Method</th>
                    <th className="py-3 px-4 text-right">Requested</th>
                    <th className="py-3 px-4 text-right">Allocated</th>
                    <th className="py-3 px-4 text-right">Remaining After</th>
                    <th className="py-3 px-4">Outcome</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {simResult.items.map((item) => (
                    <tr key={item.ruleId} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4 font-mono-tabular font-semibold text-slate-700">
                        P{item.priority}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-slate-900">{item.ruleName}</div>
                        <div className="text-xs text-slate-500">
                          {item.destinationType === 'wallet' ? 'Wallet' : 'Beneficiary'} · {item.destinationName}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 font-mono-tabular">
                        {item.allocationMethod === 'percentage'
                          ? formatBpsToPercent(item.allocationValue)
                          : formatKoboToNaira(item.allocationValue, { showDecimals: false })}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-800">
                        {formatKoboToNaira(item.requestedKobo)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-tabular font-semibold text-slate-900">
                        {formatKoboToNaira(item.actualKobo)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-600">
                        {formatKoboToNaira(item.availableAfterKobo)}
                      </td>
                      <td className="py-3.5 px-4">
                        {item.status === 'Successful' ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#16A34A]">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Successful
                          </span>
                        ) : (
                          <span className="text-xs font-medium text-[#D97706]">
                            Skipped · {item.skipReason}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bg-slate-50 border-t border-slate-200 px-6 py-4 grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
              <div>
                <div className="text-xs text-slate-500">Total Allocated to Wallets &amp; Beneficiaries</div>
                <div className="mt-0.5 text-lg font-bold text-slate-900 font-mono-tabular">
                  {formatKoboToNaira(simResult.allocatedAmountKobo)}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Remaining in Salary Account</div>
                <div className="mt-0.5 text-lg font-bold text-[#38A5F4] font-mono-tabular">
                  {formatKoboToNaira(simResult.remainingSalaryKobo)}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Overall Execution Status</div>
                <div className="mt-0.5 text-lg font-bold text-slate-900">{simResult.status}</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Blog / Insights & Precision Features */}
      <section id="blog" className="bg-[#F8FAFC] text-slate-900 border-t border-slate-200 py-16">
        <div className="max-w-[1200px] mx-auto px-6 grid grid-cols-1 md:grid-cols-3 gap-8">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
            <Split className="w-5 h-5 text-[#38A5F4]" />
            <h3 className="text-base font-semibold text-slate-900">01. Deterministic Priority Rules</h3>
            <p className="text-sm text-slate-600">
              One rule per Wallet or Beneficiary. Insufficient-funds rules skip safely without blocking lower-priority splits.
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
            <Wallet className="w-5 h-5 text-[#38A5F4]" />
            <h3 className="text-base font-semibold text-slate-900">02. Double-Entry Kobo Ledger</h3>
            <p className="text-sm text-slate-600">
              Every salary confirmation, wallet credit, payout, and reversal records balanced debit and credit journal entries.
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
            <ShieldCheck className="w-5 h-5 text-[#38A5F4]" />
            <h3 className="text-base font-semibold text-slate-900">03. Nigerian KYC &amp; Statements</h3>
            <p className="text-sm text-slate-600">
              BVN/NIN verification, Paystack webhook verification, downloadable PDF receipts, and CSV/PDF statements.
            </p>
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer id="contact" className="border-t border-slate-200 bg-white text-slate-600">
        <div className="max-w-[1200px] mx-auto px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-sm">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-slate-400" />
            <span>Paysplit Nigeria · support@paysplit.ng</span>
          </div>
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={onSignIn}
              className="hover:text-slate-900 transition-colors cursor-pointer"
            >
              Customer Login
            </button>
            <button
              type="button"
              onClick={onAdminPortal}
              className="hover:text-slate-900 transition-colors cursor-pointer"
            >
              Admin Console
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
