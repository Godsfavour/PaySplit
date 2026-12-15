import { useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, Lock, Menu, ShieldCheck, Split, Wallet, X } from 'lucide-react';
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
}

export function LandingPage({ onGetStarted, onSignIn }: LandingPageProps) {
  const [simSalaryInput, setSimSalaryInput] = useState('600000');
  const [storeNotice, setStoreNotice] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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
    <div className="min-h-screen bg-[#000000] text-white">
      {/* Above-the-Fold Figma Dark Hero Container (Linear #000000 -> #121212 + #33A7F5 Radial Glows) */}
      <div
        className="relative overflow-hidden"
        style={{
          backgroundImage: [
            'radial-gradient(62% 72% at 62% 62%, rgba(51, 167, 245, 0.25) 0%, rgba(51, 167, 245, 0.08) 74.9%, rgba(51, 167, 245, 0) 100%)',
            'radial-gradient(50% 55% at 18% 88%, rgba(51, 167, 245, 0.16) 0%, rgba(51, 167, 245, 0) 100%)',
            'linear-gradient(180deg, #000000 0%, #121212 100%)',
          ].join(', '),
        }}
      >
        {/* Exact Figma Top Navigation Bar */}
        <header className="max-w-[1320px] mx-auto px-5 sm:px-10 py-5 sm:py-6 flex items-center justify-between gap-4 sm:gap-8">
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

          <div className="flex items-center gap-3 sm:gap-6 shrink-0">
            <button
              type="button"
              onClick={onSignIn}
              className="hidden sm:inline-flex items-center gap-1.5 text-sm font-medium text-white hover:text-[#33A7F5] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Login</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onGetStarted}
              className="inline-flex items-center gap-1.5 sm:gap-2 px-3.5 sm:px-5 py-2 sm:py-2.5 text-xs sm:text-sm font-semibold text-white bg-[#33A7F5] rounded-lg hover:bg-[#2295E8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Get Started</span>
              <ArrowRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="md:hidden p-2 rounded-lg border border-white/15 text-slate-200 hover:text-white hover:border-white/30 cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </header>

        {/* Mobile Dropdown Menu */}
        {mobileMenuOpen && (
          <div className="md:hidden border-y border-white/10 bg-[#0A0E13]/95 backdrop-blur-md px-5 py-4 space-y-3">
            <a
              href="#about"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-1.5 text-sm font-medium text-slate-200 hover:text-white"
            >
              About PaySplit
            </a>
            <a
              href="#blog"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-1.5 text-sm font-medium text-slate-200 hover:text-white"
            >
              Blog
            </a>
            <a
              href="#contact"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-1.5 text-sm font-medium text-slate-200 hover:text-white"
            >
              Contact
            </a>
            <div className="pt-2 border-t border-white/10 flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onSignIn();
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-sm font-medium text-white border border-white/20 rounded-lg cursor-pointer"
              >
                <span>Login</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onGetStarted();
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-sm font-semibold text-white bg-[#33A7F5] rounded-lg cursor-pointer"
              >
                <span>Get Started</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Hero Split */}
        <section
          id="top"
          className="max-w-[1320px] mx-auto px-5 sm:px-10 pt-8 sm:pt-12 pb-0 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-end"
        >
          {/* Left Copy Column — Exact Word-for-Word */}
          <div className="lg:col-span-5 pb-4 sm:pb-10 lg:pb-24">
            <h1 className="text-[36px] sm:text-5xl xl:text-[56px] font-medium tracking-tight text-white leading-[1.08] font-display">
              We automate
              <br />
              salary partitions
              <br />
              that ignite
              <br />
              financial clarity.
            </h1>

            <div className="mt-7 sm:mt-8 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setStoreNotice('Paysplit iOS & Android apps are in beta. Launch the full web app via Get Started.');
                }}
                className="inline-flex items-center gap-3 px-4 py-2.5 rounded-lg bg-[#0A0E13]/90 border border-white/15 hover:border-white/35 transition-colors text-left cursor-pointer"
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
                className="inline-flex items-center gap-3 px-4 py-2.5 rounded-lg bg-[#0A0E13]/90 border border-white/15 hover:border-white/35 transition-colors text-left cursor-pointer"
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

          {/* Right MacBook Showcase Image from Figma */}
          <div className="lg:col-span-7 relative -mx-5 sm:-mx-10 lg:mx-0 lg:-mr-10 self-end">
            <img
              src="/assets/aistudio/MacBook-_13_0e90657a.png"
              alt="Paysplit salary partition dashboard preview on MacBook"
              className="w-full h-auto block select-none pointer-events-none"
            />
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
              BVN/NIN verification, Paystack webhook verification, downloadable PDF receipts, and formatted PDF statements.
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
              onClick={onGetStarted}
              className="hover:text-slate-900 transition-colors cursor-pointer"
            >
              Get Started
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
