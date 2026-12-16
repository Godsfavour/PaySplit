# Special Notes to Reviewers: PaySplit Nigeria

Welcome to the review package for **PaySplit Nigeria** (`Paysplit`), a production-ready Nigerian salary-splitting and automated disbursement web application.

---

## 1. Quick Access Links

| Resource | URL / Location |
| :--- | :--- |
| **Live Production App (Customer Portal)** | [https://payspliter.vercel.app/](https://payspliter.vercel.app/) |
| **Admin Console** | [https://payspliter.vercel.app/admin](https://payspliter.vercel.app/admin) |
| **GitHub Code Repository** | [https://github.com/Godsfavour/PaySplit](https://github.com/Godsfavour/PaySplit) |
| **Walkthrough Demo Video (3–5 min)** | [Watch on YouTube *(Placeholder — Replace with Final Link)*](https://youtube.com/watch?v=DEMO_VIDEO_PLACEHOLDER) |

---

## 2. Sandbox Testing Quickstart (No Setup Required)

Reviewers can test the complete customer onboarding, KYC verification, and automated salary splitting flow directly using pre-configured sandbox credentials:

1. **Sign Up / Sign In:** Go to [https://payspliter.vercel.app/](https://payspliter.vercel.app/) and create an account or sign in with Google.
2. **Dojah Sandbox KYC Test Data:**
   - **Phone Number:** `09011111111` (select country code `+234`)
   - **Test BVN:** `22222222222` (11 digits)
   - **Test OTP:** `1234` *(PaySplit automatically enables Sandbox Simulated OTP mode when Dojah sandbox SMS credits are zero)*
   - **Biometric Liveness:** Complete the quick webcam selfie capture.
3. **Provision Salary Account:** Once KYC is approved, click **Provision Salary Account** to instantly obtain a dedicated test NGN virtual account number.
4. **Simulate Salary Deposit & Auto-Split:**
   - Copy your dedicated virtual account number.
   - Open Paystack's official test transfer simulator: **[https://demobank.paystackintegrations.com/](https://demobank.paystackintegrations.com/)**
   - Enter your virtual account number and transfer test funds.
   - PaySplit's automated webhook receiver (`/api/providers/paystack/webhook`) and background poller receive `charge.success`, credit your salary account, execute priority-ordered split rules (`P1`, `P2`, `P3`...), post balanced double-entry ledger entries, and update your dashboard in real time.

---

## 3. Core Architectural Highlights

1. **Integer Kobo & Basis Points Precision:** To eliminate floating-point rounding errors inherent in financial calculations, all Naira amounts are stored and computed strictly as integer **Kobo** (`1 NGN = 100 Kobo`), and percentage rules use integer **basis points** (`10% = 1000 bps`).
2. **Priority Waterfall Split Engine:** Incoming deposits flow through active rules in ascending priority order (`P1` first, then `P2`, etc.). Percentage rules compute against the original confirmed salary; fixed rules are strictly guarded so they never partially execute.
3. **Double-Entry Accounting & Idempotency:** Every transaction records balanced debit and credit journal entries (`ledgerEntries`) alongside idempotent reference tracking to prevent duplicate disbursements on webhook retries.
4. **Client-Side Branded PDF Export:** Export statements and individual transaction receipts as professional PDF documents featuring the **Paysplit** top-left logo, bold account owner name, summary metrics, and cleanly bordered tables (`jsPDF`).

---

## 4. Security Architecture & Hardening

PaySplit incorporates defense-in-depth security measures:

- **Login & Session Safeguards:**
  - **Strong Password Policy:** Enforces 8+ characters including uppercase, lowercase, and numeric digits.
  - **Brute-Force Lockout (`POST /api/auth/guard`):** Automatically locks out failed login / password-reset attempts after 5 consecutive failures per IP and hashed email for 15 minutes (`HTTP 429` with `Retry-After`).
  - **Anti-Enumeration Password Resets:** Returns neutral confirmation messages on password reset requests.
  - **Automatic Idle Session Timeout:** Signs out inactive verified sessions automatically after **15 minutes** on `/admin` and **30 minutes** on the customer portal.
- **API & Webhook Hardening:**
  - **Cross-Origin & Rate Protection:** Rejects unauthorized cross-origin mutating requests (`403`) and enforces sliding-window rate limiting.
  - **Strict Input Validation & Token Binding:** Blocks object-injection/type-confusion payloads, seals KYC sessions with AES-256-GCM using cryptographically random keys, and derives provisioning emails strictly from verified ID tokens.
  - **Signed Webhook Verification:** Validates Paystack HMAC-SHA512 signatures against exact raw request bytes.
- **Database & Media Protection:**
  - **Firestore Security Rules (`firestore.rules`):** Enforces owner-scoped read/write isolation, verified user checks (`isVerifiedUser()`), and isolated admin access (`admins/{uid}`).
  - **Safe Avatar Sanitization:** Restricts profile avatar URLs to secure `https:` or raster `PNG`/`JPEG`/`WEBP` data URLs.

---

## 5. Admin Portal Access (`/admin`)

- **URL:** [https://payspliter.vercel.app/admin](https://payspliter.vercel.app/admin)
- **Super Admin Credentials:** Authorized accounts configured in Firestore (`admins/{uid}`) or default bootstrap admin `godsfavourinnocent@gmail.com`.
- **Capabilities:** Monitor platform KPIs, inspect customer virtual accounts, wallets, and split rules, review/override KYC statuses, initiate manual salary pay-ins with Kobo-exact math, and audit timestamped system logs.
