# PaySplit Nigeria

PaySplit is a production-grade, secure Nigerian salary-splitting and automated financial disbursement web application. It enables employees and earners to automatically route incoming salary deposits into purpose-based savings wallets (e.g. Rent, Emergency, Travel) and external Nigerian bank beneficiary accounts according to priority-ordered allocation rules, backed by double-entry ledger accounting and NGN/Kobo precision.

---

## Key Features

1. **Customer Portal & Onboarding KYC:**
   - Secure customer authentication (Email/Password & Google verification).
   - Multi-step onboarding and Identity Verification supporting Nigerian BVN & NIN lookup and International Passport / Driver's License document analysis via **Dojah API**, paired with ML biometric liveness facial matching.
   - Dedicated Nigerian Virtual Account (DVA) provisioning via **Paystack** or assessment adapter.

2. **Automated Salary Splitting & Double-Entry Ledger:**
   - Priority-ordered split rules (Fixed amount or percentage allocations).
   - Atomic transaction execution ensuring balanced double-entry journal entries (`ext_clearing`, `salary_collection`, `wallets`, `beneficiary_settlement`).
   - Idempotent salary pay-ins and webhook reconciliation.

3. **Admin Console:**
   - Comprehensive overview dashboard, user management, KYC review & approval workflows, admin-initiated salary pay-ins, and audit logs.

---

## Architecture & Tech Stack

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Vite, Lucide Icons.
- **Backend / API Server:** Node.js, Express (`server.ts`) with Vite dev middleware.
- **Database & Security:** Firebase Firestore (with Enterprise-grade security rules enforcing The Eight Pillars) & Firebase Auth.
- **Financial & Identity Integrations:** Paystack API & Dojah KYC API.

---

## API Endpoints Reference

| Endpoint | Method | Description | Security |
| :--- | :---: | :--- | :--- |
| `/api/health` | `GET` | Service health and currency precision check | Public |
| `/api/openapi.json` | `GET` | OpenAPI 3.0 specification | Public |
| `/api/providers/dojah/nigeria/initiate` | `POST` | Lookup Nigerian BVN/NIN via Dojah and dispatch SMS OTP | Bearer Token (Auth) |
| `/api/providers/dojah/otp/verify` | `POST` | Validate 6-digit SMS OTP code | Bearer Token (Auth) |
| `/api/providers/dojah/otp/resend` | `POST` | Resend 6-digit SMS OTP code | Bearer Token (Auth) |
| `/api/providers/dojah/document/analyze` | `POST` | Analyze International Passport or Driver's License | Bearer Token (Auth) |
| `/api/providers/dojah/liveness` | `POST` | ML biometric liveness and selfie match verification | Bearer Token (Auth) |
| `/api/providers/paystack/provision-account` | `POST` | Provision dedicated NGN salary collection account | Bearer Token (Auth) |
| `/api/providers/paystack/resolve-account` | `POST` | Resolve Nigerian bank account holder name | Bearer Token (Auth) |
| `/api/providers/paystack/admin-payin` | `POST` | Confirm admin-initiated salary pay-in (Kobo precision) | Admin Bearer Token |
| `/api/providers/paystack/webhook` | `POST` | HMAC-SHA512 verified Paystack webhook receiver | Signature Header |

---

## Dojah Sandbox Testing Guide

To test identity verification (BVN/NIN lookup and OTP) without incurring live billing or when testing in sandbox mode, configure your environment variables or AI Studio Secrets as follows:

### Required Sandbox Environment Variables (`.env` / Secrets)
```env
# Dojah Sandbox Configuration
DOJAH_APP_ID="your_dojah_sandbox_app_id"
DOJAH_SECRET_KEY="your_dojah_sandbox_secret_key"
DOJAH_BASE_URL="https://sandbox.dojah.io"
DOJAH_OTP_SENDER_ID="PaySplit"

# Paystack Sandbox Configuration (Optional)
PAYSTACK_SECRET_KEY="sk_test_..."
PAYSTACK_WEBHOOK_SECRET="your_webhook_secret"
```

### What to Expect During Sandbox Testing
1. **BVN / NIN Lookup:** 
   - Enter your 11-digit BVN or NIN in the Onboarding KYC view.
   - The backend securely calls `https://sandbox.dojah.io/api/v1/kyc/bvn/full` (or NIN) using your sandbox credentials.
2. **SMS OTP Delivery & Low-Balance Fallback:**
   - In Dojah Sandbox, SMS messaging credits default to zero, which can trigger a Dojah `"your balance is low"` or insufficient credit response.
   - **Built-in Resilience:** PaySplit's backend automatically detects Dojah sandbox low-balance/credit restrictions and seamlessly activates **Sandbox Simulated OTP Mode**. 
   - You can enter any 6-digit verification code (e.g., `123456`) to pass the OTP screen instantly.
3. **Biometric Liveness & Facial Match:**
   - Position your face inside the oval and capture your live selfie. The browser captures a secure JPEG base64 frame and authenticates against Dojah's ML liveness and facial verification endpoints.
4. **Account Provisioning & Splitting:**
   - Upon successful verification, provision your dedicated salary account (backed by Paystack test DVA or the PaySplit assessment adapter) and test automated salary splits.

---

## Local Development & Setup

1. **Install Dependencies:**
   ```bash
   npm install
   ```
2. **Run Development Server:**
   ```bash
   npm run dev
   ```
3. **Run Tests:**
   ```bash
   npm test
   ```
4. **Build for Production:**
   ```bash
   npm run build
   ```
