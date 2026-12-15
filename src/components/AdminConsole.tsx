import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  ChevronRight,
  Eye,
  FileText,
  LogOut,
  Menu,
  Search,
  Send,
  Settings,
  Shield,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { formatKoboToNaira } from '../domain/currency.ts';
import type {
  AdminAuditLog,
  KycStatus,
  KycVerification,
  SalaryAccount,
  SalaryPayment,
  SplitExecution,
  UserProfile,
} from '../domain/types.ts';
import { logOut } from '../lib/firebase.ts';
import { sanitizeAvatarUrl } from '../lib/safeUrl.ts';
import {
  loadAdminOverviewData,
  loadCustomerWorkspace,
} from '../services/paysplitService.ts';
import {
  AdminManageUsersView,
  type InspectedCustomerWorkspace,
} from './AdminManageUsersView.tsx';
import { AdminSettingsView } from './AdminSettingsView.tsx';
import { PaysplitLogo } from './PaysplitLogo.tsx';

interface AdminConsoleProps {
  adminUser: User;
  adminProfile: UserProfile;
  onRefreshProfile: () => Promise<void>;
  onSwitchToCustomer: () => void;
}

type AdminTab = 'overview' | 'users' | 'settings' | 'ledger';

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good Morning';
  if (hour < 17) return 'Good Afternoon';
  return 'Good Evening';
}

function getFormattedToday(): { weekday: string; rest: string } {
  const now = new Date();
  const weekday = now.toLocaleDateString('en-US', { weekday: 'long' });
  const month = now.toLocaleDateString('en-US', { month: 'long' });
  const day = now.getDate();
  const year = now.getFullYear();
  const mod100 = day % 100;
  let suffix = 'th';
  if (mod100 < 11 || mod100 > 13) {
    if (day % 10 === 1) suffix = 'st';
    else if (day % 10 === 2) suffix = 'nd';
    else if (day % 10 === 3) suffix = 'rd';
  }
  return { weekday, rest: `${month} ${day}${suffix}, ${year}` };
}

function formatShortDate(value: unknown): string {
  if (!value) return '—';
  let date: Date | null = null;
  if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate: unknown }).toDate === 'function'
  ) {
    date = (value as { toDate: () => Date }).toDate();
  } else if (
    typeof value === 'object' &&
    value !== null &&
    'seconds' in value &&
    typeof (value as { seconds: unknown }).seconds === 'number'
  ) {
    date = new Date((value as { seconds: number }).seconds * 1000);
  } else if (typeof value === 'string' || typeof value === 'number') {
    date = new Date(value);
  }
  if (!date || Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function getKycVerificationLabel(status: KycStatus): string {
  if (status === 'Approved') return 'Verified';
  if (status === 'Not Started') return 'Unverified';
  return status;
}

function getStatusPillStyle(status: KycStatus): { label: string; className: string } {
  if (status === 'Approved') {
    return {
      label: 'Active',
      className: 'bg-[#ECFDF5] text-[#16A34A]',
    };
  }
  if (status === 'Rejected') {
    return {
      label: 'Rejected',
      className: 'bg-red-50 text-red-700',
    };
  }
  return {
    label: status === 'Not Started' ? 'Pending' : status,
    className: 'bg-amber-50 text-amber-700',
  };
}

function getPaymentStatusStyle(status: SalaryPayment['status']): {
  label: string;
  className: string;
} {
  if (status === 'Split Completed' || status === 'Confirmed') {
    return {
      label: status === 'Split Completed' ? 'Completed' : 'Confirmed',
      className: 'bg-[#ECFDF5] text-[#16A34A]',
    };
  }
  if (status === 'Failed') {
    return {
      label: 'Failed',
      className: 'bg-red-50 text-red-700',
    };
  }
  return {
    label: status,
    className: 'bg-amber-50 text-amber-700',
  };
}

export function AdminConsole({
  adminUser,
  adminProfile,
  onRefreshProfile,
  onSwitchToCustomer,
}: AdminConsoleProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  // Searches & filters
  const [recentUsersSearch, setRecentUsersSearch] = useState('');
  const [recentPaymentsSearch, setRecentPaymentsSearch] = useState('');
  const [selectedUserIds, setSelectedUserIds] = useState<Record<string, boolean>>({});
  const [manageUsersFilter, setManageUsersFilter] = useState<'all' | 'verified' | 'unverified'>('all');

  const [profiles, setProfiles] = useState<UserProfile[]>([]);
  const [kycVerifications, setKycVerifications] = useState<KycVerification[]>([]);
  const [salaryAccounts, setSalaryAccounts] = useState<SalaryAccount[]>([]);
  const [payments, setPayments] = useState<SalaryPayment[]>([]);
  const [executions, setExecutions] = useState<SplitExecution[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);

  // Selected user inspection state
  const [selectedUid, setSelectedUid] = useState<string>('');
  const [inspectedUser, setInspectedUser] = useState<InspectedCustomerWorkspace | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  // Payment detail modal on Overview / Ledger
  const [selectedPayment, setSelectedPayment] = useState<SalaryPayment | null>(null);

  const recentUsersSearchRef = useRef<HTMLInputElement | null>(null);

  const adminDisplayName = useMemo(() => {
    const raw =
      `${adminProfile.firstName ?? ''} ${adminProfile.lastName ?? ''}`.trim() ||
      adminUser.displayName?.trim();
    if (raw) return raw.split(/\s+/)[0];
    const emailPart = adminUser.email?.split('@')[0]?.trim();
    if (!emailPart) return 'Admin';
    return emailPart.charAt(0).toUpperCase() + emailPart.slice(1);
  }, [adminProfile.firstName, adminProfile.lastName, adminUser.displayName, adminUser.email]);

  const adminInitials = useMemo(() => {
    const parts = (
      `${adminProfile.firstName ?? ''} ${adminProfile.lastName ?? ''}`.trim() ||
      adminUser.displayName?.trim() ||
      adminDisplayName
    )
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return adminDisplayName.slice(0, 2).toUpperCase();
  }, [adminProfile.firstName, adminProfile.lastName, adminUser.displayName, adminDisplayName]);

  const today = useMemo(() => getFormattedToday(), []);

  const refreshAdmin = useCallback(async () => {
    setError('');
    try {
      const data = await loadAdminOverviewData();
      setProfiles(data.profiles);
      setKycVerifications(data.kycVerifications);
      setSalaryAccounts(data.salaryAccounts);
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

  useEffect(() => {
    if (!profileMenuOpen && !selectedPayment) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setProfileMenuOpen(false);
        setSelectedPayment(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [profileMenuOpen, selectedPayment]);

  const inspectUser = useCallback(async (uid: string) => {
    if (!uid) return;
    setSelectedUid(uid);
    setInspectLoading(true);
    setError('');
    try {
      const ws = await loadCustomerWorkspace(uid);
      setInspectedUser(ws);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not inspect user.');
    } finally {
      setInspectLoading(false);
    }
  }, []);

  const profilesByUid = useMemo(() => {
    const map = new Map<string, UserProfile>();
    for (const p of profiles) {
      map.set(p.uid, p);
    }
    return map;
  }, [profiles]);

  const verifiedCount = useMemo(
    () => profiles.filter((p) => p.kycStatus === 'Approved').length,
    [profiles],
  );

  const pendingVerificationCount = useMemo(
    () =>
      profiles.filter(
        (p) => p.kycStatus !== 'Approved' && p.kycStatus !== 'Rejected',
      ).length,
    [profiles],
  );

  const verificationRatePct = useMemo(() => {
    if (profiles.length === 0) return 0;
    return Math.round((verifiedCount / profiles.length) * 100);
  }, [profiles.length, verifiedCount]);

  const totalConfirmedSalaryKobo = useMemo(
    () => payments.reduce((sum, p) => sum + p.amountKobo, 0),
    [payments],
  );

  const disbursedEmployeesCount = useMemo(
    () => new Set(payments.map((p) => p.uid)).size,
    [payments],
  );

  const filteredRecentUsers = useMemo(() => {
    const q = recentUsersSearch.trim().toLowerCase();
    if (!q) return profiles;
    return profiles.filter(
      (p) =>
        `${p.firstName} ${p.lastName}`.toLowerCase().includes(q) ||
        p.email.toLowerCase().includes(q) ||
        p.kycStatus.toLowerCase().includes(q),
    );
  }, [profiles, recentUsersSearch]);

  const shownRecentUsers = useMemo(
    () => filteredRecentUsers.slice(0, 7),
    [filteredRecentUsers],
  );

  const filteredRecentPayments = useMemo(() => {
    const q = recentPaymentsSearch.trim().toLowerCase();
    if (!q) return payments;
    return payments.filter((pay) => {
      const owner = profilesByUid.get(pay.uid);
      const ownerText = owner
        ? `${owner.firstName} ${owner.lastName} ${owner.email}`.toLowerCase()
        : '';
      return (
        ownerText.includes(q) ||
        pay.id.toLowerCase().includes(q) ||
        pay.reference.toLowerCase().includes(q) ||
        pay.status.toLowerCase().includes(q)
      );
    });
  }, [payments, profilesByUid, recentPaymentsSearch]);

  const shownRecentPayments = useMemo(
    () => filteredRecentPayments.slice(0, 7),
    [filteredRecentPayments],
  );

  const allShownUsersSelected =
    shownRecentUsers.length > 0 &&
    shownRecentUsers.every((u) => Boolean(selectedUserIds[u.uid]));

  const navItems: Array<{ id: AdminTab; label: string; isActive: boolean }> = [
    { id: 'overview', label: 'Overview', isActive: activeTab === 'overview' },
    { id: 'users', label: 'Manage Users', isActive: activeTab === 'users' },
    { id: 'settings', label: 'Settings', isActive: activeTab === 'settings' },
  ];

  return (
    <div className="min-h-screen bg-white flex flex-col text-slate-900">
      {/* Top White Navigation Bar */}
      <header className="bg-white border-b border-slate-200/80 sticky top-0 z-30">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          {/* Left: Mobile Menu + Paysplit Brand */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open admin navigation menu"
              className="md:hidden p-1.5 rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className="cursor-pointer focus:outline-none"
            >
              <PaysplitLogo darkText />
            </button>
          </div>

          {/* Center: Desktop Primary Navigation Tabs */}
          <nav className="hidden md:flex items-center gap-8 h-full">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'users') {
                    setSelectedUid('');
                    setInspectedUser(null);
                  }
                  setActiveTab(item.id);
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

          {/* Right: Search, Bell, Admin Profile Pill */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (activeTab !== 'overview') {
                  setActiveTab('overview');
                }
                window.setTimeout(() => {
                  recentUsersSearchRef.current?.focus();
                  recentUsersSearchRef.current?.scrollIntoView({
                    behavior: 'smooth',
                    block: 'center',
                  });
                }, 60);
              }}
              aria-label="Search recent users"
              className="w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center cursor-pointer"
            >
              <Search className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('ledger')}
              aria-label="View full ledger and audit logs"
              className="relative w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {pendingVerificationCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#33A7F5]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setProfileMenuOpen(true)}
              aria-label="Open administrator profile menu"
              className="inline-flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer"
            >
              {sanitizeAvatarUrl(adminProfile.photoDataUrl || adminUser.photoURL) ? (
                <img
                  src={sanitizeAvatarUrl(adminProfile.photoDataUrl || adminUser.photoURL)}
                  alt={adminDisplayName}
                  referrerPolicy="no-referrer"
                  className="w-6 h-6 rounded-full object-cover shrink-0"
                />
              ) : (
                <span className="w-6 h-6 rounded-full bg-[#33A7F5]/15 text-[#0284C7] text-[11px] font-bold flex items-center justify-center shrink-0">
                  {adminInitials}
                </span>
              )}
              <span className="hidden sm:inline text-xs font-semibold text-slate-800 max-w-[96px] truncate">
                {adminDisplayName}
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
                aria-label="Close admin navigation"
              >
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {[
                { id: 'overview' as AdminTab, label: 'Overview', Icon: Shield },
                { id: 'users' as AdminTab, label: 'Manage Users', Icon: Users },
                { id: 'ledger' as AdminTab, label: 'Ledger & Audit Logs', Icon: FileText },
                { id: 'settings' as AdminTab, label: 'Settings', Icon: Settings },
              ].map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg cursor-pointer ${
                      active ? 'bg-sky-50 text-[#0284C7]' : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <item.Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200 space-y-2">
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  onSwitchToCustomer();
                }}
                className="w-full py-2 px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-2 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Customer View
              </button>
              <button
                type="button"
                onClick={() => void logOut()}
                className="w-full py-2 px-3 rounded-lg bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-[1320px] w-full mx-auto px-4 sm:px-8 py-7 space-y-6">
        {error && (
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">
            {error}
          </div>
        )}
        {notice && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
            {notice}
          </div>
        )}

        {/* OVERVIEW TAB */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            {/* Hero Greeting + Date */}
            <div>
              <h1 className="text-2xl sm:text-[32px] font-medium tracking-tight text-slate-900 font-display">
                {getTimeGreeting()}, {adminDisplayName}!
              </h1>
              <p className="mt-1 text-xs sm:text-sm text-slate-500">
                <span className="font-semibold text-slate-900">{today.weekday},</span>{' '}
                {today.rest}
              </p>
            </div>

            {/* 4 Soft-Blue KPI Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Total Users */}
              <div className="bg-[#F6FAFE] border border-slate-100 rounded-2xl p-5 flex flex-col justify-between min-h-[144px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs sm:text-sm font-medium text-slate-600">
                    Total Users
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedUid('');
                      setInspectedUser(null);
                      setManageUsersFilter('all');
                      setActiveTab('users');
                    }}
                    aria-label="Browse total users"
                    className="text-slate-400 hover:text-slate-900 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="mt-4 text-2xl sm:text-[28px] font-bold text-slate-900 font-mono-tabular">
                  {loading ? '—' : profiles.length}
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500">Enrolled Employees</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedUid('');
                      setInspectedUser(null);
                      setManageUsersFilter('all');
                      setActiveTab('users');
                    }}
                    className="text-[#33A7F5] font-medium hover:underline whitespace-nowrap cursor-pointer"
                  >
                    Browse/view all
                  </button>
                </div>
              </div>

              {/* Verified Users */}
              <div className="bg-[#F6FAFE] border border-slate-100 rounded-2xl p-5 flex flex-col justify-between min-h-[144px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs sm:text-sm font-medium text-slate-600">
                    Verified Users
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedUid('');
                      setInspectedUser(null);
                      setManageUsersFilter('verified');
                      setActiveTab('users');
                    }}
                    aria-label="View verified users"
                    className="text-slate-400 hover:text-slate-900 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="mt-4 text-2xl sm:text-[28px] font-bold text-slate-900 font-mono-tabular">
                  {loading ? '—' : verifiedCount}
                </div>

                <div className="mt-3 text-xs text-slate-500 font-mono-tabular">
                  {loading ? '—' : `${verificationRatePct}% verification rate`}
                </div>
              </div>

              {/* Pending Verification */}
              <div className="bg-[#F6FAFE] border border-slate-100 rounded-2xl p-5 flex flex-col justify-between min-h-[144px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs sm:text-sm font-medium text-slate-600">
                    Pending Verification
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedUid('');
                      setInspectedUser(null);
                      setManageUsersFilter('unverified');
                      setActiveTab('users');
                    }}
                    aria-label="View pending verifications"
                    className="text-slate-400 hover:text-slate-900 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="mt-4 text-2xl sm:text-[28px] font-bold text-slate-900 font-mono-tabular">
                  {loading ? '—' : pendingVerificationCount}
                </div>

                <div className="mt-3 text-xs text-slate-500">
                  Pending compliance ID review
                </div>
              </div>

              {/* Total Salary Paid */}
              <div className="bg-[#F6FAFE] border border-slate-100 rounded-2xl p-5 flex flex-col justify-between min-h-[144px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs sm:text-sm font-medium text-slate-600">
                    Total Salary Paid
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('ledger')}
                    aria-label="Open salary ledger"
                    className="text-slate-400 hover:text-slate-900 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="mt-4 text-2xl sm:text-[28px] font-bold text-slate-900 font-mono-tabular truncate">
                  {loading
                    ? '—'
                    : formatKoboToNaira(totalConfirmedSalaryKobo, {
                        showDecimals: totalConfirmedSalaryKobo % 100 !== 0,
                      })}
                </div>

                <div className="mt-3 text-xs text-slate-500">
                  disbursed to {loading ? '—' : disbursedEmployeesCount} employee
                  {disbursedEmployeesCount === 1 ? '' : 's'}
                </div>
              </div>
            </div>

            {/* Dual Recent Activity Cards inside Subtle Outer Container */}
            <div className="rounded-2xl border border-slate-200/80 bg-[#FAFBFD] p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
              {/* Left Card: Recent Users */}
              <div className="bg-white border border-slate-200/80 rounded-2xl p-4 sm:p-5 flex flex-col justify-between">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-sm sm:text-base font-semibold text-slate-900">
                      Recent Users
                    </h2>
                    <div className="relative w-full sm:w-52">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        ref={recentUsersSearchRef}
                        type="text"
                        value={recentUsersSearch}
                        onChange={(e) => setRecentUsersSearch(e.target.value)}
                        placeholder="Search"
                        aria-label="Search recent users"
                        className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                      />
                    </div>
                  </div>

                  <div className="mt-4 rounded-xl border border-slate-200/80 overflow-x-auto bg-white">
                    {loading ? (
                      <div className="py-12 text-center text-xs text-slate-500">
                        Loading registered employees...
                      </div>
                    ) : shownRecentUsers.length === 0 ? (
                      <div className="py-12 px-4 text-center space-y-1.5">
                        <div className="text-sm font-medium text-slate-700">
                          {recentUsersSearch.trim()
                            ? 'No matching users found'
                            : 'No registered users yet'}
                        </div>
                        <p className="text-xs text-slate-400">
                          {recentUsersSearch.trim()
                            ? 'Try a different name, email, or verification status.'
                            : 'Employee accounts will appear here once customers sign up.'}
                        </p>
                      </div>
                    ) : (
                      <table className="w-full text-left border-collapse text-xs min-w-[490px]">
                        <thead>
                          <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-500">
                            <th className="py-2.5 pl-3.5 pr-2 w-8">
                              <input
                                type="checkbox"
                                checked={allShownUsersSelected}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setSelectedUserIds((prev) => {
                                    const next = { ...prev };
                                    for (const u of shownRecentUsers) {
                                      next[u.uid] = checked;
                                    }
                                    return next;
                                  });
                                }}
                                aria-label="Select all visible recent users"
                                className="w-3.5 h-3.5 rounded border-slate-300 text-[#33A7F5] focus:ring-[#33A7F5]"
                              />
                            </th>
                            <th className="py-2.5 pr-3">Employee</th>
                            <th className="py-2.5 pr-3">Joined</th>
                            <th className="py-2.5 pr-3">Verification</th>
                            <th className="py-2.5 pr-3">Status</th>
                            <th className="py-2.5 pr-3.5 text-center">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {shownRecentUsers.map((u) => {
                            const statusStyle = getStatusPillStyle(u.kycStatus);
                            return (
                              <tr
                                key={u.uid}
                                className="hover:bg-slate-50/70 transition-colors"
                              >
                                <td className="py-2.5 pl-3.5 pr-2">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(selectedUserIds[u.uid])}
                                    onChange={(e) =>
                                      setSelectedUserIds((prev) => ({
                                        ...prev,
                                        [u.uid]: e.target.checked,
                                      }))
                                    }
                                    aria-label={`Select ${u.firstName} ${u.lastName}`}
                                    className="w-3.5 h-3.5 rounded border-slate-300 text-[#33A7F5] focus:ring-[#33A7F5]"
                                  />
                                </td>
                                <td className="py-2.5 pr-3 max-w-[170px]">
                                  <div className="font-medium text-slate-900 truncate">
                                    {u.firstName} {u.lastName}
                                  </div>
                                  <div className="text-[11px] text-slate-400 truncate">
                                    {u.email}
                                  </div>
                                </td>
                                <td className="py-2.5 pr-3 text-slate-700 whitespace-nowrap">
                                  {formatShortDate(u.createdAt)}
                                </td>
                                <td className="py-2.5 pr-3 text-slate-700 whitespace-nowrap">
                                  {getKycVerificationLabel(u.kycStatus)}
                                </td>
                                <td className="py-2.5 pr-3 whitespace-nowrap">
                                  <span
                                    className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-medium ${statusStyle.className}`}
                                  >
                                    {statusStyle.label}
                                  </span>
                                </td>
                                <td className="py-2.5 pr-3.5 text-center">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActiveTab('users');
                                      void inspectUser(u.uid);
                                    }}
                                    aria-label={`Inspect ${u.firstName} ${u.lastName}`}
                                    className="p-1 rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                                  >
                                    <Eye className="w-4 h-4" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500">
                    Showing {shownRecentUsers.length} of {filteredRecentUsers.length} activity entries
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedUid('');
                      setInspectedUser(null);
                      setManageUsersFilter('all');
                      setActiveTab('users');
                    }}
                    className="inline-flex items-center gap-1 text-[#33A7F5] font-medium hover:underline whitespace-nowrap cursor-pointer"
                  >
                    <span>View Full List</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Right Card: Recent Salary payment */}
              <div className="bg-white border border-slate-200/80 rounded-2xl p-4 sm:p-5 flex flex-col justify-between">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-sm sm:text-base font-semibold text-slate-900">
                      Recent Salary payment
                    </h2>
                    <div className="relative w-full sm:w-52">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={recentPaymentsSearch}
                        onChange={(e) => setRecentPaymentsSearch(e.target.value)}
                        placeholder="Search"
                        aria-label="Search recent salary payments"
                        className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                      />
                    </div>
                  </div>

                  <div className="mt-4 rounded-xl border border-slate-200/80 overflow-x-auto bg-white">
                    {loading ? (
                      <div className="py-12 text-center text-xs text-slate-500">
                        Loading salary payments...
                      </div>
                    ) : shownRecentPayments.length === 0 ? (
                      <div className="py-12 px-4 text-center space-y-2.5">
                        <div className="text-sm font-medium text-slate-700">
                          {recentPaymentsSearch.trim()
                            ? 'No matching salary payments found'
                            : 'No salary payments recorded yet'}
                        </div>
                        <p className="text-xs text-slate-400">
                          {recentPaymentsSearch.trim()
                            ? 'Try a different employee name, Pay ID, or status.'
                            : 'Confirmed payroll deposits and split disbursements will appear here.'}
                        </p>
                        {!recentPaymentsSearch.trim() && (
                          <button
                            type="button"
                            onClick={() => setActiveTab('ledger')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-white text-xs font-medium cursor-pointer"
                          >
                            <Send className="w-3.5 h-3.5" />
                            Open Pay-In &amp; Ledger
                          </button>
                        )}
                      </div>
                    ) : (
                      <table className="w-full text-left border-collapse text-xs min-w-[500px]">
                        <thead>
                          <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-500">
                            <th className="py-2.5 pl-3.5 pr-3">Employee</th>
                            <th className="py-2.5 pr-3">Pay ID</th>
                            <th className="py-2.5 pr-3">Status</th>
                            <th className="py-2.5 pr-3">Amount</th>
                            <th className="py-2.5 pr-3.5 text-center">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {shownRecentPayments.map((pay) => {
                            const owner = profilesByUid.get(pay.uid);
                            const ownerName = owner
                              ? `${owner.firstName} ${owner.lastName}`
                              : pay.uid;
                            const ownerEmail = owner?.email ?? 'Customer account';
                            const payStyle = getPaymentStatusStyle(pay.status);

                            return (
                              <tr
                                key={pay.id}
                                className="hover:bg-slate-50/70 transition-colors"
                              >
                                <td className="py-2.5 pl-3.5 pr-3 max-w-[180px]">
                                  <div className="flex items-center gap-2.5">
                                    <span className="w-7 h-7 rounded-lg bg-[#EFF8FF] text-[#33A7F5] flex items-center justify-center shrink-0">
                                      <Upload className="w-3.5 h-3.5" />
                                    </span>
                                    <div className="min-w-0">
                                      <div className="font-medium text-slate-900 truncate">
                                        {ownerName}
                                      </div>
                                      <div className="text-[11px] text-slate-400 truncate">
                                        {ownerEmail}
                                      </div>
                                    </div>
                                  </div>
                                </td>
                                <td className="py-2.5 pr-3 font-mono-tabular text-slate-700 whitespace-nowrap max-w-[115px] truncate">
                                  {pay.reference || pay.id}
                                </td>
                                <td className="py-2.5 pr-3 whitespace-nowrap">
                                  <span
                                    className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-medium ${payStyle.className}`}
                                  >
                                    {payStyle.label}
                                  </span>
                                </td>
                                <td className="py-2.5 pr-3 font-mono-tabular font-medium text-[#33A7F5] whitespace-nowrap">
                                  -
                                  {formatKoboToNaira(pay.amountKobo, {
                                    showDecimals: pay.amountKobo % 100 !== 0,
                                  })}
                                </td>
                                <td className="py-2.5 pr-3.5 text-center">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedPayment(pay)}
                                    aria-label={`Inspect payment ${pay.reference || pay.id}`}
                                    className="p-1 rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                                  >
                                    <Upload className="w-4 h-4" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500">
                    Showing {shownRecentPayments.length} of {filteredRecentPayments.length} activity entries
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('ledger')}
                    className="inline-flex items-center gap-1 text-[#33A7F5] font-medium hover:underline whitespace-nowrap cursor-pointer"
                  >
                    <span>View Full Ledger</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* MANAGE USERS TAB (Directory + 5-tab Employee Detail View) */}
        {activeTab === 'users' && (
          <AdminManageUsersView
            adminUser={adminUser}
            loading={loading}
            profiles={profiles}
            kycVerifications={kycVerifications}
            salaryAccounts={salaryAccounts}
            payments={payments}
            selectedUid={selectedUid}
            inspectedUser={inspectedUser}
            inspectLoading={inspectLoading}
            initialFilter={manageUsersFilter}
            onNavigateOverview={() => {
              setSelectedUid('');
              setInspectedUser(null);
              setActiveTab('overview');
            }}
            onInspectUser={inspectUser}
            onClearSelectedUser={() => {
              setSelectedUid('');
              setInspectedUser(null);
            }}
            onRefreshAll={refreshAdmin}
            onNotify={setNotice}
            onError={setError}
          />
        )}

        {/* LEDGER & AUDIT LOGS VIEW (opened via View Full Ledger, Bell, or Total Salary Paid) */}
        {activeTab === 'ledger' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 font-display">
                  Salary Ledger &amp; Audit Logs
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                  Full platform salary payments, split executions, and administrative audit records.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('overview')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Overview
              </button>
            </div>

            {/* Salary Payments Ledger */}
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">Salary Payments Ledger</h2>
                <span className="text-xs text-slate-500 font-mono-tabular">
                  {payments.length} record{payments.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                      <th className="py-3 px-4">Employee</th>
                      <th className="py-3 px-4">Reference</th>
                      <th className="py-3 px-4 text-right">Amount</th>
                      <th className="py-3 px-4 text-right">Allocated</th>
                      <th className="py-3 px-4 text-right">Remaining</th>
                      <th className="py-3 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {payments.map((pay) => {
                      const owner = profilesByUid.get(pay.uid);
                      const payStyle = getPaymentStatusStyle(pay.status);
                      return (
                        <tr key={pay.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-slate-900">
                              {owner ? `${owner.firstName} ${owner.lastName}` : pay.uid}
                            </div>
                            {owner && (
                              <div className="text-[11px] text-slate-400">{owner.email}</div>
                            )}
                          </td>
                          <td className="py-2.5 px-4 font-mono-tabular">{pay.reference}</td>
                          <td className="py-2.5 px-4 text-right font-mono-tabular font-medium">
                            {formatKoboToNaira(pay.amountKobo)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono-tabular">
                            {formatKoboToNaira(pay.allocatedKobo)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono-tabular">
                            {formatKoboToNaira(pay.remainingKobo)}
                          </td>
                          <td className="py-2.5 px-4">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-medium ${payStyle.className}`}
                            >
                              {payStyle.label}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                    {payments.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                          No salary payments recorded across the platform yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Split Executions */}
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">Platform Split Executions</h2>
                <span className="text-xs text-slate-500 font-mono-tabular">
                  {executions.length} run{executions.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                      <th className="py-3 px-4">Execution ID</th>
                      <th className="py-3 px-4">Type</th>
                      <th className="py-3 px-4 text-right">Salary</th>
                      <th className="py-3 px-4 text-right">Allocated</th>
                      <th className="py-3 px-4 text-right">Remaining</th>
                      <th className="py-3 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {executions.map((ex) => (
                      <tr key={ex.id}>
                        <td className="py-2.5 px-4 font-mono-tabular">{ex.id}</td>
                        <td className="py-2.5 px-4">{ex.executionType}</td>
                        <td className="py-2.5 px-4 text-right font-mono-tabular">
                          {formatKoboToNaira(ex.originalSalaryKobo)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono-tabular">
                          {formatKoboToNaira(ex.allocatedAmountKobo)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono-tabular">
                          {formatKoboToNaira(ex.remainingSalaryKobo)}
                        </td>
                        <td className="py-2.5 px-4 font-medium">{ex.status}</td>
                      </tr>
                    ))}
                    {executions.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                          No split executions recorded yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Admin Audit Logs */}
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100">
                <h2 className="text-sm font-semibold text-slate-900">Administrative Audit Trail</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                      <th className="py-3 px-4">Admin</th>
                      <th className="py-3 px-4">Action</th>
                      <th className="py-3 px-4">Target UID</th>
                      <th className="py-3 px-4 text-right">Amount</th>
                      <th className="py-3 px-4">Reference</th>
                      <th className="py-3 px-4">Outcome &amp; Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2.5 px-4">{log.adminEmail}</td>
                        <td className="py-2.5 px-4 font-mono-tabular">{log.action}</td>
                        <td className="py-2.5 px-4 font-mono-tabular text-slate-500">
                          {log.targetUid}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono-tabular">
                          {log.amountKobo > 0 ? formatKoboToNaira(log.amountKobo) : '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono-tabular">
                          {log.providerReference || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-slate-700">
                          <span className="font-semibold">{log.outcome}</span> · {log.details}
                        </td>
                      </tr>
                    ))}
                    {auditLogs.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                          No administrative audit records yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* SETTINGS TAB */}
        {activeTab === 'settings' && (
          <AdminSettingsView
            adminUser={adminUser}
            adminProfile={adminProfile}
            onNavigateOverview={() => setActiveTab('overview')}
            onRefreshProfile={onRefreshProfile}
          />
        )}
      </main>

      {/* Top-Right Profile Modal */}
      {profileMenuOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-start justify-end p-4 sm:p-6"
          role="dialog"
          aria-modal="true"
          onClick={() => setProfileMenuOpen(false)}
        >
          <div
            className="bg-white rounded-2xl w-full max-w-sm shadow-2xl border border-slate-100 p-5 space-y-4 mt-12"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-10 h-10 rounded-full bg-[#33A7F5]/15 text-[#0284C7] text-xs font-bold flex items-center justify-center shrink-0">
                  {adminInitials}
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 truncate">
                    {adminUser.displayName || adminDisplayName}
                  </div>
                  <div className="text-xs text-slate-500 truncate">{adminUser.email}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setProfileMenuOpen(false)}
                aria-label="Close admin profile modal"
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="border-t border-slate-100 pt-3 space-y-1.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setProfileMenuOpen(false);
                  setSelectedUid('');
                  setInspectedUser(null);
                  setActiveTab('users');
                }}
                className="w-full px-3 py-2 rounded-lg text-left text-slate-700 hover:bg-slate-50 font-medium cursor-pointer"
              >
                Manage Users
              </button>
              <button
                type="button"
                onClick={() => {
                  setProfileMenuOpen(false);
                  setActiveTab('ledger');
                }}
                className="w-full px-3 py-2 rounded-lg text-left text-slate-700 hover:bg-slate-50 font-medium cursor-pointer"
              >
                Salary Ledger &amp; Audit Logs
              </button>
              <button
                type="button"
                onClick={() => {
                  setProfileMenuOpen(false);
                  setActiveTab('settings');
                }}
                className="w-full px-3 py-2 rounded-lg text-left text-slate-700 hover:bg-slate-50 font-medium cursor-pointer"
              >
                Admin Settings
              </button>
              <button
                type="button"
                onClick={() => {
                  setProfileMenuOpen(false);
                  onSwitchToCustomer();
                }}
                className="w-full px-3 py-2 rounded-lg text-left text-slate-700 hover:bg-slate-50 font-medium cursor-pointer"
              >
                Switch to Customer View
              </button>
            </div>

            <div className="border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => {
                  setProfileMenuOpen(false);
                  void logOut();
                }}
                className="w-full py-2.5 px-4 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-medium text-white cursor-pointer"
              >
                Sign out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Selected Salary Payment Modal */}
      {selectedPayment && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedPayment(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-100 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Salary Payment Details</h3>
              <button
                type="button"
                onClick={() => setSelectedPayment(null)}
                aria-label="Close salary payment details"
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs border-t border-slate-100 pt-3">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Employee</span>
                <span className="font-medium text-slate-900">
                  {profilesByUid.get(selectedPayment.uid)
                    ? `${profilesByUid.get(selectedPayment.uid)!.firstName} ${profilesByUid.get(selectedPayment.uid)!.lastName}`
                    : selectedPayment.uid}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Reference</span>
                <span className="font-mono-tabular text-slate-900">
                  {selectedPayment.reference}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Gross Salary</span>
                <span className="font-mono-tabular font-semibold text-slate-900">
                  {formatKoboToNaira(selectedPayment.amountKobo)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Allocated</span>
                <span className="font-mono-tabular text-slate-900">
                  {formatKoboToNaira(selectedPayment.allocatedKobo)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Remaining</span>
                <span className="font-mono-tabular text-slate-900">
                  {formatKoboToNaira(selectedPayment.remainingKobo)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Status</span>
                <span className="font-medium text-slate-900">{selectedPayment.status}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  const targetUid = selectedPayment.uid;
                  setSelectedPayment(null);
                  setActiveTab('users');
                  void inspectUser(targetUid);
                }}
                className="py-2.5 px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Inspect Employee
              </button>
              <button
                type="button"
                onClick={() => setSelectedPayment(null)}
                className="py-2.5 px-3 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-medium text-white cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
