export type KycStatus =
  | 'Not Started'
  | 'In Progress'
  | 'Pending Review'
  | 'Action Required'
  | 'Approved'
  | 'Rejected'
  | 'Re-verification Required';

export type WalletCategory =
  | 'Emergency'
  | 'Rent and Housing'
  | 'Education'
  | 'Savings'
  | 'Investment'
  | 'Vacation'
  | 'Family'
  | 'Other';

export const WALLET_CATEGORIES: WalletCategory[] = [
  'Emergency',
  'Rent and Housing',
  'Education',
  'Savings',
  'Investment',
  'Vacation',
  'Family',
  'Other',
];

export const BENEFICIARY_CATEGORIES = [
  'Family Support',
  'Rent & Landlord',
  'Utilities & Bills',
  'School Fees',
  'Tithe & Charity',
  'Business & Vendor',
  'Other',
] as const;

export const NIGERIAN_BANKS = [
  { name: '9PSB (9Payment Service Bank)', code: '120001' },
  { name: 'Access Bank', code: '044' },
  { name: 'Access Bank (Diamond)', code: '063' },
  { name: 'ALAT by Wema', code: '035A' },
  { name: 'Carbon', code: '565' },
  { name: 'Citibank Nigeria', code: '023' },
  { name: 'Ecobank Nigeria', code: '050' },
  { name: 'FairMoney Microfinance Bank', code: '51318' },
  { name: 'Fidelity Bank', code: '070' },
  { name: 'First Bank of Nigeria', code: '011' },
  { name: 'First City Monument Bank (FCMB)', code: '214' },
  { name: 'Globus Bank', code: '103' },
  { name: 'GoMoney', code: '100022' },
  { name: 'Guaranty Trust Bank (GTBank)', code: '058' },
  { name: 'HopePSB', code: '120002' },
  { name: 'Jaiz Bank', code: '301' },
  { name: 'Keystone Bank', code: '082' },
  { name: 'Kuda Microfinance Bank', code: '50211' },
  { name: 'Lotus Bank', code: '303' },
  { name: 'Mint Finex Microfinance Bank', code: '50304' },
  { name: 'Moniepoint MFB', code: '50515' },
  { name: 'MTN MoMo PSB', code: '120003' },
  { name: 'OPay Digital Services (Paycom)', code: '999992' },
  { name: 'Paga', code: '100002' },
  { name: 'PalmPay', code: '999991' },
  { name: 'Parallex Bank', code: '104' },
  { name: 'Polaris Bank', code: '076' },
  { name: 'PremiumTrust Bank', code: '105' },
  { name: 'Providus Bank', code: '101' },
  { name: 'Rubies Microfinance Bank', code: '090175' },
  { name: 'SmartCash PSB (Airtel)', code: '120004' },
  { name: 'Sparkle Microfinance Bank', code: '090325' },
  { name: 'Stanbic IBTC Bank', code: '221' },
  { name: 'Standard Chartered Bank', code: '068' },
  { name: 'Sterling Bank', code: '232' },
  { name: 'SunTrust Bank', code: '100' },
  { name: 'TAJBank', code: '302' },
  { name: 'Titan Trust Bank', code: '102' },
  { name: 'Union Bank of Nigeria', code: '032' },
  { name: 'United Bank for Africa (UBA)', code: '033' },
  { name: 'Unity Bank', code: '215' },
  { name: 'VFD Microfinance Bank', code: '566' },
  { name: 'Wema Bank', code: '035' },
  { name: 'Zenith Bank', code: '057' },
] as const;

export type DestinationType = 'wallet' | 'beneficiary';
export type AllocationMethod = 'fixed' | 'percentage';
export type RuleStatus = 'active' | 'paused';
export type ExecutionType = 'automatic' | 'manual';
export type ExecutionStatus = 'Pending' | 'Successful' | 'Partially Completed' | 'Failed';
export type ExecutionItemStatus = 'Successful' | 'Pending' | 'Failed' | 'Skipped';
export type TransactionStatus = 'Pending' | 'Successful' | 'Failed' | 'Reversed';
export type TransactionCategory =
  | 'salary_received'
  | 'wallet_allocation'
  | 'beneficiary_transfer'
  | 'wallet_to_salary'
  | 'reversal';

export interface NotificationChannelPrefs {
  salaryDeposits: boolean;
  splitExecutions: boolean;
  transferAlerts: boolean;
  monthlyDigests: boolean;
}

export interface NotificationPreferences {
  push: NotificationChannelPrefs;
  sms: NotificationChannelPrefs;
  email: NotificationChannelPrefs;
}

export interface UserProfile {
  uid: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  phoneCountryCode?: string;
  photoDataUrl?: string;
  country: string;
  onboardingCompleted: boolean;
  expectedSalaryDate?: string;
  employerName?: string;
  expectedMonthlySalaryKobo?: number;
  passwordUpdatedAt?: string;
  notificationPreferences?: NotificationPreferences;
  kycStatus: KycStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type KycIdType = 'BVN' | 'NIN' | 'PASSPORT' | 'DRIVERS_LICENSE';
export type KycProvider = 'dojah_live' | 'dojah_sandbox' | 'assessment_demo';

export interface KycVerification {
  uid: string;
  idType: KycIdType;
  maskedIdentifier: string;
  identifierHash: string;
  livenessStatus: 'Not Started' | 'Passed' | 'Failed';
  status: KycStatus;
  provider: KycProvider;
  providerReference?: string;
  rejectionReason?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SalaryAccount {
  uid: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
  maskedAccountNumber: string;
  provisioningStatus: 'Not Provisioned' | 'Provisioned' | 'Assessment Demo';
  provider: 'paystack_dva' | 'assessment_demo_adapter';
  providerReference: string;
  balanceKobo: number;
  totalReceivedKobo: number;
  totalAllocatedKobo: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type WalletAccentColor = 'green' | 'orange' | 'purple' | 'blue';

export interface Wallet {
  id: string;
  uid: string;
  name: string;
  category: string;
  description: string;
  targetKobo: number;
  balanceKobo: number;
  accentColor?: WalletAccentColor;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Beneficiary {
  id: string;
  uid: string;
  name: string;
  category: string;
  bankName: string;
  bankCode: string;
  accountNumber: string;
  maskedAccountNumber: string;
  accountName: string;
  narration: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SplitRule {
  id: string;
  uid: string;
  name: string;
  destinationType: DestinationType;
  destinationId: string;
  destinationName: string;
  allocationMethod: AllocationMethod;
  /** Kobo for 'fixed'; basis points (1..10000 where 1000 = 10.00%) for 'percentage' */
  allocationValue: number;
  priority: number;
  status: RuleStatus;
  createdAtMs?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SalaryPayment {
  id: string;
  uid: string;
  reference: string;
  idempotencyKey: string;
  amountKobo: number;
  allocatedKobo: number;
  remainingKobo: number;
  status: 'Pending' | 'Confirmed' | 'Split Completed' | 'Partially Split' | 'Failed';
  provider: 'paystack_sandbox' | 'assessment_demo';
  initiatedBy: 'user' | 'admin' | 'webhook';
  initiatedByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SplitExecution {
  id: string;
  uid: string;
  salaryPaymentId: string;
  executionType: ExecutionType;
  idempotencyKey: string;
  originalSalaryKobo: number;
  allocatedAmountKobo: number;
  walletAllocatedKobo: number;
  beneficiaryAllocatedKobo: number;
  remainingSalaryKobo: number;
  status: ExecutionStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SplitExecutionItem {
  id: string;
  uid: string;
  executionId: string;
  ruleId: string;
  ruleName: string;
  destinationType: DestinationType;
  destinationId: string;
  destinationName: string;
  priority: number;
  allocationMethod: AllocationMethod;
  allocationValue: number;
  requestedKobo: number;
  actualKobo: number;
  availableBeforeKobo: number;
  availableAfterKobo: number;
  status: ExecutionItemStatus;
  skipReason: string;
  transactionReference: string;
  createdAt?: unknown;
}

export interface TransactionRecord {
  id: string;
  uid: string;
  reference: string;
  idempotencyKey: string;
  category: TransactionCategory;
  direction: 'credit' | 'debit';
  amountKobo: number;
  destinationName: string;
  destinationType: 'salary_account' | 'wallet' | 'beneficiary' | 'external';
  destinationId: string;
  executionId: string;
  paymentId: string;
  status: TransactionStatus;
  providerReference: string;
  narration: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LedgerAccount {
  id: string;
  uid: string;
  accountType:
    | 'external_clearing'
    | 'salary_collection'
    | 'wallet'
    | 'beneficiary_settlement'
    | 'reversal_suspense';
  linkedId: string;
  name: string;
  balanceKobo: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LedgerEntry {
  id: string;
  uid: string;
  journalReference: string;
  transactionReference: string;
  debitAccountId: string;
  creditAccountId: string;
  amountKobo: number;
  entryType: TransactionCategory;
  description: string;
  createdAt?: unknown;
}

export interface NotificationRecord {
  id: string;
  uid: string;
  dedupeKey: string;
  eventType:
    | 'welcome_verification'
    | 'kyc_result'
    | 'salary_received'
    | 'disbursement_receipt'
    | 'failed_transfer'
    | 'monthly_summary';
  title: string;
  message: string;
  read: boolean;
  emailSent: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AdminAuditLog {
  id: string;
  adminUid: string;
  adminEmail: string;
  action: string;
  targetUid: string;
  amountKobo: number;
  providerReference: string;
  outcome: string;
  details: string;
  createdAt?: unknown;
}
