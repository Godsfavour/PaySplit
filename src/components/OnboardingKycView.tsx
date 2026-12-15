import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Landmark,
  RefreshCw,
  UploadCloud,
  X,
} from 'lucide-react';
import type { KycIdType, KycVerification, SalaryAccount, UserProfile } from '../domain/types.ts';
import {
  analyzeInternationalDocument,
  completeDojahBiometricLiveness,
  initiateNigerianKyc,
  provisionSalaryAccount,
  resendDojahOtp,
  updateUserProfile,
  verifyDojahOtp,
} from '../services/paysplitService.ts';

interface OnboardingKycViewProps {
  profile: UserProfile;
  kyc: KycVerification | null;
  salaryAccount: SalaryAccount | null;
  onRefresh: () => Promise<void>;
  onSkipToWorkspace: () => void;
  onContinueToChecklist?: () => void;
  embedded?: boolean;
}

type KycStep = 'profile' | 'region' | 'otp' | 'liveness';
type VerificationRegion = 'nigeria' | 'international';
type NigeriaMethod = 'BVN' | 'NIN';
type InternationalMethod = 'PASSPORT' | 'DRIVERS_LICENSE';

const COUNTRY_DIAL_MAP: Array<{ country: string; dialCode: string }> = [
  { country: 'Nigeria', dialCode: '+234' },
  { country: 'Ghana', dialCode: '+233' },
  { country: 'Kenya', dialCode: '+254' },
  { country: 'United Kingdom', dialCode: '+44' },
  { country: 'United States', dialCode: '+1' },
  { country: 'Canada', dialCode: '+1' },
];

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

function parseInitialPhone(rawPhone?: string): { dialCode: string; localNumber: string } {
  const cleaned = (rawPhone ?? '').trim();
  if (!cleaned) return { dialCode: '+234', localNumber: '' };
  for (const item of COUNTRY_DIAL_MAP) {
    if (cleaned.startsWith(item.dialCode)) {
      return {
        dialCode: item.dialCode,
        localNumber: cleaned.slice(item.dialCode.length).trim(),
      };
    }
  }
  return { dialCode: '+234', localNumber: cleaned };
}

function formatReadableIdType(idType?: KycIdType): string {
  switch (idType) {
    case 'NIN':
      return 'NIN';
    case 'PASSPORT':
      return 'Passport';
    case 'DRIVERS_LICENSE':
      return "Driver's License";
    default:
      return 'BVN';
  }
}

function StackedDocumentIllustration() {
  return (
    <svg
      width="84"
      height="96"
      viewBox="0 0 84 96"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="drop-shadow-sm"
    >
      {/* Back layer card */}
      <rect x="14" y="14" width="56" height="72" rx="10" fill="#DDE8F1" />
      {/* Middle layer card */}
      <rect x="10" y="10" width="64" height="72" rx="10" fill="#EBF2F8" />
      {/* Front layer card */}
      <rect x="6" y="4" width="72" height="72" rx="10" fill="#FFFFFF" stroke="#E2E8F0" strokeWidth="1" />
      {/* Avatar head */}
      <circle cx="42" cy="24" r="6.5" fill="#64748B" />
      {/* Avatar shoulders */}
      <path
        d="M31.5 39.5C31.5 35.9101 34.9101 33 38.5 33H45.5C49.0899 33 52.5 35.9101 52.5 39.5V41.5H31.5V39.5Z"
        fill="#64748B"
      />
      {/* Document text lines */}
      <rect x="25" y="49" width="34" height="3.5" rx="1.75" fill="#CBD5E1" />
      <rect x="29" y="56" width="26" height="3.5" rx="1.75" fill="#CBD5E1" />
      <rect x="33" y="63" width="18" height="3.5" rx="1.75" fill="#CBD5E1" />
    </svg>
  );
}

export function OnboardingKycView({
  profile,
  kyc,
  salaryAccount,
  onRefresh,
  onSkipToWorkspace,
  onContinueToChecklist,
  embedded = false,
}: OnboardingKycViewProps) {
  const parsedPhone = parseInitialPhone(profile.phone);

  const [step, setStep] = useState<KycStep>('profile');
  const [country, setCountry] = useState(profile.country || 'Nigeria');
  const [dialCode, setDialCode] = useState(parsedPhone.dialCode);
  const [localPhone, setLocalPhone] = useState(parsedPhone.localNumber);

  const [region, setRegion] = useState<VerificationRegion>('nigeria');
  const [nigeriaMethod, setNigeriaMethod] = useState<NigeriaMethod>('BVN');
  const [nigeriaIdentifier, setNigeriaIdentifier] = useState('');

  const [intlMethod, setIntlMethod] = useState<InternationalMethod>('PASSPORT');
  const [docFileName, setDocFileName] = useState('');
  const [docFileSize, setDocFileSize] = useState(0);
  const [docPreviewUrl, setDocPreviewUrl] = useState('');
  const [docBase64, setDocBase64] = useState('');
  const [dragActive, setDragActive] = useState(false);

  const [sessionId, setSessionId] = useState('');
  const [maskedPhone, setMaskedPhone] = useState('');
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '']);
  const [resendCooldown, setResendCooldown] = useState(0);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [approvedModalOpen, setApprovedModalOpen] = useState(false);
  const [approvedIdLabel, setApprovedIdLabel] = useState('BVN');

  // Camera state for Step 4
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [capturedSelfieUrl, setCapturedSelfieUrl] = useState('');

  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  const startCamera = useCallback(async () => {
    stopCamera();
    setCameraError('');
    setCapturedSelfieUrl('');

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setCameraError('Camera access is not supported in this browser. Use a modern browser with a webcam.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraReady(true);
    } catch {
      setCameraError('Unable to access camera. Allow camera permissions in your browser and retry.');
    }
  }, [stopCamera]);

  useEffect(() => {
    if (step === 'liveness' && !approvedModalOpen) {
      void startCamera();
    } else {
      stopCamera();
    }
    return () => {
      stopCamera();
    };
  }, [step, approvedModalOpen, startCamera, stopCamera]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  const fullPhoneNumber = localPhone.trim()
    ? `${dialCode} ${localPhone.trim()}`
    : '';

  async function handleStep1Continue(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setStatusMessage('');

    const phoneDigits = localPhone.replace(/\D/g, '');
    if (phoneDigits.length < 7 || phoneDigits.length > 14) {
      setError('Enter a valid mobile phone number.');
      return;
    }

    setBusy(true);
    try {
      await updateUserProfile(profile.uid, {
        country,
        phone: fullPhoneNumber,
      });
      setRegion(country === 'Nigeria' ? 'nigeria' : 'international');
      setStep('region');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save profile basics.');
    } finally {
      setBusy(false);
    }
  }

  async function handleNigeriaSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setStatusMessage('');

    const digits = nigeriaIdentifier.replace(/\D/g, '');
    if (digits.length !== 11) {
      setError(`${nigeriaMethod} must be exactly 11 digits.`);
      return;
    }

    setBusy(true);
    try {
      const result = await initiateNigerianKyc({
        idType: nigeriaMethod,
        identifier: digits,
        phone: fullPhoneNumber,
      });
      setSessionId(result.sessionId);
      setMaskedPhone(result.maskedPhone);
      setNigeriaIdentifier('');
      setOtpDigits(['', '', '', '']);
      setResendCooldown(30);
      setStep('otp');
      setTimeout(() => otpRefs.current[0]?.focus(), 80);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Unable to verify ${nigeriaMethod}.`);
    } finally {
      setBusy(false);
    }
  }

  function processUploadedDocument(file: File) {
    setError('');
    if (!['image/png', 'image/jpeg', 'image/jpg'].includes(file.type)) {
      setError('Unsupported file type. Upload a PNG or JPG image.');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError('File exceeds the 2MB maximum size limit.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) {
        setError('Unable to read the selected image file.');
        return;
      }
      setDocFileName(file.name);
      setDocFileSize(file.size);
      setDocPreviewUrl(result);
      setDocBase64(result);
    };
    reader.onerror = () => setError('Unable to read the selected image file.');
    reader.readAsDataURL(file);
  }

  async function handleInternationalSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setStatusMessage('');

    if (!docBase64) {
      setError(`Upload a clear PNG or JPG image of your ${intlMethod === 'PASSPORT' ? 'Passport' : "Driver's License"}.`);
      return;
    }

    setBusy(true);
    try {
      const result = await analyzeInternationalDocument({
        idType: intlMethod,
        imageBase64: docBase64,
      });
      setSessionId(result.sessionId);
      setDocBase64('');
      setStep('liveness');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to analyze identity document.');
    } finally {
      setBusy(false);
    }
  }

  function handleOtpChange(index: number, value: string) {
    const clean = value.replace(/\D/g, '');
    if (!clean) {
      const next = [...otpDigits];
      next[index] = '';
      setOtpDigits(next);
      return;
    }

    if (clean.length > 1) {
      // Handle paste or autofill across boxes
      const chars = clean.slice(0, 4).split('');
      const next = ['', '', '', ''];
      for (let i = 0; i < chars.length; i += 1) {
        next[i] = chars[i];
      }
      setOtpDigits(next);
      const focusIdx = Math.min(3, chars.length - 1);
      otpRefs.current[focusIdx]?.focus();
      return;
    }

    const next = [...otpDigits];
    next[index] = clean;
    setOtpDigits(next);
    if (index < 3) {
      otpRefs.current[index + 1]?.focus();
    }
  }

  function handleOtpKeyDown(index: number, e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
    }
  }

  async function handleOtpSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setStatusMessage('');

    const code = otpDigits.join('');
    if (code.length !== 4) {
      setError('Enter the 4-digit verification code sent to your phone.');
      return;
    }

    setBusy(true);
    try {
      const res = await verifyDojahOtp({ sessionId, code });
      if (res.sessionId) setSessionId(res.sessionId);
      setStep('liveness');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid verification code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResendOtp() {
    if (!sessionId || resendCooldown > 0 || busy) return;
    setError('');
    setStatusMessage('');
    setBusy(true);
    try {
      const res = await resendDojahOtp(sessionId);
      if (res.sessionId) setSessionId(res.sessionId);
      setMaskedPhone(res.maskedPhone);
      setResendCooldown(30);
      setStatusMessage(`A new verification code was sent to ${res.maskedPhone}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleTakeShotAndVerify() {
    setError('');
    setStatusMessage('');

    const video = videoRef.current;
    if (!video || !cameraReady || video.videoWidth === 0 || video.videoHeight === 0) {
      setError('Camera feed is not ready yet. Position your face inside the oval and retry.');
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setError('Unable to capture frame from camera.');
      return;
    }

    // Draw unmirrored natural orientation frame for biometric API
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const selfieDataUrl = canvas.toDataURL('image/jpeg', 0.9);
    setCapturedSelfieUrl(selfieDataUrl);

    setBusy(true);
    try {
      const savedKyc = await completeDojahBiometricLiveness(profile.uid, {
        sessionId,
        selfieBase64: selfieDataUrl,
      });
      setApprovedIdLabel(formatReadableIdType(savedKyc.idType));
      stopCamera();
      await onRefresh();
      setApprovedModalOpen(true);
    } catch (err) {
      setCapturedSelfieUrl('');
      setError(err instanceof Error ? err.message : 'Biometric liveness verification failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleProvisionAccount() {
    setError('');
    setBusy(true);
    try {
      await provisionSalaryAccount(profile.uid, profile);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Salary account provisioning failed.');
    } finally {
      setBusy(false);
    }
  }

  function handlePrevious() {
    setError('');
    setStatusMessage('');
    if (step === 'region') {
      setStep('profile');
    } else if (step === 'otp') {
      setStep('region');
    } else if (step === 'liveness') {
      setStep(region === 'nigeria' ? 'otp' : 'region');
    }
  }

  // Build stepper items matching the exact PDF pages
  const stepperItems: Array<{ label: string; state: 'done' | 'active' | 'pending' }> =
    step === 'profile'
      ? [
          { label: 'Profile Basics', state: 'active' },
          { label: 'Identity Verification', state: 'pending' },
          { label: 'Biometrics Liveness', state: 'pending' },
        ]
      : step === 'region'
        ? [
            { label: 'Profile Basics', state: 'done' },
            { label: 'Identity Verification', state: 'active' },
            { label: 'Biometrics Liveness', state: 'pending' },
          ]
        : step === 'otp'
          ? [
              { label: 'Profile Basics', state: 'done' },
              { label: 'Identity Verification', state: 'done' },
              { label: 'Biometrics Liveness', state: 'active' },
              { label: 'Verification Result', state: 'pending' },
            ]
          : [
              { label: 'Profile Basics', state: 'done' },
              { label: 'Identity Verification', state: 'done' },
              { label: 'Biometrics Liveness', state: 'active' },
            ];

  const isAlreadyApproved = profile.kycStatus === 'Approved' && !approvedModalOpen;

  return (
    <div className="space-y-5">
      {!embedded && (
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-[26px] font-semibold tracking-tight text-slate-900">
            Complete KYC
          </h1>
          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs sm:text-sm">
            <button
              type="button"
              onClick={onSkipToWorkspace}
              className="text-[#33A7F5] hover:underline font-medium cursor-pointer"
            >
              Dashboard
            </button>
            <span className="text-slate-400">/</span>
            <span className="text-slate-500">Onboarding</span>
          </nav>
        </div>
      )}

      {/* Main Outer Figma Card */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-3.5 sm:p-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-stretch min-h-[600px]">
          {/* Left Pale-Blue Gradient Stepper Card */}
          <aside className="lg:col-span-5 rounded-xl bg-gradient-to-b from-[#E6F4FE] via-[#F2F9FE] to-white px-6 py-10 flex flex-col items-center justify-between">
            <div className="pt-2">
              <StackedDocumentIllustration />
            </div>

            <div className="my-8 flex flex-col items-center gap-5 w-full">
              {stepperItems.map((item) => (
                <div key={item.label} className="flex flex-col items-center gap-1.5 text-center">
                  {item.state === 'done' ? (
                    <span className="w-6 h-6 rounded-full bg-[#0F172A] text-white flex items-center justify-center">
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                    </span>
                  ) : item.state === 'active' ? (
                    <span className="w-6 h-6 rounded-full bg-[#33A7F5] text-white flex items-center justify-center shadow-xs">
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                    </span>
                  ) : (
                    <span className="w-6 h-6 rounded-full border border-slate-400/70 text-slate-400 flex items-center justify-center">
                      <Check className="w-3.5 h-3.5 stroke-[1.75]" />
                    </span>
                  )}
                  <span
                    className={`text-sm ${
                      item.state === 'active'
                        ? 'text-[#33A7F5] font-medium'
                        : item.state === 'done'
                          ? 'text-slate-600 font-normal'
                          : 'text-slate-500 font-normal'
                    }`}
                  >
                    {item.label}
                  </span>
                </div>
              ))}
            </div>

            <p className="text-xs text-slate-800 text-center max-w-[260px] leading-relaxed">
              We’ll use this number for verification and messages about your account.
            </p>
          </aside>

          {/* Right Form Card */}
          <div className="lg:col-span-7 rounded-xl border border-slate-200/80 bg-white p-5 sm:p-8 flex flex-col justify-between">
            {/* Card Top Controls (< Previous | Skip step >) */}
            <div className="flex items-center justify-between text-xs sm:text-sm">
              <button
                type="button"
                disabled={step === 'profile' || isAlreadyApproved || busy}
                onClick={handlePrevious}
                className={`inline-flex items-center gap-1 font-medium transition-colors ${
                  step === 'profile' || isAlreadyApproved
                    ? 'text-slate-400 cursor-not-allowed'
                    : 'text-slate-700 hover:text-slate-900 cursor-pointer'
                }`}
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Previous</span>
              </button>

              <button
                type="button"
                onClick={onSkipToWorkspace}
                className="inline-flex items-center gap-1 font-medium text-[#33A7F5] hover:underline cursor-pointer"
              >
                <span>Skip step</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Center Form Body */}
            <div className="max-w-[520px] w-full mx-auto my-auto py-8">
              {error && (
                <div className="mb-5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs sm:text-sm text-red-700 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {statusMessage && (
                <div className="mb-5 p-3.5 rounded-lg bg-sky-50 border border-sky-200 text-xs sm:text-sm text-sky-800">
                  {statusMessage}
                </div>
              )}

              {isAlreadyApproved ? (
                <div className="space-y-6">
                  <div className="flex items-start gap-3.5 p-5 rounded-xl bg-emerald-50/70 border border-emerald-200">
                    <CheckCircle2 className="w-6 h-6 text-[#16A34A] shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <h2 className="text-lg font-semibold text-slate-900">Identity Verified</h2>
                      <p className="text-xs sm:text-sm text-slate-600">
                        {kyc
                          ? `${formatReadableIdType(kyc.idType)} (${kyc.maskedIdentifier}) and biometric liveness authenticated via Dojah.`
                          : 'Your identity verification is approved.'}
                      </p>
                    </div>
                  </div>

                  {salaryAccount ? (
                    <div className="p-5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                      <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                        <Landmark className="w-4 h-4 text-[#33A7F5]" />
                        <span>Dedicated Salary Collection Account ({salaryAccount.provisioningStatus})</span>
                      </div>
                      <div className="text-xl font-bold text-slate-900 font-mono-tabular">
                        {salaryAccount.accountNumber}
                      </div>
                      <div className="text-xs text-slate-600">
                        {salaryAccount.bankName} · {salaryAccount.accountName}
                      </div>
                    </div>
                  ) : (
                    <div className="p-5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                      <div className="text-sm font-semibold text-slate-900">
                        Next Step: Provision Salary Collection Account
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        Generate your dedicated Nigerian virtual salary account to start receiving automated salary splits.
                      </p>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleProvisionAccount()}
                        className="w-full py-3 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-white text-sm font-medium transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        {busy ? 'Provisioning...' : 'Provision Salary Account'}
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={onSkipToWorkspace}
                    className="w-full py-3.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-white text-sm font-medium transition-colors cursor-pointer"
                  >
                    Continue to Dashboard
                  </button>
                </div>
              ) : step === 'profile' ? (
                /* PAGE 6: Profile Basics */
                <form onSubmit={handleStep1Continue} className="space-y-6">
                  <div>
                    <h2 className="text-2xl font-semibold text-slate-900 tracking-tight">
                      Profile Basics
                    </h2>
                    <p className="mt-1.5 text-sm text-slate-500">
                      Select your operating region and default currency for salary processing.
                    </p>
                  </div>

                  <div className="space-y-4">
                    <div>
                      <label htmlFor="kyc-country" className="block text-xs font-medium text-slate-700 mb-1.5">
                        Country
                      </label>
                      <select
                        id="kyc-country"
                        value={country}
                        onChange={(e) => {
                          const nextCountry = e.target.value;
                          setCountry(nextCountry);
                          const match = COUNTRY_DIAL_MAP.find((c) => c.country === nextCountry);
                          if (match) setDialCode(match.dialCode);
                        }}
                        className="w-full px-3.5 py-3 text-sm text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/20"
                      >
                        {COUNTRY_DIAL_MAP.map((c) => (
                          <option key={c.country} value={c.country}>
                            {c.country}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="kyc-phone" className="block text-xs font-medium text-slate-700 mb-1.5">
                        Mobile Phone Number
                      </label>
                      <div className="flex items-center rounded-lg border border-slate-200 bg-white focus-within:border-[#33A7F5] focus-within:ring-2 focus-within:ring-[#33A7F5]/20 overflow-hidden">
                        <select
                          aria-label="Country dial code"
                          value={dialCode}
                          onChange={(e) => setDialCode(e.target.value)}
                          className="pl-3 pr-2 py-3 text-sm text-slate-700 bg-white border-r border-slate-200 focus:outline-none cursor-pointer"
                        >
                          <option value="+234">+234</option>
                          <option value="+233">+233</option>
                          <option value="+254">+254</option>
                          <option value="+44">+44</option>
                          <option value="+1">+1</option>
                        </select>
                        <input
                          id="kyc-phone"
                          type="tel"
                          required
                          value={localPhone}
                          onChange={(e) => setLocalPhone(e.target.value)}
                          placeholder="803 456 7890"
                          className="flex-1 px-3.5 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-3.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-white text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    {busy ? 'Saving...' : 'Continue'}
                  </button>
                </form>
              ) : step === 'region' ? (
                /* PAGES 1 & 2: Select Verification Region */
                <div className="space-y-6">
                  <div>
                    <h2 className="text-2xl font-semibold text-slate-900 tracking-tight">
                      Select Verification Region
                    </h2>
                    <p className="mt-1.5 text-sm text-slate-500">
                      Provide government identification credentials corresponding to your country.
                    </p>
                  </div>

                  {/* Radio Selection Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setError('');
                        setRegion('nigeria');
                      }}
                      className={`p-3.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                        region === 'nigeria'
                          ? 'border-[1.5px] border-slate-900 bg-white'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div>
                        <div className="text-xs sm:text-sm font-medium text-slate-900">Nigeria Identity</div>
                        <div className="text-xs text-slate-500 mt-0.5">BVN + NIN</div>
                      </div>
                      <span
                        className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                          region === 'nigeria' ? 'border-slate-900' : 'border-slate-300'
                        }`}
                      >
                        {region === 'nigeria' && <span className="w-2.5 h-2.5 rounded-full bg-slate-900" />}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setError('');
                        setRegion('international');
                      }}
                      className={`p-3.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                        region === 'international'
                          ? 'border-[1.5px] border-slate-900 bg-white'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div>
                        <div className="text-xs sm:text-sm font-medium text-slate-900">International ID</div>
                        <div className="text-xs text-slate-500 mt-0.5">Passport / Driver&apos;s License</div>
                      </div>
                      <span
                        className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                          region === 'international' ? 'border-slate-900' : 'border-slate-300'
                        }`}
                      >
                        {region === 'international' && <span className="w-2.5 h-2.5 rounded-full bg-slate-900" />}
                      </span>
                    </button>
                  </div>

                  {region === 'nigeria' ? (
                    <form onSubmit={handleNigeriaSubmit} className="space-y-4">
                      <div className="space-y-2.5">
                        <label className="block text-xs font-medium text-slate-700">
                          Select Identity Verification Method <span className="text-slate-900">*</span>
                        </label>

                        <div className="inline-flex p-1 rounded-lg bg-[#F4F6F9]">
                          <button
                            type="button"
                            onClick={() => {
                              setError('');
                              setNigeriaMethod('BVN');
                            }}
                            className={`px-3.5 py-1.5 text-xs rounded-md transition-colors cursor-pointer ${
                              nigeriaMethod === 'BVN'
                                ? 'bg-white text-slate-900 font-medium shadow-xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            Bank Verification Number (BVN)
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setError('');
                              setNigeriaMethod('NIN');
                            }}
                            className={`px-3.5 py-1.5 text-xs rounded-md transition-colors cursor-pointer ${
                              nigeriaMethod === 'NIN'
                                ? 'bg-white text-slate-900 font-medium shadow-xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            National ID (NIN)
                          </button>
                        </div>
                      </div>

                      <div>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={11}
                          required
                          aria-label={`Enter 11-digit ${nigeriaMethod}`}
                          value={nigeriaIdentifier}
                          onChange={(e) => setNigeriaIdentifier(e.target.value.replace(/\D/g, '').slice(0, 11))}
                          placeholder="e.g., 22234918239"
                          className="w-full px-3.5 py-3 text-sm font-mono-tabular text-slate-900 placeholder:text-slate-400 border border-slate-200 rounded-lg focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/20"
                        />
                        <p className="mt-2.5 text-xs text-slate-500 leading-relaxed">
                          {nigeriaMethod === 'BVN'
                            ? 'Dial *565*0# on your registered mobile number to check BVN. Your identifier is strictly encrypted and transmitted via secure TLS to the approved verification provider. It is never logged in plaintext.'
                            : 'Dial *346# on your registered mobile number to check NIN. Your identifier is strictly encrypted and transmitted via secure TLS to the approved verification provider. It is never logged in plaintext.'}
                        </p>
                      </div>

                      <button
                        type="submit"
                        disabled={busy}
                        className="w-full py-3.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-white text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer"
                      >
                        {busy ? `Verifying ${nigeriaMethod} with Dojah...` : `Verify ${nigeriaMethod}`}
                      </button>
                    </form>
                  ) : (
                    <form onSubmit={handleInternationalSubmit} className="space-y-4">
                      <div className="space-y-2.5">
                        <label className="block text-xs font-medium text-slate-700">
                          Select Identity Verification Method <span className="text-slate-900">*</span>
                        </label>

                        <div className="inline-flex p-1 rounded-lg bg-[#F4F6F9]">
                          <button
                            type="button"
                            onClick={() => {
                              setError('');
                              setIntlMethod('PASSPORT');
                            }}
                            className={`px-3.5 py-1.5 text-xs rounded-md transition-colors cursor-pointer ${
                              intlMethod === 'PASSPORT'
                                ? 'bg-white text-slate-900 font-medium shadow-xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            Passport
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setError('');
                              setIntlMethod('DRIVERS_LICENSE');
                            }}
                            className={`px-3.5 py-1.5 text-xs rounded-md transition-colors cursor-pointer ${
                              intlMethod === 'DRIVERS_LICENSE'
                                ? 'bg-white text-slate-900 font-medium shadow-xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            Driver&apos;s License
                          </button>
                        </div>
                      </div>

                      {/* Dashed Dropzone */}
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragActive(true);
                        }}
                        onDragLeave={() => setDragActive(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setDragActive(false);
                          const dropped = e.dataTransfer.files?.[0];
                          if (dropped) processUploadedDocument(dropped);
                        }}
                        onClick={() => fileInputRef.current?.click()}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            fileInputRef.current?.click();
                          }
                        }}
                        className={`rounded-xl border border-dashed p-6 sm:p-8 text-center transition-colors cursor-pointer ${
                          dragActive
                            ? 'border-[#33A7F5] bg-sky-50/50'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/png,image/jpeg"
                          className="hidden"
                          onChange={(e) => {
                            const selected = e.target.files?.[0];
                            if (selected) processUploadedDocument(selected);
                          }}
                        />

                        {docPreviewUrl ? (
                          <div
                            className="flex flex-col items-center gap-3"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <img
                              src={docPreviewUrl}
                              alt="Uploaded ID document preview"
                              className="max-h-28 rounded-lg border border-slate-200 object-contain"
                            />
                            <div className="text-xs text-slate-700 font-medium">
                              {docFileName} ({(docFileSize / 1024).toFixed(0)} KB)
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setDocFileName('');
                                setDocFileSize(0);
                                setDocPreviewUrl('');
                                setDocBase64('');
                                if (fileInputRef.current) fileInputRef.current.value = '';
                              }}
                              className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:underline cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                              Remove file
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-col items-center">
                            <span className="w-10 h-10 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center mb-3">
                              <UploadCloud className="w-5 h-5" />
                            </span>
                            <p className="text-xs sm:text-sm text-slate-600">
                              <span className="font-semibold text-slate-900">Click to upload</span> or drag and drop
                            </p>
                            <p className="mt-1 text-xs text-slate-400">PNG, JPG (up to 2MB)</p>
                          </div>
                        )}
                      </div>

                      <button
                        type="submit"
                        disabled={busy}
                        className="w-full py-3.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-white text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer"
                      >
                        {busy ? 'Analyzing document with Dojah...' : 'Submit for verification'}
                      </button>
                    </form>
                  )}
                </div>
              ) : step === 'otp' ? (
                /* PAGE 3: Verify BVN / NIN Phone OTP */
                <form onSubmit={handleOtpSubmit} className="space-y-7">
                  <div>
                    <h2 className="text-2xl font-semibold text-slate-900 tracking-tight">
                      Verify {nigeriaMethod}
                    </h2>
                    <p className="mt-1.5 text-sm text-slate-500">
                      We&apos;ve sent a code to <span className="font-medium text-slate-700">{maskedPhone}</span>
                    </p>
                  </div>

                  <div className="space-y-3">
                    <div className="grid grid-cols-4 gap-3 max-w-[280px] mx-auto">
                      {otpDigits.map((digit, index) => (
                        <input
                          key={index}
                          ref={(el) => {
                            otpRefs.current[index] = el;
                          }}
                          type="text"
                          inputMode="numeric"
                          maxLength={4}
                          aria-label={`Digit ${index + 1}`}
                          value={digit}
                          onChange={(e) => handleOtpChange(index, e.target.value)}
                          onKeyDown={(e) => handleOtpKeyDown(index, e)}
                          className="h-12 sm:h-14 w-full text-center text-xl font-semibold text-slate-900 font-mono-tabular border border-slate-200 rounded-lg focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/20"
                        />
                      ))}
                    </div>

                    <div className="text-center text-xs text-slate-500 pt-1">
                      Didn’t get a code?{' '}
                      <button
                        type="button"
                        disabled={resendCooldown > 0 || busy}
                        onClick={() => void handleResendOtp()}
                        className="underline font-medium text-slate-700 hover:text-slate-900 disabled:opacity-50 cursor-pointer"
                      >
                        {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Click to resend.'}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-3.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-white text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    {busy ? 'Validating code...' : `Verify ${nigeriaMethod} phone number`}
                  </button>
                </form>
              ) : (
                /* PAGES 4 & 5: Biometric Liveness Verification */
                <div className="space-y-5">
                  <div>
                    <h2 className="text-2xl font-semibold text-slate-900 tracking-tight">
                      Biometric Liveness Verification
                    </h2>
                    <p className="mt-1.5 text-sm text-slate-500">
                      Ensure you are in good lighting. Look directly into the camera frame.
                    </p>
                  </div>

                  {/* Camera Oval Framing Box */}
                  <div className="relative rounded-2xl overflow-hidden bg-slate-100 border border-slate-200 aspect-[16/10] w-full flex items-center justify-center">
                    {cameraError ? (
                      <div className="p-6 text-center space-y-3 max-w-sm">
                        <Camera className="w-8 h-8 text-slate-400 mx-auto" />
                        <p className="text-xs sm:text-sm text-slate-600">{cameraError}</p>
                        <button
                          type="button"
                          onClick={() => void startCamera()}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-800 hover:bg-slate-50 cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Retry Camera
                        </button>
                      </div>
                    ) : (
                      <>
                        {capturedSelfieUrl ? (
                          <img
                            src={capturedSelfieUrl}
                            alt="Captured biometric verification frame"
                            className="w-full h-full object-cover scale-x-[-1]"
                          />
                        ) : (
                          <video
                            ref={videoRef}
                            autoPlay
                            playsInline
                            muted
                            className="w-full h-full object-cover scale-x-[-1]"
                          />
                        )}

                        {/* Frosted surround + crisp green circle guide matching Page 4 */}
                        <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                          <div className="w-44 h-44 sm:w-52 sm:h-52 rounded-full border-[3px] border-[#16A34A] shadow-[0_0_0_9999px_rgba(248,250,252,0.72)]" />
                        </div>
                      </>
                    )}
                  </div>

                  <p className="text-xs font-medium text-slate-800 text-center">
                    Position your face inside the oval
                  </p>

                  <button
                    type="button"
                    disabled={busy || Boolean(cameraError) || !cameraReady}
                    onClick={() => void handleTakeShotAndVerify()}
                    className="w-full py-3.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-white text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    {busy ? 'Authenticating with Dojah...' : 'Take shot'}
                  </button>
                </div>
              )}
            </div>

            <div className="h-2" />
          </div>
        </div>
      </div>

      {/* PAGE 7: Identity Approved Success Modal */}
      {approvedModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="identity-approved-title"
        >
          <div className="bg-white rounded-2xl max-w-[440px] w-full overflow-hidden shadow-2xl border border-slate-100">
            <div
              className="relative pt-11 pb-8 px-6 text-center"
              style={{
                backgroundImage:
                  'repeating-conic-gradient(from -10deg at 50% 34%, rgba(241, 245, 249, 0.85) 0deg 14deg, rgba(255, 255, 255, 1) 14deg 30deg)',
              }}
            >
              <div className="w-22 h-22 mx-auto rounded-full bg-gradient-to-b from-[#041322] via-[#0B3B66] to-[#33A7F5] flex items-center justify-center shadow-lg">
                <Check className="w-11 h-11 text-white stroke-[3.5]" />
              </div>

              <h3 id="identity-approved-title" className="mt-6 text-2xl font-semibold text-slate-900">
                Identity Approved
              </h3>
              <p className="mt-2 text-sm text-slate-500 max-w-[300px] mx-auto leading-relaxed">
                Your {approvedIdLabel} and liveness check have been authenticated by the provider.
              </p>
            </div>

            <div className="border-t border-slate-200 p-5 sm:p-6 bg-white">
              <button
                type="button"
                onClick={() => {
                  setApprovedModalOpen(false);
                  if (onContinueToChecklist) {
                    onContinueToChecklist();
                  } else {
                    onSkipToWorkspace();
                  }
                }}
                className="w-full py-3.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-white text-sm font-medium transition-colors cursor-pointer"
              >
                Continue to Setup Checklist
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
