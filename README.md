# PaySplit Nigeria

**PaySplit** is a Nigerian salary-splitting and automated disbursement web application. Once an employee's salary arrives in their dedicated Nigerian virtual account, PaySplit automatically partitions the funds into purpose-based savings wallets (such as Rent, Emergency, and Travel) and external Nigerian bank beneficiaries using priority-ordered rules, double-entry ledger accounting, and exact NGN/Kobo precision.

---

## Project Deliverables & Links

| Deliverable | Link |
| :--- | :--- |
| **Live App (Customer Portal)** | https://payspliter.vercel.app/ |
| **Admin Console** | https://payspliter.vercel.app/admin |
| **Code Repository** | https://github.com/Godsfavour/PaySplit |
| **Walkthrough Demo Video (3–5 min)** | [Watch Product Walkthrough *(Placeholder — Replace with Final Link)*](https://drive.google.com/file/d/1-W9aUUa3H9URBh_6lXNi1dtoJnwUM3aZ/view?usp=drivesdk9) |

---

## Step-by-Step User Guide (Sandbox Mode)

Follow these steps to test the full customer journey from onboarding to automated salary splitting on **https://payspliter.vercel.app/**:

### 1. Create an Account & Complete Identity Verification (Dojah Sandbox)
1. Click **Get Started** on the homepage and sign up with Email/Password or Google.
2. During onboarding, enter **Profile Basics** using the Dojah sandbox test phone number:
   - **Phone Number:** `09011111111` (select Nigeria `+234`)
3. On **ID Verification**, select **BVN** and enter the 11-digit Dojah sandbox BVN:
   - **Test BVN:** `22222222222`
4. On the **OTP Verification** screen, enter the 4-digit test code:
   - **Test OTP:** `1234` *(PaySplit automatically enables Sandbox Simulated OTP mode when Dojah sandbox SMS credits are zero).*
5. Complete the **Biometric Liveness** step by capturing a quick selfie with your webcam.

**KYC Step-by-Step Screenshots:**

- **BVN Verification:**
  ![BVN Verification](src/assets/images/bvn.png)

- **BVN OTP Verification:**
  ![BVN OTP](src/assets/images/bvn_otp.png)

- **OTP Verification:**
  ![OTP Verification](src/assets/images/otp.png)

- **Biometric Liveness Check:**
  ![Liveness Check](src/assets/images/liveness_check.png)


### 2. Provision Your Dedicated Salary Account
- After KYC approval, click **Provision Salary Account** (or follow the setup checklist).
- In Paystack Test Mode (`sk_test_...`), PaySplit automatically provisions a dedicated virtual account on Paystack's `test-bank` so you receive a valid test account number immediately.

### 3. Create Savings Wallets, Beneficiaries & Split Rules
1. Open the **Destination** tab to create savings **Wallets** (e.g., *Rent Reserve*, *Emergency Fund*) and add external **Beneficiaries** using the searchable Nigerian bank list (including GTBank, Access, Zenith, Moniepoint, PalmPay, OPay, Kuda, and more).
2. Open **Split Rules** and create priority-ordered rules (`P1`, `P2`, `P3`...) using either **Fixed Amount (NGN)** or **Percentage (%)** allocations.

![PaySplit Wallets and Split Rules](src/assets/images/splitrules.png)

### 4. Fund the Account in Sandbox & Watch the Auto-Split
1. Copy your PaySplit Dedicated Virtual Account number from the dashboard.
2. Open Paystack's test transfer simulator: **https://demobank.paystackintegrations.com/**
3. Enter your virtual account number and send a test NGN transfer.
4. Paystack sends a `charge.success` webhook to PaySplit and PaySplit automatically syncs settled deposits in the background, credits your salary account, executes your active split rules in priority order, posts balanced double-entry ledger entries, and updates your dashboard.

![PaySplit Customer Dashboard](src/assets/images/user_dashboard.png)

### 5. Export Branded PDF Statements & Receipts
- Click **Export** on the Dashboard or **Export Statement PDF** under **Transactions** to download a formatted PDF statement featuring the **Paysplit** top-left logo, bold account owner name, summary metrics, and bordered transaction tables.
- Click any transaction row to export an individual **Transaction Receipt PDF** including the split execution breakdown.

---

## Admin Dashboard Guide (`/admin`)

The isolated admin portal lives at **https://payspliter.vercel.app/admin** *(accessible only to authorized admin accounts configured in Firestore `admins/{uid}`)*.

![PaySplit Admin Console](src/assets/images/admin.png)

**What Administrators Can Do:**
- **Platform Overview & KPIs:** Monitor total enrolled employees, KYC verification rates, pending identity reviews, and total salary volume disbursed.
- **Manage Users & Deep Inspection:** Search or filter customers (`All`, `Verified`, `Unverified`), inspect any customer's virtual account, wallets, beneficiaries, split rules, and transactions, and remove invalid beneficiary entries if needed.
- **KYC Review & Manual Override:** Approve, reject, or request re-verification on customer KYC records.
- **Admin-Initiated Salary Pay-In:** Credit a verified salary deposit for an employee directly from the admin panel (with Kobo-exact math) and trigger their automated split execution.
- **Salary Ledger & Audit Logs:** Inspect all platform salary payments alongside a timestamped audit trail of every administrative action.

---

## Going Live (Switching from Sandbox to Production)

PaySplit is built so **no code changes are required** when moving from sandbox to live operations—simply swap your sandbox environment variables in Vercel/hosting settings:
1. Replace `PAYSTACK_SECRET_KEY` (`sk_test_...`) with your live key (`sk_live_...`) and configure your live webhook URL: `https://payspliter.vercel.app/api/providers/paystack/webhook`.
2. Set `DOJAH_BASE_URL` to `https://api.dojah.io` and replace `DOJAH_APP_ID` and `DOJAH_SECRET_KEY` with your live, funded Dojah credentials.

---

## Approach & Architecture Overview

1. **Zero Floating-Point Rounding Errors (Integer Kobo Engine):** Every Naira amount is stored and calculated strictly as integer **Kobo** (`1 NGN = 100 Kobo`), and percentage rules use integer **basis points** (`10% = 1000 bps`).
2. **Priority Waterfall Execution:** Incoming deposits run through active split rules from highest priority (`P1`) downward. If remaining funds cannot satisfy a rule, it is cleanly skipped or capped without failing the batch.
3. **Double-Entry Accounting & Idempotency:** Every deposit, wallet allocation, payout, and reversal records balanced debit/credit journal entries with idempotency keys to prevent duplicate payouts from webhook retries.
4. **Server-Side Secret Isolation:** All Paystack and Dojah API keys stay on the backend (`/api/providers/...`); the browser authenticates API requests using short-lived Firebase ID tokens.

---

## Security Architecture & Hardening

PaySplit includes defense-in-depth protections across authentication, API routes, database rules, and client rendering:

- **Login & Session Security:**
  - **Strong Password Policy:** Enforces at least 8 characters including uppercase, lowercase, and numeric characters during registration and password updates.
  - **Brute-Force Lockout (`POST /api/auth/guard`):** Automatically locks out repeated failed login or password-reset attempts after 5 consecutive failures for 15 minutes (`HTTP 429` with `Retry-After`).
  - **Anti-Enumeration Password Resets:** Returns neutral confirmation messages on forgot-password requests so attackers cannot probe registered email addresses.
  - **Automatic Idle Session Timeout:** Signs out inactive verified sessions automatically after **15 minutes** on `/admin` and **30 minutes** on the customer dashboard.
  - **Email Verification Gate:** Blocks dashboard access, Firestore queries, and backend API requests until the user's email address is verified.
- **API, Webhook & Transport Hardening:**
  - **Cross-Origin & Rate Protection:** Rejects cross-origin `POST`/`PUT`/`PATCH`/`DELETE` requests (`403`) on `/api/*` (excluding signed Paystack webhooks) and enforces bounded sliding-window rate limiting.
  - **Strict Input & Token Binding:** Validates request payload types to block object/type-confusion injection, seals temporary KYC verification sessions with AES-256-GCM using cryptographically random keys, and derives virtual account provisioning emails authoritatively from the verified Firebase ID token.
  - **Hardened HTTP Headers:** Disables `x-powered-by` and sets `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, HSTS, and `Cache-Control: no-store` on API responses.
  - **Signed Webhook Verification:** Validates Paystack `charge.success` webhooks via timing-safe HMAC-SHA512 verification against exact raw request bytes and enforces NGN currency validation.
- **Database & Client Rendering Protection:**
  - **Strict Firestore Security Rules (`firestore.rules`):** Enforces verified-owner access on customer records, isolated admin access (`admins/{uid}`), immutable double-entry ledger entries and audit logs, and default-deny on unmatched paths.
  - **Safe Media Rendering:** Validates and sanitizes profile avatar URLs across both Firestore rules and UI components, allowing only `https:` URLs or raster `PNG`/`JPEG`/`WEBP` data URLs.

---

## Tool-Choice Writeup (Why Each Tool Was Chosen)

| Layer | Choice | Why We Chose It |
| :--- | :--- | :--- |
| **Language & Frontend** | **React 19 + TypeScript + Vite** | Fast single-page UI with strict type safety so currency math, API payloads, and split rules are validated at compile time. |
| **Styling** | **Tailwind CSS v4 + Lucide Icons** | Rapidly builds clean, responsive desktop/mobile financial interfaces with consistent spacing and crisp iconography. |
| **Backend API** | **Node.js + Express (`serverApp.ts`)** | Lightweight server that runs identically in local dev (`server.ts`) and as a single serverless function on Vercel (`serverVercel.ts`). |
| **Auth & Database** | **Firebase Auth + Cloud Firestore** | Instant Email/Google authentication, real-time workspace updates, and strict database security rules enforcing user isolation and admin access control. |
| **Payments & Virtual Accounts** | **Paystack API + Paystack Demo Bank** | Native Nigerian NGN virtual account provisioning (DVA), bank account name resolution, webhook verification, and free sandbox testing via `demobank.paystackintegrations.com`. |
| **Identity Verification (KYC)** | **Dojah API (Live & Sandbox)** | Built specifically for Nigerian BVN/NIN verification, SMS OTP, international ID analysis, and selfie liveness checks. |
| **PDF Statements & Receipts** | **jsPDF** | Generates crisp, client-side PDF documents with top-left branding, bold owner details, and properly bordered tables without needing a heavy backend PDF service. |
| **Hosting & Version Control** | **GitHub + Vercel** | Free, reliable hosting with automatic HTTPS deployments directly from GitHub pushes and built-in environment variable management. |

---

## Local Setup & How to Run

1. **Clone & Install Dependencies**
   ```bash
   git clone https://github.com/Godsfavour/PaySplit.git
   cd PaySplit
   npm install
   ```
2. **Configure Environment Variables**
   Copy `.env.example` to `.env` and add your Paystack (`sk_test_...` or `sk_live_...`) and Dojah (`DOJAH_APP_ID`, `DOJAH_SECRET_KEY`, `DOJAH_BASE_URL`) keys.
3. **Run in Development**
   ```bash
   npm run dev
   ```
   Opens the full-stack Vite + Express app on `http://localhost:3000`.
4. **Run Tests, Type Check & Production Build**
   ```bash
   npm test
   npm run lint
   npm run build
   ```
