import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { authFetch, db, handleFirestoreError, OperationType } from '../lib/firebase.ts';
import { maskAccountNumber } from '../domain/currency.ts';
import { buildBalancedLedgerEntry, buildReversalLedgerEntry } from '../domain/ledger.ts';
import { calculateSplitAllocation } from '../domain/splitEngine.ts';
import type {
  AdminAuditLog,
  Beneficiary,
  KycIdType,
  KycProvider,
  KycStatus,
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
  WalletAccentColor,
} from '../domain/types.ts';

export const BOOTSTRAP_ADMIN_EMAIL = 'godsfavourinnocent@gmail.com';

function createClientId(prefix: string): string {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return `${prefix}_${rand}`;
}

async function parseApiJson<T>(response: Response, fallbackError: string): Promise<T> {
  const rawText = await response.text().catch(() => '');
  const trimmed = rawText.trim();

  let parsed: (T & { error?: string }) | null = null;
  if (trimmed && (trimmed.startsWith('{') || trimmed.startsWith('['))) {
    try {
      parsed = JSON.parse(trimmed) as T & { error?: string };
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
      throw new Error(parsed.error);
    }
    if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html') || trimmed.startsWith('<')) {
      throw new Error(
        `API server returned HTML instead of JSON (HTTP ${response.status}). Ensure backend API routes are active and /api/* is not rewritten to index.html.`,
      );
    }
    if (trimmed) {
      throw new Error(`${fallbackError} (HTTP ${response.status}: ${trimmed.slice(0, 140)})`);
    }
    throw new Error(`${fallbackError} (HTTP ${response.status})`);
  }

  if (!parsed) {
    if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html') || trimmed.startsWith('<')) {
      throw new Error(
        'API endpoint returned HTML instead of JSON. Ensure backend /api/* routes are deployed and active.',
      );
    }
    throw new Error(fallbackError);
  }

  return parsed;
}

export async function checkIsAdmin(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  if (user.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL) return true;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function ensureUserProfile(
  user: User,
  defaults?: { firstName?: string; lastName?: string; phone?: string; country?: string },
): Promise<UserProfile> {
  const profileRef = doc(db, 'profiles', user.uid);
  try {
    const snap = await getDoc(profileRef);
    if (snap.exists()) {
      const existing = snap.data() as UserProfile;
      if (user.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified) {
        const adminRef = doc(db, 'admins', user.uid);
        const adminSnap = await getDoc(adminRef);
        if (!adminSnap.exists()) {
          await setDoc(adminRef, {
            uid: user.uid,
            email: user.email,
            role: 'super_admin',
            createdAt: serverTimestamp(),
          });
        }
      }
      return existing;
    }

    const displayParts = (user.displayName ?? '').trim().split(/\s+/).filter(Boolean);
    const firstName = (defaults?.firstName ?? displayParts[0] ?? 'PaySplit').slice(0, 80);
    const lastName = (defaults?.lastName ?? displayParts.slice(1).join(' ') ?? 'Customer').slice(0, 80);

    const newProfile: Record<string, unknown> = {
      uid: user.uid,
      firstName,
      lastName: lastName || 'Customer',
      email: user.email ?? 'user@paysplit.ng',
      country: defaults?.country ?? 'Nigeria',
      onboardingCompleted: false,
      kycStatus: 'Not Started' as KycStatus,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (defaults?.phone) {
      newProfile.phone = defaults.phone.slice(0, 30);
    }

    await setDoc(profileRef, newProfile);

    // Emit welcome deduplicated notification
    await createDeduplicatedNotification(user.uid, {
      dedupeKey: `welcome_${user.uid}`,
      eventType: 'welcome_verification',
      title: 'Welcome to PaySplit Nigeria',
      message: 'Your PaySplit account is active. Complete identity verification to activate salary collection and automated payouts.',
      emailSent: true,
    });

    if (user.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified) {
      await setDoc(doc(db, 'admins', user.uid), {
        uid: user.uid,
        email: user.email,
        role: 'super_admin',
        createdAt: serverTimestamp(),
      });
    }

    const createdSnap = await getDoc(profileRef);
    return createdSnap.data() as UserProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `profiles/${user.uid}`);
  }
}

export async function updateUserProfile(
  uid: string,
  updates: Partial<
    Pick<
      UserProfile,
      | 'firstName'
      | 'lastName'
      | 'phone'
      | 'phoneCountryCode'
      | 'photoDataUrl'
      | 'country'
      | 'expectedSalaryDate'
      | 'employerName'
      | 'expectedMonthlySalaryKobo'
      | 'passwordUpdatedAt'
      | 'notificationPreferences'
      | 'onboardingCompleted'
    >
  >,
): Promise<void> {
  const path = `profiles/${uid}`;
  try {
    await updateDoc(doc(db, 'profiles', uid), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function initiateNigerianKyc(input: {
  idType: 'BVN' | 'NIN';
  identifier: string;
  phone?: string;
}): Promise<{
  sessionId: string;
  maskedPhone: string;
  maskedIdentifier: string;
  identifierHash: string;
  provider: KycProvider;
}> {
  const digits = input.identifier.replace(/\D/g, '');
  if (digits.length !== 11) {
    throw new Error(`${input.idType} must be exactly 11 digits.`);
  }

  const response = await authFetch('/api/providers/dojah/nigeria/initiate', {
    method: 'POST',
    body: JSON.stringify({
      idType: input.idType,
      identifier: digits,
      phone: input.phone,
    }),
  });

  return parseApiJson<{
    sessionId: string;
    maskedPhone: string;
    maskedIdentifier: string;
    identifierHash: string;
    provider: KycProvider;
  }>(response, `Unable to verify ${input.idType} with Dojah.`);
}

export async function verifyDojahOtp(input: {
  sessionId: string;
  code: string;
}): Promise<{ verified: boolean; sessionId?: string }> {
  const cleanCode = input.code.replace(/\D/g, '');
  if (cleanCode.length !== 4) {
    throw new Error('Enter the 4-digit verification code sent to your phone.');
  }

  const response = await authFetch('/api/providers/dojah/otp/verify', {
    method: 'POST',
    body: JSON.stringify({
      sessionId: input.sessionId,
      code: cleanCode,
    }),
  });

  return parseApiJson<{ verified: boolean; sessionId?: string }>(response, 'OTP validation failed.');
}

export async function resendDojahOtp(
  sessionId: string,
): Promise<{ sent: boolean; maskedPhone: string; sessionId?: string }> {
  const response = await authFetch('/api/providers/dojah/otp/resend', {
    method: 'POST',
    body: JSON.stringify({ sessionId }),
  });

  return parseApiJson<{ sent: boolean; maskedPhone: string; sessionId?: string }>(
    response,
    'Unable to resend verification code.',
  );
}

export async function analyzeInternationalDocument(input: {
  idType: 'PASSPORT' | 'DRIVERS_LICENSE';
  imageBase64: string;
}): Promise<{
  sessionId: string;
  maskedIdentifier: string;
  identifierHash: string;
  provider: KycProvider;
}> {
  const response = await authFetch('/api/providers/dojah/document/analyze', {
    method: 'POST',
    body: JSON.stringify({
      idType: input.idType,
      imageBase64: input.imageBase64,
    }),
  });

  return parseApiJson<{
    sessionId: string;
    maskedIdentifier: string;
    identifierHash: string;
    provider: KycProvider;
  }>(response, 'Document analysis failed.');
}

export async function completeDojahBiometricLiveness(
  uid: string,
  input: { sessionId: string; selfieBase64: string },
): Promise<KycVerification> {
  const response = await authFetch('/api/providers/dojah/liveness', {
    method: 'POST',
    body: JSON.stringify({
      sessionId: input.sessionId,
      selfieBase64: input.selfieBase64,
    }),
  });

  const providerResult = await parseApiJson<{
    verified: boolean;
    status: KycStatus;
    livenessStatus: 'Passed' | 'Failed';
    idType: KycIdType;
    maskedIdentifier: string;
    identifierHash: string;
    provider: KycProvider;
    providerReference: string;
  }>(response, 'Biometric liveness verification failed.');

  const kycPath = `kycVerifications/${uid}`;
  try {
    const kycRef = doc(db, 'kycVerifications', uid);
    const existingSnap = await getDoc(kycRef);

    if (existingSnap.exists()) {
      await updateDoc(kycRef, {
        idType: providerResult.idType,
        maskedIdentifier: providerResult.maskedIdentifier,
        identifierHash: providerResult.identifierHash,
        livenessStatus: providerResult.livenessStatus,
        status: providerResult.status,
        provider: providerResult.provider,
        providerReference: providerResult.providerReference,
        rejectionReason: '',
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(kycRef, {
        uid,
        idType: providerResult.idType,
        maskedIdentifier: providerResult.maskedIdentifier,
        identifierHash: providerResult.identifierHash,
        livenessStatus: providerResult.livenessStatus,
        status: providerResult.status,
        provider: providerResult.provider,
        providerReference: providerResult.providerReference,
        rejectionReason: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await updateDoc(doc(db, 'profiles', uid), {
      kycStatus: providerResult.status,
      onboardingCompleted: true,
      updatedAt: serverTimestamp(),
    });

    const readableIdType =
      providerResult.idType === 'DRIVERS_LICENSE'
        ? "Driver's License"
        : providerResult.idType === 'PASSPORT'
          ? 'International Passport'
          : providerResult.idType;

    await createDeduplicatedNotification(uid, {
      dedupeKey: `kyc_${providerResult.providerReference}`,
      eventType: 'kyc_result',
      title: `Identity Verification: ${providerResult.status}`,
      message: `Your ${readableIdType} (${providerResult.maskedIdentifier}) and biometric liveness check passed. You can now provision your dedicated salary account.`,
      emailSent: true,
    });

    const latest = await getDoc(kycRef);
    return latest.data() as KycVerification;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, kycPath);
  }
}

export async function provisionSalaryAccount(uid: string, profile: UserProfile): Promise<SalaryAccount> {
  if (profile.kycStatus !== 'Approved') {
    throw new Error('Complete KYC verification (Approved) before provisioning your salary collection account.');
  }

  const response = await authFetch('/api/providers/paystack/provision-account', {
    method: 'POST',
    body: JSON.stringify({
      email: profile.email,
      firstName: profile.firstName,
      lastName: profile.lastName,
      phone: profile.phone ?? '08000000000',
    }),
  });

  const result = await parseApiJson<{
    bankName: string;
    accountName: string;
    accountNumber: string;
    provisioningStatus: 'Provisioned' | 'Assessment Demo';
    provider: 'paystack_dva' | 'assessment_demo_adapter';
    providerReference: string;
  }>(response, 'Could not provision salary collection account.');

  try {
    const batch = writeBatch(db);
    const salaryRef = doc(db, 'salaryAccounts', uid);
    const existing = await getDoc(salaryRef);
    if (!existing.exists()) {
      batch.set(salaryRef, {
        uid,
        bankName: result.bankName,
        accountName: result.accountName,
        accountNumber: result.accountNumber,
        maskedAccountNumber: maskAccountNumber(result.accountNumber),
        provisioningStatus: result.provisioningStatus,
        provider: result.provider,
        providerReference: result.providerReference,
        balanceKobo: 0,
        totalReceivedKobo: 0,
        totalAllocatedKobo: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(salaryRef, {
        bankName: result.bankName,
        accountName: result.accountName,
        accountNumber: result.accountNumber,
        maskedAccountNumber: maskAccountNumber(result.accountNumber),
        provisioningStatus: result.provisioningStatus,
        provider: result.provider,
        providerReference: result.providerReference,
        updatedAt: serverTimestamp(),
      });
    }

    // Ensure foundational chart-of-accounts entries exist
    const clearingId = `ext_clearing_${uid}`;
    const salaryLedgerId = `salary_${uid}`;
    const settlementId = `ben_settlement_${uid}`;

    const clearingSnap = await getDoc(doc(db, 'ledgerAccounts', clearingId));
    if (!clearingSnap.exists()) {
      batch.set(doc(db, 'ledgerAccounts', clearingId), {
        id: clearingId,
        uid,
        accountType: 'external_clearing',
        linkedId: uid,
        name: 'External Salary Clearing',
        balanceKobo: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const salLedgerSnap = await getDoc(doc(db, 'ledgerAccounts', salaryLedgerId));
    if (!salLedgerSnap.exists()) {
      batch.set(doc(db, 'ledgerAccounts', salaryLedgerId), {
        id: salaryLedgerId,
        uid,
        accountType: 'salary_collection',
        linkedId: uid,
        name: 'Salary Collection Account',
        balanceKobo: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const benLedgerSnap = await getDoc(doc(db, 'ledgerAccounts', settlementId));
    if (!benLedgerSnap.exists()) {
      batch.set(doc(db, 'ledgerAccounts', settlementId), {
        id: settlementId,
        uid,
        accountType: 'beneficiary_settlement',
        linkedId: uid,
        name: 'Beneficiary Settlement Clearing',
        balanceKobo: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    const updated = await getDoc(salaryRef);
    return updated.data() as SalaryAccount;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `salaryAccounts/${uid}`);
  }
}

export interface SyncedPaystackDeposit {
  reference: string;
  amountKobo: number;
  paidAt: string;
  receiverAccountNumber?: string;
  receiverBank?: string;
  provider: 'paystack_sandbox';
}

export async function syncPaystackDvaDeposits(input?: {
  accountNumber?: string;
  providerReference?: string;
  triggerRequery?: boolean;
}): Promise<SyncedPaystackDeposit[]> {
  const response = await authFetch('/api/providers/paystack/sync-dva-deposits', {
    method: 'POST',
    body: JSON.stringify({
      accountNumber: input?.accountNumber,
      providerReference: input?.providerReference,
      triggerRequery: Boolean(input?.triggerRequery),
    }),
  });

  const data = await parseApiJson<{ deposits?: SyncedPaystackDeposit[] }>(
    response,
    'Unable to check Paystack for incoming deposits.',
  );
  return Array.isArray(data.deposits) ? data.deposits : [];
}

export async function resolveNigerianBankAccount(accountNumber: string, bankCode: string): Promise<{
  accountName: string;
  provider: string;
}> {
  const res = await authFetch('/api/providers/paystack/resolve-account', {
    method: 'POST',
    body: JSON.stringify({ accountNumber, bankCode }),
  });
  return parseApiJson<{ accountName: string; provider: string }>(res, 'Account name lookup failed.');
}

export async function createWallet(
  uid: string,
  input: {
    name: string;
    category: string;
    description?: string;
    targetKobo: number;
    accentColor?: WalletAccentColor;
  },
): Promise<Wallet> {
  const id = createClientId('wal');
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'wallets', id), {
      id,
      uid,
      name: input.name.trim(),
      category: input.category,
      description: (input.description ?? '').trim(),
      targetKobo: input.targetKobo,
      balanceKobo: 0,
      accentColor: input.accentColor ?? 'blue',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const ledgerId = `wallet_${id}`;
    batch.set(doc(db, 'ledgerAccounts', ledgerId), {
      id: ledgerId,
      uid,
      accountType: 'wallet',
      linkedId: id,
      name: `Wallet: ${input.name.trim()}`.slice(0, 120),
      balanceKobo: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    const snap = await getDoc(doc(db, 'wallets', id));
    return snap.data() as Wallet;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `wallets/${id}`);
  }
}

export async function updateWallet(
  walletId: string,
  updates: {
    name: string;
    category: string;
    description?: string;
    targetKobo: number;
    accentColor?: WalletAccentColor;
  },
): Promise<void> {
  try {
    await updateDoc(doc(db, 'wallets', walletId), {
      name: updates.name.trim(),
      category: updates.category,
      description: (updates.description ?? '').trim(),
      targetKobo: updates.targetKobo,
      ...(updates.accentColor ? { accentColor: updates.accentColor } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `wallets/${walletId}`);
  }
}

export async function deleteWallet(walletId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'wallets', walletId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `wallets/${walletId}`);
  }
}

export async function createBeneficiary(
  uid: string,
  input: {
    name: string;
    category: string;
    bankName: string;
    bankCode: string;
    accountNumber: string;
    accountName: string;
    narration: string;
  },
): Promise<Beneficiary> {
  const id = createClientId('ben');
  const digits = input.accountNumber.replace(/\D/g, '');
  if (digits.length < 10) {
    throw new Error('Nigerian bank account number must be 10 digits.');
  }
  try {
    await setDoc(doc(db, 'beneficiaries', id), {
      id,
      uid,
      name: input.name.trim(),
      category: input.category,
      bankName: input.bankName,
      bankCode: input.bankCode,
      accountNumber: digits,
      maskedAccountNumber: maskAccountNumber(digits),
      accountName: input.accountName.trim(),
      narration: input.narration.trim(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const snap = await getDoc(doc(db, 'beneficiaries', id));
    return snap.data() as Beneficiary;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `beneficiaries/${id}`);
  }
}

export async function deleteBeneficiary(beneficiaryId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'beneficiaries', beneficiaryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `beneficiaries/${beneficiaryId}`);
  }
}

export async function updateBeneficiary(
  beneficiaryId: string,
  input: {
    name: string;
    category: string;
    bankName: string;
    bankCode: string;
    accountNumber: string;
    accountName: string;
    narration: string;
  },
): Promise<void> {
  const digits = input.accountNumber.replace(/\D/g, '');
  if (digits.length !== 10) {
    throw new Error('Nigerian bank account number must be 10 digits.');
  }
  try {
    await updateDoc(doc(db, 'beneficiaries', beneficiaryId), {
      name: input.name.trim(),
      category: input.category,
      bankName: input.bankName,
      bankCode: input.bankCode,
      accountNumber: digits,
      maskedAccountNumber: maskAccountNumber(digits),
      accountName: input.accountName.trim(),
      narration: input.narration.trim(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `beneficiaries/${beneficiaryId}`);
  }
}

/**
 * Deterministic ruleId = `${uid}_${destinationType}_${destinationId}` ensures
 * at most ONE split rule per destination. Reconfiguring updates the existing rule.
 */
export async function upsertSplitRule(
  uid: string,
  input: {
    name: string;
    destinationType: 'wallet' | 'beneficiary';
    destinationId: string;
    destinationName: string;
    allocationMethod: 'fixed' | 'percentage';
    allocationValue: number;
    priority: number;
    status: 'active' | 'paused';
  },
): Promise<SplitRule> {
  const ruleId = `${uid}_${input.destinationType}_${input.destinationId}`;
  const ref = doc(db, 'splitRules', ruleId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        name: input.name.trim(),
        destinationName: input.destinationName,
        allocationMethod: input.allocationMethod,
        allocationValue: input.allocationValue,
        priority: input.priority,
        status: input.status,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: ruleId,
        uid,
        name: input.name.trim(),
        destinationType: input.destinationType,
        destinationId: input.destinationId,
        destinationName: input.destinationName,
        allocationMethod: input.allocationMethod,
        allocationValue: input.allocationValue,
        priority: input.priority,
        status: input.status,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const snap = await getDoc(ref);
    return snap.data() as SplitRule;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `splitRules/${ruleId}`);
  }
}

export async function deleteSplitRule(ruleId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'splitRules', ruleId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `splitRules/${ruleId}`);
  }
}

export async function loadCustomerWorkspace(uid: string) {
  try {
    const [
      profileSnap,
      kycSnap,
      salaryAccountSnap,
      walletsSnap,
      beneficiariesSnap,
      rulesSnap,
      paymentsSnap,
      executionsSnap,
      executionItemsSnap,
      transactionsSnap,
      ledgerAccountsSnap,
      ledgerEntriesSnap,
      notificationsSnap,
    ] = await Promise.all([
      getDoc(doc(db, 'profiles', uid)),
      getDoc(doc(db, 'kycVerifications', uid)),
      getDoc(doc(db, 'salaryAccounts', uid)),
      getDocs(query(collection(db, 'wallets'), where('uid', '==', uid), limit(50))),
      getDocs(query(collection(db, 'beneficiaries'), where('uid', '==', uid), limit(50))),
      getDocs(query(collection(db, 'splitRules'), where('uid', '==', uid), limit(100))),
      getDocs(query(collection(db, 'salaryPayments'), where('uid', '==', uid), orderBy('createdAt', 'desc'), limit(50))),
      getDocs(query(collection(db, 'splitExecutions'), where('uid', '==', uid), orderBy('createdAt', 'desc'), limit(50))),
      getDocs(query(collection(db, 'splitExecutionItems'), where('uid', '==', uid), orderBy('createdAt', 'desc'), limit(200))),
      getDocs(query(collection(db, 'transactions'), where('uid', '==', uid), orderBy('createdAt', 'desc'), limit(100))),
      getDocs(query(collection(db, 'ledgerAccounts'), where('uid', '==', uid), limit(50))),
      getDocs(query(collection(db, 'ledgerEntries'), where('uid', '==', uid), orderBy('createdAt', 'desc'), limit(200))),
      getDocs(query(collection(db, 'notifications'), where('uid', '==', uid), orderBy('createdAt', 'desc'), limit(50))),
    ]);

    return {
      profile: profileSnap.exists() ? (profileSnap.data() as UserProfile) : null,
      kyc: kycSnap.exists() ? (kycSnap.data() as KycVerification) : null,
      salaryAccount: salaryAccountSnap.exists() ? (salaryAccountSnap.data() as SalaryAccount) : null,
      wallets: walletsSnap.docs.map((d) => d.data() as Wallet),
      beneficiaries: beneficiariesSnap.docs.map((d) => d.data() as Beneficiary),
      splitRules: rulesSnap.docs.map((d) => d.data() as SplitRule),
      salaryPayments: paymentsSnap.docs.map((d) => d.data() as SalaryPayment),
      splitExecutions: executionsSnap.docs.map((d) => d.data() as SplitExecution),
      splitExecutionItems: executionItemsSnap.docs.map((d) => d.data() as SplitExecutionItem),
      transactions: transactionsSnap.docs.map((d) => d.data() as TransactionRecord),
      ledgerAccounts: ledgerAccountsSnap.docs.map((d) => d.data() as LedgerAccount),
      ledgerEntries: ledgerEntriesSnap.docs.map((d) => d.data() as LedgerEntry),
      notifications: notificationsSnap.docs.map((d) => d.data() as NotificationRecord),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `workspace/${uid}`);
  }
}

export async function createDeduplicatedNotification(
  uid: string,
  input: {
    dedupeKey: string;
    eventType: NotificationRecord['eventType'];
    title: string;
    message: string;
    emailSent: boolean;
  },
): Promise<void> {
  const safeId = `notif_${uid}_${input.dedupeKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 72)}`;
  const ref = doc(db, 'notifications', safeId);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) return; // Deduplicated!
    await setDoc(ref, {
      id: safeId,
      uid,
      dedupeKey: input.dedupeKey,
      eventType: input.eventType,
      title: input.title.slice(0, 120),
      message: input.message.slice(0, 400),
      read: false,
      emailSent: input.emailSent,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `notifications/${safeId}`);
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      read: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

/**
 * Confirms an incoming salary payment (from Paystack sandbox verification or admin pay-in)
 * and atomically executes automatic priority-ordered splits + balanced double-entry ledger postings.
 */
export async function processConfirmedSalaryPaymentAndSplit(params: {
  targetUid: string;
  initiatedBy: 'user' | 'admin' | 'webhook';
  initiatedByUid: string;
  amountKobo: number;
  provider: 'paystack_sandbox' | 'assessment_demo';
  providerReference: string;
  idempotencyKey: string;
  transferOutcomeOverrides?: Record<string, 'Successful' | 'Pending' | 'Failed'>;
}): Promise<{ paymentId: string; executionId: string; calculation: ReturnType<typeof calculateSplitAllocation> }> {
  const safeIdemp = params.idempotencyKey.replace(/[^a-zA-Z0-9_-]/g, '');
  const paymentId = `pay_${params.targetUid}_${safeIdemp.slice(0, 40)}`;
  const executionId = `exec_auto_${params.targetUid}_${safeIdemp.slice(0, 36)}`;

  try {
    // Load active split rules & wallets before transaction
    const [rulesSnap, walletsSnap] = await Promise.all([
      getDocs(query(collection(db, 'splitRules'), where('uid', '==', params.targetUid), limit(100))),
      getDocs(query(collection(db, 'wallets'), where('uid', '==', params.targetUid), limit(50))),
    ]);

    const rules = rulesSnap.docs.map((d) => d.data() as SplitRule);
    const walletMap = new Map(walletsSnap.docs.map((d) => [d.id, d.data() as Wallet]));

    const calculation = calculateSplitAllocation({
      originalSalaryKobo: params.amountKobo,
      availableFundsKobo: params.amountKobo,
      rules,
      transferOutcomeOverrides: params.transferOutcomeOverrides,
    });

    await runTransaction(db, async (tx) => {
      const paymentRef = doc(db, 'salaryPayments', paymentId);
      const existingPayment = await tx.get(paymentRef);
      if (existingPayment.exists()) {
        throw new Error('Duplicate salary payment detected (idempotency protection).');
      }

      const salaryAcctRef = doc(db, 'salaryAccounts', params.targetUid);
      const salaryAcctSnap = await tx.get(salaryAcctRef);
      if (!salaryAcctSnap.exists()) {
        throw new Error('User salary collection account has not been provisioned.');
      }
      const salaryAcct = salaryAcctSnap.data() as SalaryAccount;

      const clearingRef = doc(db, 'ledgerAccounts', `ext_clearing_${params.targetUid}`);
      const salaryLedgerRef = doc(db, 'ledgerAccounts', `salary_${params.targetUid}`);
      const settlementRef = doc(db, 'ledgerAccounts', `ben_settlement_${params.targetUid}`);

      const [clearingSnap, salaryLedgerSnap, settlementSnap] = await Promise.all([
        tx.get(clearingRef),
        tx.get(salaryLedgerRef),
        tx.get(settlementRef),
      ]);

      // Read involved wallets inside transaction
      const involvedWalletIds = Array.from(
        new Set(
          calculation.items
            .filter((i) => i.destinationType === 'wallet' && i.status === 'Successful' && i.actualKobo > 0)
            .map((i) => i.destinationId),
        ),
      );
      const walletSnaps = await Promise.all(
        involvedWalletIds.map((wid) => tx.get(doc(db, 'wallets', wid))),
      );
      const walletLedgerSnaps = await Promise.all(
        involvedWalletIds.map((wid) => tx.get(doc(db, 'ledgerAccounts', `wallet_${wid}`))),
      );

      // Record SalaryPayment
      const paymentStatus =
        calculation.allocatedAmountKobo === params.amountKobo
          ? 'Split Completed'
          : calculation.allocatedAmountKobo > 0
            ? 'Partially Split'
            : 'Confirmed';

      const safeProviderRef = params.providerReference.slice(0, 128);
      const safeIdempotency = params.idempotencyKey.slice(0, 128);
      const safeSalaryAcctName = (salaryAcct.accountName || 'Salary Account').slice(0, 120);

      tx.set(paymentRef, {
        id: paymentId,
        uid: params.targetUid,
        reference: safeProviderRef,
        idempotencyKey: safeIdempotency,
        amountKobo: params.amountKobo,
        allocatedKobo: calculation.allocatedAmountKobo + calculation.pendingReservedKobo,
        remainingKobo: calculation.remainingSalaryKobo,
        status: paymentStatus,
        provider: params.provider,
        initiatedBy: params.initiatedBy,
        initiatedByUid: params.initiatedByUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Salary receipt transaction + double-entry ledger
      const salTxId = `tx_sal_${paymentId}`;
      const salTxRef = doc(db, 'transactions', salTxId);
      tx.set(salTxRef, {
        id: salTxId,
        uid: params.targetUid,
        reference: safeProviderRef,
        idempotencyKey: `${safeIdempotency.slice(0, 120)}_sal`,
        category: 'salary_received',
        direction: 'credit',
        amountKobo: params.amountKobo,
        destinationName: safeSalaryAcctName,
        destinationType: 'salary_account',
        destinationId: params.targetUid,
        executionId,
        paymentId,
        status: 'Successful',
        providerReference: safeProviderRef,
        narration: 'Confirmed incoming salary deposit',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const salLedgerEntry = buildBalancedLedgerEntry({
        id: `le_sal_${paymentId}`,
        uid: params.targetUid,
        journalReference: `JRN_${safeProviderRef}`.slice(0, 128),
        transactionReference: safeProviderRef,
        debitAccountId: `salary_${params.targetUid}`,
        creditAccountId: `ext_clearing_${params.targetUid}`,
        amountKobo: params.amountKobo,
        entryType: 'salary_received',
        description: 'Confirmed salary credit into collection account',
      });
      tx.set(doc(db, 'ledgerEntries', salLedgerEntry.id), {
        ...salLedgerEntry,
        createdAt: serverTimestamp(),
      });

      // Record SplitExecution header
      tx.set(doc(db, 'splitExecutions', executionId), {
        id: executionId,
        uid: params.targetUid,
        salaryPaymentId: paymentId,
        executionType: 'automatic',
        idempotencyKey: params.idempotencyKey,
        originalSalaryKobo: params.amountKobo,
        allocatedAmountKobo: calculation.allocatedAmountKobo,
        walletAllocatedKobo: calculation.walletAllocatedKobo,
        beneficiaryAllocatedKobo: calculation.beneficiaryAllocatedKobo,
        remainingSalaryKobo: calculation.remainingSalaryKobo,
        status: calculation.status,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Track wallet balance deltas
      const walletAdditions: Record<string, number> = {};
      let benDelta = 0;

      calculation.items.forEach((item, index) => {
        const itemId = `item_${executionId}_${index + 1}`;
        const txRefCode = `PS-${executionId.slice(-8).toUpperCase()}-${index + 1}`;

        tx.set(doc(db, 'splitExecutionItems', itemId), {
          id: itemId,
          uid: params.targetUid,
          executionId,
          ruleId: item.ruleId,
          ruleName: item.ruleName,
          destinationType: item.destinationType,
          destinationId: item.destinationId,
          destinationName: item.destinationName,
          priority: item.priority,
          allocationMethod: item.allocationMethod,
          allocationValue: item.allocationValue,
          requestedKobo: item.requestedKobo,
          actualKobo: item.actualKobo,
          availableBeforeKobo: item.availableBeforeKobo,
          availableAfterKobo: item.availableAfterKobo,
          status: item.status,
          skipReason: item.skipReason,
          transactionReference: item.actualKobo > 0 || item.status === 'Failed' ? txRefCode : '',
          createdAt: serverTimestamp(),
        });

        if (item.status === 'Successful' && item.actualKobo > 0) {
          const txId = `tx_${executionId}_${index + 1}`;
          tx.set(doc(db, 'transactions', txId), {
            id: txId,
            uid: params.targetUid,
            reference: txRefCode,
            idempotencyKey: `${params.idempotencyKey}_item_${index + 1}`,
            category: item.destinationType === 'wallet' ? 'wallet_allocation' : 'beneficiary_transfer',
            direction: 'debit',
            amountKobo: item.actualKobo,
            destinationName: item.destinationName,
            destinationType: item.destinationType,
            destinationId: item.destinationId,
            executionId,
            paymentId,
            status: 'Successful',
            providerReference: item.destinationType === 'beneficiary' ? `PSK_TRF_${txRefCode}` : 'INTERNAL_LEDGER',
            narration: `Split rule: ${item.ruleName}`,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          const debitAcc =
            item.destinationType === 'wallet'
              ? `wallet_${item.destinationId}`
              : `ben_settlement_${params.targetUid}`;
          const entry = buildBalancedLedgerEntry({
            id: `le_${executionId}_${index + 1}`,
            uid: params.targetUid,
            journalReference: `JRN_${txRefCode}`,
            transactionReference: txRefCode,
            debitAccountId: debitAcc,
            creditAccountId: `salary_${params.targetUid}`,
            amountKobo: item.actualKobo,
            entryType: item.destinationType === 'wallet' ? 'wallet_allocation' : 'beneficiary_transfer',
            description: `${item.ruleName} -> ${item.destinationName}`.slice(0, 200),
          });
          tx.set(doc(db, 'ledgerEntries', entry.id), {
            ...entry,
            createdAt: serverTimestamp(),
          });

          if (item.destinationType === 'wallet') {
            walletAdditions[item.destinationId] = (walletAdditions[item.destinationId] ?? 0) + item.actualKobo;
          } else {
            benDelta += item.actualKobo;
          }
        } else if ((item.status === 'Pending' || item.status === 'Failed') && item.requestedKobo > 0) {
          const txId = `tx_${executionId}_${index + 1}`;
          tx.set(doc(db, 'transactions', txId), {
            id: txId,
            uid: params.targetUid,
            reference: txRefCode,
            idempotencyKey: `${params.idempotencyKey}_item_${index + 1}`,
            category: 'beneficiary_transfer',
            direction: 'debit',
            amountKobo: item.requestedKobo,
            destinationName: item.destinationName,
            destinationType: item.destinationType,
            destinationId: item.destinationId,
            executionId,
            paymentId,
            status: item.status,
            providerReference: `PSK_TRF_${txRefCode}`,
            narration: item.skipReason || `Split rule: ${item.ruleName}`,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      });

      // Update SalaryAccount balances
      const newSalaryBalance =
        salaryAcct.balanceKobo + params.amountKobo - calculation.allocatedAmountKobo - calculation.pendingReservedKobo;
      tx.update(salaryAcctRef, {
        balanceKobo: newSalaryBalance,
        totalReceivedKobo: salaryAcct.totalReceivedKobo + params.amountKobo,
        totalAllocatedKobo: salaryAcct.totalAllocatedKobo + calculation.allocatedAmountKobo,
        updatedAt: serverTimestamp(),
      });

      // Update ledger accounts
      if (clearingSnap.exists()) {
        const cur = (clearingSnap.data() as LedgerAccount).balanceKobo;
        tx.update(clearingRef, { balanceKobo: cur - params.amountKobo, updatedAt: serverTimestamp() });
      }
      if (salaryLedgerSnap.exists()) {
        const cur = (salaryLedgerSnap.data() as LedgerAccount).balanceKobo;
        tx.update(salaryLedgerRef, {
          balanceKobo: cur + params.amountKobo - calculation.allocatedAmountKobo,
          updatedAt: serverTimestamp(),
        });
      }
      if (settlementSnap.exists() && benDelta > 0) {
        const cur = (settlementSnap.data() as LedgerAccount).balanceKobo;
        tx.update(settlementRef, { balanceKobo: cur + benDelta, updatedAt: serverTimestamp() });
      }

      walletSnaps.forEach((snap, idx) => {
        if (!snap.exists()) return;
        const w = snap.data() as Wallet;
        const add = walletAdditions[w.id] ?? 0;
        if (add > 0) {
          tx.update(snap.ref, { balanceKobo: w.balanceKobo + add, updatedAt: serverTimestamp() });
          const wlSnap = walletLedgerSnaps[idx];
          if (wlSnap?.exists()) {
            const cur = (wlSnap.data() as LedgerAccount).balanceKobo;
            tx.update(wlSnap.ref, { balanceKobo: cur + add, updatedAt: serverTimestamp() });
          } else {
            const cachedWallet = walletMap.get(w.id);
            tx.set(doc(db, 'ledgerAccounts', `wallet_${w.id}`), {
              id: `wallet_${w.id}`,
              uid: params.targetUid,
              accountType: 'wallet',
              linkedId: w.id,
              name: `Wallet: ${cachedWallet?.name ?? w.name}`,
              balanceKobo: add,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }
      });
    });

    // Emit notifications (deduplicated)
    await createDeduplicatedNotification(params.targetUid, {
      dedupeKey: `sal_${paymentId}`,
      eventType: 'salary_received',
      title: 'Confirmed Salary Received',
      message: `Your salary deposit (${params.providerReference}) has been confirmed and evaluated against your active split rules.`,
      emailSent: true,
    });

    if (calculation.items.some((i) => i.status === 'Failed')) {
      await createDeduplicatedNotification(params.targetUid, {
        dedupeKey: `fail_${executionId}`,
        eventType: 'failed_transfer',
        title: 'Disbursement Attention Required',
        message: 'One or more external beneficiary transfers failed at the payment provider. Funds remain safe in your salary account.',
        emailSent: true,
      });
    } else if (calculation.allocatedAmountKobo > 0) {
      await createDeduplicatedNotification(params.targetUid, {
        dedupeKey: `rcpt_${executionId}`,
        eventType: 'disbursement_receipt',
        title: 'Salary Split Completed',
        message: `Your automated split execution (${calculation.status}) completed with receipts available in History.`,
        emailSent: true,
      });
    }

    return { paymentId, executionId, calculation };
  } catch (error) {
    if (error instanceof Error && error.message.includes('Duplicate salary payment')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `salaryPayments/${paymentId}`);
  }
}

/**
 * Manual Run Now over unallocated funds currently sitting in the salary collection account.
 */
export async function executeManualRunNow(params: {
  uid: string;
  idempotencyKey: string;
  transferOutcomeOverrides?: Record<string, 'Successful' | 'Pending' | 'Failed'>;
}): Promise<{ executionId: string; calculation: ReturnType<typeof calculateSplitAllocation> }> {
  const safeIdemp = params.idempotencyKey.replace(/[^a-zA-Z0-9_-]/g, '');
  const executionId = `exec_man_${params.uid}_${safeIdemp.slice(0, 36)}`;

  try {
    const [rulesSnap, paymentsSnap, salaryAcctSnap] = await Promise.all([
      getDocs(query(collection(db, 'splitRules'), where('uid', '==', params.uid), limit(100))),
      getDocs(query(collection(db, 'salaryPayments'), where('uid', '==', params.uid), orderBy('createdAt', 'desc'), limit(1))),
      getDoc(doc(db, 'salaryAccounts', params.uid)),
    ]);

    if (!salaryAcctSnap.exists()) {
      throw new Error('Salary collection account is not provisioned.');
    }
    const salaryAcct = salaryAcctSnap.data() as SalaryAccount;
    if (salaryAcct.balanceKobo <= 0) {
      throw new Error('No unallocated salary funds available to split.');
    }

    const latestPayment = paymentsSnap.docs[0]?.data() as SalaryPayment | undefined;
    if (!latestPayment) {
      throw new Error('No confirmed salary payment record found for allocation.');
    }

    const rules = rulesSnap.docs.map((d) => d.data() as SplitRule);
    const calculation = calculateSplitAllocation({
      originalSalaryKobo: salaryAcct.balanceKobo,
      availableFundsKobo: salaryAcct.balanceKobo,
      rules,
      transferOutcomeOverrides: params.transferOutcomeOverrides,
    });

    await runTransaction(db, async (tx) => {
      const execRef = doc(db, 'splitExecutions', executionId);
      const existingExec = await tx.get(execRef);
      if (existingExec.exists()) {
        throw new Error('Duplicate manual split run prevented (idempotency key already used).');
      }

      const freshSalarySnap = await tx.get(doc(db, 'salaryAccounts', params.uid));
      const freshSalary = freshSalarySnap.data() as SalaryAccount;
      if (freshSalary.balanceKobo < calculation.allocatedAmountKobo + calculation.pendingReservedKobo) {
        throw new Error('Available salary balance changed concurrently. Please review and try again.');
      }

      const salaryLedgerRef = doc(db, 'ledgerAccounts', `salary_${params.uid}`);
      const settlementRef = doc(db, 'ledgerAccounts', `ben_settlement_${params.uid}`);
      const [salaryLedgerSnap, settlementSnap] = await Promise.all([
        tx.get(salaryLedgerRef),
        tx.get(settlementRef),
      ]);

      const involvedWalletIds = Array.from(
        new Set(
          calculation.items
            .filter((i) => i.destinationType === 'wallet' && i.status === 'Successful' && i.actualKobo > 0)
            .map((i) => i.destinationId),
        ),
      );
      const walletSnaps = await Promise.all(
        involvedWalletIds.map((wid) => tx.get(doc(db, 'wallets', wid))),
      );
      const walletLedgerSnaps = await Promise.all(
        involvedWalletIds.map((wid) => tx.get(doc(db, 'ledgerAccounts', `wallet_${wid}`))),
      );

      tx.set(execRef, {
        id: executionId,
        uid: params.uid,
        salaryPaymentId: latestPayment.id,
        executionType: 'manual',
        idempotencyKey: params.idempotencyKey,
        originalSalaryKobo: freshSalary.balanceKobo,
        allocatedAmountKobo: calculation.allocatedAmountKobo,
        walletAllocatedKobo: calculation.walletAllocatedKobo,
        beneficiaryAllocatedKobo: calculation.beneficiaryAllocatedKobo,
        remainingSalaryKobo: calculation.remainingSalaryKobo,
        status: calculation.status,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const walletAdditions: Record<string, number> = {};
      let benDelta = 0;

      calculation.items.forEach((item, index) => {
        const itemId = `item_${executionId}_${index + 1}`;
        const txRefCode = `PS-MAN-${executionId.slice(-6).toUpperCase()}-${index + 1}`;

        tx.set(doc(db, 'splitExecutionItems', itemId), {
          id: itemId,
          uid: params.uid,
          executionId,
          ruleId: item.ruleId,
          ruleName: item.ruleName,
          destinationType: item.destinationType,
          destinationId: item.destinationId,
          destinationName: item.destinationName,
          priority: item.priority,
          allocationMethod: item.allocationMethod,
          allocationValue: item.allocationValue,
          requestedKobo: item.requestedKobo,
          actualKobo: item.actualKobo,
          availableBeforeKobo: item.availableBeforeKobo,
          availableAfterKobo: item.availableAfterKobo,
          status: item.status,
          skipReason: item.skipReason,
          transactionReference: item.actualKobo > 0 || item.status === 'Failed' ? txRefCode : '',
          createdAt: serverTimestamp(),
        });

        if (item.status === 'Successful' && item.actualKobo > 0) {
          const txId = `tx_${executionId}_${index + 1}`;
          tx.set(doc(db, 'transactions', txId), {
            id: txId,
            uid: params.uid,
            reference: txRefCode,
            idempotencyKey: `${params.idempotencyKey}_item_${index + 1}`,
            category: item.destinationType === 'wallet' ? 'wallet_allocation' : 'beneficiary_transfer',
            direction: 'debit',
            amountKobo: item.actualKobo,
            destinationName: item.destinationName,
            destinationType: item.destinationType,
            destinationId: item.destinationId,
            executionId,
            paymentId: latestPayment.id,
            status: 'Successful',
            providerReference: item.destinationType === 'beneficiary' ? `PSK_TRF_${txRefCode}` : 'INTERNAL_LEDGER',
            narration: `Manual Run Now: ${item.ruleName}`,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          const debitAcc =
            item.destinationType === 'wallet'
              ? `wallet_${item.destinationId}`
              : `ben_settlement_${params.uid}`;
          const entry = buildBalancedLedgerEntry({
            id: `le_${executionId}_${index + 1}`,
            uid: params.uid,
            journalReference: `JRN_${txRefCode}`,
            transactionReference: txRefCode,
            debitAccountId: debitAcc,
            creditAccountId: `salary_${params.uid}`,
            amountKobo: item.actualKobo,
            entryType: item.destinationType === 'wallet' ? 'wallet_allocation' : 'beneficiary_transfer',
            description: `Manual split: ${item.ruleName} -> ${item.destinationName}`.slice(0, 200),
          });
          tx.set(doc(db, 'ledgerEntries', entry.id), {
            ...entry,
            createdAt: serverTimestamp(),
          });

          if (item.destinationType === 'wallet') {
            walletAdditions[item.destinationId] = (walletAdditions[item.destinationId] ?? 0) + item.actualKobo;
          } else {
            benDelta += item.actualKobo;
          }
        }
      });

      tx.update(doc(db, 'salaryAccounts', params.uid), {
        balanceKobo: freshSalary.balanceKobo - calculation.allocatedAmountKobo - calculation.pendingReservedKobo,
        totalAllocatedKobo: freshSalary.totalAllocatedKobo + calculation.allocatedAmountKobo,
        updatedAt: serverTimestamp(),
      });

      if (salaryLedgerSnap.exists()) {
        const cur = (salaryLedgerSnap.data() as LedgerAccount).balanceKobo;
        tx.update(salaryLedgerRef, {
          balanceKobo: cur - calculation.allocatedAmountKobo,
          updatedAt: serverTimestamp(),
        });
      }
      if (settlementSnap.exists() && benDelta > 0) {
        const cur = (settlementSnap.data() as LedgerAccount).balanceKobo;
        tx.update(settlementRef, { balanceKobo: cur + benDelta, updatedAt: serverTimestamp() });
      }

      walletSnaps.forEach((snap, idx) => {
        if (!snap.exists()) return;
        const w = snap.data() as Wallet;
        const add = walletAdditions[w.id] ?? 0;
        if (add > 0) {
          tx.update(snap.ref, { balanceKobo: w.balanceKobo + add, updatedAt: serverTimestamp() });
          const wlSnap = walletLedgerSnaps[idx];
          if (wlSnap?.exists()) {
            const cur = (wlSnap.data() as LedgerAccount).balanceKobo;
            tx.update(wlSnap.ref, { balanceKobo: cur + add, updatedAt: serverTimestamp() });
          }
        }
      });
    });

    await createDeduplicatedNotification(params.uid, {
      dedupeKey: `manual_${executionId}`,
      eventType: 'disbursement_receipt',
      title: 'Manual Split Completed',
      message: `Manual split run (${calculation.status}) processed cleanly from available salary funds.`,
      emailSent: true,
    });

    return { executionId, calculation };
  } catch (error) {
    if (error instanceof Error && (error.message.includes('Duplicate') || error.message.includes('No '))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `splitExecutions/${executionId}`);
  }
}

export async function transferWalletToSalaryAccount(
  uid: string,
  walletId: string,
  amountKobo: number,
): Promise<void> {
  if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) {
    throw new Error('Transfer amount must be a positive Kobo integer.');
  }
  const idempotencyKey = createClientId('w2s');
  const txId = `tx_${idempotencyKey}`;
  const refCode = `PS-W2S-${idempotencyKey.slice(-6).toUpperCase()}`;

  try {
    await runTransaction(db, async (tx) => {
      const walletRef = doc(db, 'wallets', walletId);
      const salaryRef = doc(db, 'salaryAccounts', uid);
      const walletLedgerRef = doc(db, 'ledgerAccounts', `wallet_${walletId}`);
      const salaryLedgerRef = doc(db, 'ledgerAccounts', `salary_${uid}`);

      const [walletSnap, salarySnap, walletLedgerSnap, salaryLedgerSnap] = await Promise.all([
        tx.get(walletRef),
        tx.get(salaryRef),
        tx.get(walletLedgerRef),
        tx.get(salaryLedgerRef),
      ]);

      if (!walletSnap.exists() || !salarySnap.exists()) {
        throw new Error('Wallet or salary account not found.');
      }
      const wallet = walletSnap.data() as Wallet;
      const salary = salarySnap.data() as SalaryAccount;

      if (wallet.balanceKobo < amountKobo) {
        throw new Error('Insufficient wallet balance.');
      }

      tx.update(walletRef, {
        balanceKobo: wallet.balanceKobo - amountKobo,
        updatedAt: serverTimestamp(),
      });
      tx.update(salaryRef, {
        balanceKobo: salary.balanceKobo + amountKobo,
        updatedAt: serverTimestamp(),
      });

      if (walletLedgerSnap.exists()) {
        const cur = (walletLedgerSnap.data() as LedgerAccount).balanceKobo;
        tx.update(walletLedgerRef, { balanceKobo: cur - amountKobo, updatedAt: serverTimestamp() });
      }
      if (salaryLedgerSnap.exists()) {
        const cur = (salaryLedgerSnap.data() as LedgerAccount).balanceKobo;
        tx.update(salaryLedgerRef, { balanceKobo: cur + amountKobo, updatedAt: serverTimestamp() });
      }

      tx.set(doc(db, 'transactions', txId), {
        id: txId,
        uid,
        reference: refCode,
        idempotencyKey,
        category: 'wallet_to_salary',
        direction: 'credit',
        amountKobo,
        destinationName: 'Salary Collection Account',
        destinationType: 'salary_account',
        destinationId: uid,
        executionId: '',
        paymentId: '',
        status: 'Successful',
        providerReference: 'INTERNAL_LEDGER',
        narration: `Moved from wallet: ${wallet.name}`,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const entry = buildBalancedLedgerEntry({
        id: `le_${idempotencyKey}`,
        uid,
        journalReference: `JRN_${refCode}`,
        transactionReference: refCode,
        debitAccountId: `salary_${uid}`,
        creditAccountId: `wallet_${walletId}`,
        amountKobo,
        entryType: 'wallet_to_salary',
        description: `Wallet to salary return from ${wallet.name}`.slice(0, 200),
      });
      tx.set(doc(db, 'ledgerEntries', entry.id), {
        ...entry,
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Insufficient')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `transactions/${txId}`);
  }
}

export async function reconcileOrReverseTransaction(
  uid: string,
  txRecord: TransactionRecord,
  action: 'confirm_pending' | 'fail_pending' | 'reverse',
): Promise<void> {
  const reversalId = createClientId('rev');
  const reversalRef = `PS-REV-${reversalId.slice(-6).toUpperCase()}`;

  try {
    await runTransaction(db, async (tx) => {
      const txDocRef = doc(db, 'transactions', txRecord.id);
      const freshTxSnap = await tx.get(txDocRef);
      if (!freshTxSnap.exists()) throw new Error('Transaction not found.');
      const freshTx = freshTxSnap.data() as TransactionRecord;

      const salaryRef = doc(db, 'salaryAccounts', uid);
      const salarySnap = await tx.get(salaryRef);
      if (!salarySnap.exists()) throw new Error('Salary account not found.');
      const salary = salarySnap.data() as SalaryAccount;

      if (action === 'confirm_pending') {
        if (freshTx.status !== 'Pending') throw new Error('Only pending transactions can be reconciled.');
        tx.update(txDocRef, { status: 'Successful', updatedAt: serverTimestamp() });
        tx.update(salaryRef, {
          totalAllocatedKobo: salary.totalAllocatedKobo + freshTx.amountKobo,
          updatedAt: serverTimestamp(),
        });

        const entry = buildBalancedLedgerEntry({
          id: `le_rec_${reversalId}`,
          uid,
          journalReference: `JRN_${reversalRef}`,
          transactionReference: freshTx.reference,
          debitAccountId: `ben_settlement_${uid}`,
          creditAccountId: `salary_${uid}`,
          amountKobo: freshTx.amountKobo,
          entryType: 'beneficiary_transfer',
          description: `Reconciled pending payout to ${freshTx.destinationName}`.slice(0, 200),
        });
        tx.set(doc(db, 'ledgerEntries', entry.id), { ...entry, createdAt: serverTimestamp() });
      } else if (action === 'fail_pending') {
        if (freshTx.status !== 'Pending') throw new Error('Only pending transactions can be failed.');
        tx.update(txDocRef, { status: 'Failed', updatedAt: serverTimestamp() });
        tx.update(salaryRef, {
          balanceKobo: salary.balanceKobo + freshTx.amountKobo,
          updatedAt: serverTimestamp(),
        });
      } else if (action === 'reverse') {
        if (freshTx.status !== 'Successful') throw new Error('Only successful transactions can be reversed.');
        if (freshTx.category !== 'beneficiary_transfer' && freshTx.category !== 'wallet_allocation') {
          throw new Error('Only allocations/transfers can be reversed.');
        }

        // Never overwrite financial history: mark status Reversed & append offsetting reversal tx + ledger entry
        tx.update(txDocRef, { status: 'Reversed', updatedAt: serverTimestamp() });
        tx.update(salaryRef, {
          balanceKobo: salary.balanceKobo + freshTx.amountKobo,
          totalAllocatedKobo: Math.max(0, salary.totalAllocatedKobo - freshTx.amountKobo),
          updatedAt: serverTimestamp(),
        });

        if (freshTx.destinationType === 'wallet') {
          const wRef = doc(db, 'wallets', freshTx.destinationId);
          const wSnap = await tx.get(wRef);
          if (wSnap.exists()) {
            const w = wSnap.data() as Wallet;
            tx.update(wRef, {
              balanceKobo: Math.max(0, w.balanceKobo - freshTx.amountKobo),
              updatedAt: serverTimestamp(),
            });
          }
        }

        tx.set(doc(db, 'transactions', `tx_${reversalId}`), {
          id: `tx_${reversalId}`,
          uid,
          reference: reversalRef,
          idempotencyKey: reversalId,
          category: 'reversal',
          direction: 'credit',
          amountKobo: freshTx.amountKobo,
          destinationName: 'Salary Collection Account',
          destinationType: 'salary_account',
          destinationId: uid,
          executionId: freshTx.executionId,
          paymentId: freshTx.paymentId,
          status: 'Successful',
          providerReference: freshTx.reference,
          narration: `Reversal of ${freshTx.reference}`,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        const originalStub: Omit<LedgerEntry, 'createdAt'> = {
          id: 'orig',
          uid,
          journalReference: `JRN_${freshTx.reference}`,
          transactionReference: freshTx.reference,
          debitAccountId:
            freshTx.destinationType === 'wallet'
              ? `wallet_${freshTx.destinationId}`
              : `ben_settlement_${uid}`,
          creditAccountId: `salary_${uid}`,
          amountKobo: freshTx.amountKobo,
          entryType: freshTx.category,
          description: freshTx.narration || freshTx.destinationName,
        };
        const revEntry = buildReversalLedgerEntry(originalStub, `le_${reversalId}`, reversalRef);
        tx.set(doc(db, 'ledgerEntries', revEntry.id), { ...revEntry, createdAt: serverTimestamp() });
      }
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Only ')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `transactions/${txRecord.id}`);
  }
}

// --- Admin Operations ---

export async function loadAdminOverviewData() {
  try {
    const [
      profilesSnap,
      kycSnap,
      salaryAccountsSnap,
      paymentsSnap,
      executionsSnap,
      auditSnap,
    ] = await Promise.all([
      getDocs(query(collection(db, 'profiles'), orderBy('createdAt', 'desc'), limit(100))),
      getDocs(query(collection(db, 'kycVerifications'), limit(100))),
      getDocs(query(collection(db, 'salaryAccounts'), limit(100))),
      getDocs(query(collection(db, 'salaryPayments'), orderBy('createdAt', 'desc'), limit(100))),
      getDocs(query(collection(db, 'splitExecutions'), orderBy('createdAt', 'desc'), limit(100))),
      getDocs(query(collection(db, 'adminAuditLogs'), orderBy('createdAt', 'desc'), limit(50))),
    ]);

    return {
      profiles: profilesSnap.docs.map((d) => d.data() as UserProfile),
      kycVerifications: kycSnap.docs.map((d) => d.data() as KycVerification),
      salaryAccounts: salaryAccountsSnap.docs.map((d) => d.data() as SalaryAccount),
      salaryPayments: paymentsSnap.docs.map((d) => d.data() as SalaryPayment),
      splitExecutions: executionsSnap.docs.map((d) => d.data() as SplitExecution),
      auditLogs: auditSnap.docs.map((d) => d.data() as AdminAuditLog),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'admin_overview');
  }
}

export async function adminDeleteBeneficiary(
  adminUser: User,
  targetUid: string,
  beneficiary: Beneficiary,
  linkedRuleId?: string,
): Promise<void> {
  const logId = createClientId('alog');
  try {
    const batch = writeBatch(db);
    if (linkedRuleId) {
      batch.delete(doc(db, 'splitRules', linkedRuleId));
    }
    batch.delete(doc(db, 'beneficiaries', beneficiary.id));
    batch.set(doc(db, 'adminAuditLogs', logId), {
      id: logId,
      adminUid: adminUser.uid,
      adminEmail: adminUser.email ?? 'admin@paysplit.ng',
      action: 'ADMIN_DELETE_BENEFICIARY',
      targetUid,
      amountKobo: 0,
      providerReference: '',
      outcome: 'Success',
      details: `Removed beneficiary ${beneficiary.name} (${beneficiary.bankName} ${beneficiary.maskedAccountNumber}).`,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `beneficiaries/${beneficiary.id}`);
  }
}

export async function adminUpdateUserKycStatus(
  adminUser: User,
  targetUid: string,
  newStatus: KycStatus,
  reason?: string,
): Promise<void> {
  const logId = createClientId('alog');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'profiles', targetUid), {
      kycStatus: newStatus,
      updatedAt: serverTimestamp(),
    });
    const kycSnap = await getDoc(doc(db, 'kycVerifications', targetUid));
    if (kycSnap.exists()) {
      batch.update(doc(db, 'kycVerifications', targetUid), {
        status: newStatus,
        rejectionReason: reason ?? '',
        updatedAt: serverTimestamp(),
      });
    }
    batch.set(doc(db, 'adminAuditLogs', logId), {
      id: logId,
      adminUid: adminUser.uid,
      adminEmail: adminUser.email ?? 'admin@paysplit.ng',
      action: `KYC_STATUS_${newStatus.toUpperCase().replace(/\s+/g, '_')}`,
      targetUid,
      amountKobo: 0,
      providerReference: '',
      outcome: 'Success',
      details: reason ? `Updated KYC status to ${newStatus}: ${reason}` : `Updated KYC status to ${newStatus}`,
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    await createDeduplicatedNotification(targetUid, {
      dedupeKey: `admin_kyc_${logId}`,
      eventType: 'kyc_result',
      title: `Verification Status Updated: ${newStatus}`,
      message: reason
        ? `An administrator updated your KYC status to ${newStatus}. Note: ${reason}`
        : `Your KYC verification status has been updated to ${newStatus}.`,
      emailSent: true,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `adminAuditLogs/${logId}`);
  }
}

export async function adminInitiateSalaryPayIn(params: {
  adminUser: User;
  targetProfile: UserProfile;
  targetSalaryAccount: SalaryAccount;
  amountKobo: number;
  transferOutcomeOverrides?: Record<string, 'Successful' | 'Pending' | 'Failed'>;
}) {
  if (params.targetProfile.kycStatus !== 'Approved') {
    throw new Error('Selected user must have Approved KYC status before initiating a salary pay-in.');
  }
  if (
    params.targetSalaryAccount.provisioningStatus !== 'Provisioned' &&
    params.targetSalaryAccount.provisioningStatus !== 'Assessment Demo'
  ) {
    throw new Error('Selected user must have a provisioned salary collection account.');
  }

  // Call Paystack test pay-in / verification adapter on server
  const res = await authFetch('/api/providers/paystack/admin-payin', {
    method: 'POST',
    body: JSON.stringify({
      targetUid: params.targetProfile.uid,
      email: params.targetProfile.email,
      amountKobo: params.amountKobo,
    }),
  });
  const providerConfirm = await parseApiJson<{
    confirmed: boolean;
    confirmedAmountKobo: number;
    provider: 'paystack_sandbox' | 'assessment_demo';
    providerReference: string;
    idempotencyKey: string;
  }>(res, 'Provider salary pay-in verification failed.');

  if (!providerConfirm.confirmed) {
    throw new Error('Payment was not confirmed by provider. Unconfirmed payments are never split.');
  }

  const result = await processConfirmedSalaryPaymentAndSplit({
    targetUid: params.targetProfile.uid,
    initiatedBy: 'admin',
    initiatedByUid: params.adminUser.uid,
    amountKobo: providerConfirm.confirmedAmountKobo,
    provider: providerConfirm.provider,
    providerReference: providerConfirm.providerReference,
    idempotencyKey: providerConfirm.idempotencyKey,
    transferOutcomeOverrides: params.transferOutcomeOverrides,
  });

  const logId = createClientId('alog');
  await setDoc(doc(db, 'adminAuditLogs', logId), {
    id: logId,
    adminUid: params.adminUser.uid,
    adminEmail: params.adminUser.email ?? 'admin@paysplit.ng',
    action: 'ADMIN_SALARY_PAYIN',
    targetUid: params.targetProfile.uid,
    amountKobo: providerConfirm.confirmedAmountKobo,
    providerReference: providerConfirm.providerReference,
    outcome: result.calculation.status,
    details: `Admin pay-in confirmed (${providerConfirm.provider}) and split across ${result.calculation.items.length} active rule(s).`,
    createdAt: serverTimestamp(),
  });

  return { ...result, providerReference: providerConfirm.providerReference, provider: providerConfirm.provider };
}
