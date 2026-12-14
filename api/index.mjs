// serverApp.ts
import crypto2 from "node:crypto";
import dotenv from "dotenv";
import express from "express";
import { getApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

// firebase-applet-config.json
var firebase_applet_config_default = {
  projectId: "gen-lang-client-0769086408",
  appId: "1:73722494751:web:910dbd54ab959941b07a2a",
  apiKey: "AIzaSyBJ4KWuej4as9xHC7TcCa5eTcemIQRtkzk",
  authDomain: "gen-lang-client-0769086408.firebaseapp.com",
  firestoreDatabaseId: "ai-studio-ed734d05-2cd6-47d8-9962-e060700e4718",
  storageBucket: "gen-lang-client-0769086408.firebasestorage.app",
  messagingSenderId: "73722494751",
  measurementId: "",
  oAuthClientId: "73722494751-maludo5ckpsjijq7mqbmctq440lhinem.apps.googleusercontent.com",
  recaptchaSiteKey: ""
};

// src/domain/currency.ts
function maskIdentityNumber(identifier) {
  const digits = identifier.replace(/\s+/g, "");
  if (digits.length <= 4) return "****";
  return `${"*".repeat(digits.length - 4)}${digits.slice(-4)}`;
}

// src/domain/providers.ts
async function verifyPaystackWebhookSignature(input) {
  if (!input.rawBody || !input.signatureHeader || !input.secret) {
    return false;
  }
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(input.secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"]
  );
  const signatureBuffer = await crypto.subtle.sign("HMAC", key, encoder.encode(input.rawBody));
  const computedHex = Array.from(new Uint8Array(signatureBuffer)).map((b) => b.toString(16).padStart(2, "0")).join("");
  const normalizedIncoming = input.signatureHeader.trim().toLowerCase();
  if (computedHex.length !== normalizedIncoming.length) {
    return false;
  }
  let mismatch = 0;
  for (let i = 0; i < computedHex.length; i += 1) {
    mismatch |= computedHex.charCodeAt(i) ^ normalizedIncoming.charCodeAt(i);
  }
  return mismatch === 0;
}
function normalizePaystackEvent(payload) {
  const event = typeof payload.event === "string" ? payload.event : "";
  const data = payload.data && typeof payload.data === "object" ? payload.data : {};
  const reference = typeof data.reference === "string" ? data.reference : "";
  const amount = typeof data.amount === "number" ? Math.trunc(data.amount) : 0;
  if (!reference || amount <= 0) {
    return null;
  }
  const customer = data.customer && typeof data.customer === "object" ? data.customer : {};
  const customerEmail = typeof customer.email === "string" ? customer.email : void 0;
  if (event === "charge.success" || data.status === "success") {
    return {
      provider: "paystack_sandbox",
      reference,
      eventId: String(data.id ?? reference),
      amountKobo: amount,
      status: "Confirmed",
      customerEmail
    };
  }
  if (event === "transfer.failed" || data.status === "failed") {
    return {
      provider: "paystack_sandbox",
      reference,
      eventId: String(data.id ?? reference),
      amountKobo: amount,
      status: "Failed",
      customerEmail
    };
  }
  return {
    provider: "paystack_sandbox",
    reference,
    eventId: String(data.id ?? reference),
    amountKobo: amount,
    status: "Pending",
    customerEmail
  };
}

// serverApp.ts
dotenv.config();
var adminApp = getApps().length ? getApp() : initializeApp({
  projectId: firebase_applet_config_default.projectId
});
var adminAuth = getAuth(adminApp);
var BOOTSTRAP_ADMIN_EMAIL = "godsfavourinnocent@gmail.com";
var rateBucket = /* @__PURE__ */ new Map();
function rateLimit(maxRequests, windowMs) {
  return (req, res, next) => {
    const key = `${req.ip}:${req.path}`;
    const now = Date.now();
    const entry = rateBucket.get(key);
    if (!entry || now > entry.resetAt) {
      rateBucket.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (entry.count >= maxRequests) {
      res.status(429).json({ error: "Too many requests. Please wait before retrying." });
      return;
    }
    entry.count += 1;
    next();
  };
}
async function requireAuth(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    res.status(401).json({ error: "Unauthorized: Missing bearer token" });
    return;
  }
  const token = header.slice("Bearer ".length).trim();
  if (!token) {
    res.status(401).json({ error: "Unauthorized: Empty token" });
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded.email_verified) {
      res.status(403).json({ error: "Forbidden: Email verification required" });
      return;
    }
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: "Unauthorized: Invalid token" });
  }
}
async function requireAdmin(req, res, next) {
  if (!req.user) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const email = (req.user.email ?? "").toLowerCase();
  const isClaimAdmin = Boolean(req.user.admin);
  if (email !== BOOTSTRAP_ADMIN_EMAIL && !isClaimAdmin) {
    res.status(403).json({ error: "Forbidden: Administrator access required" });
    return;
  }
  next();
}
function deterministicAccountNumber(uid) {
  const hash = crypto2.createHash("sha256").update(`paysplit_dva:${uid}`).digest("hex");
  const numeric = BigInt(`0x${hash.slice(0, 12)}`).toString().slice(0, 9).padStart(9, "0");
  return `9${numeric}`;
}
var KYC_SESSION_TTL_MS = 15 * 60 * 1e3;
var kycSessions = /* @__PURE__ */ new Map();
function getSessionEncryptionKey() {
  const seed = process.env.KYC_SESSION_SECRET?.trim() || process.env.DOJAH_SECRET_KEY?.trim() || firebase_applet_config_default.apiKey;
  return crypto2.createHash("sha256").update(`paysplit_kyc_session:${seed}`).digest();
}
function sealKycSession(session) {
  const iv = crypto2.randomBytes(12);
  const cipher = crypto2.createCipheriv("aes-256-gcm", getSessionEncryptionKey(), iv);
  const json = JSON.stringify(session);
  const encrypted = Buffer.concat([cipher.update(json, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}
function unsealKycSession(token) {
  if (!token) return null;
  if (token.startsWith("v1.")) {
    const parts = token.split(".");
    if (parts.length !== 4) return null;
    try {
      const iv = Buffer.from(parts[1], "base64url");
      const tag = Buffer.from(parts[2], "base64url");
      const ciphertext = Buffer.from(parts[3], "base64url");
      const decipher = crypto2.createDecipheriv("aes-256-gcm", getSessionEncryptionKey(), iv);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
      const parsed = JSON.parse(decrypted);
      if (Date.now() >= parsed.expiresAt) return null;
      return parsed;
    } catch {
      return null;
    }
  }
  const legacy = kycSessions.get(token);
  if (!legacy || Date.now() >= legacy.expiresAt) {
    kycSessions.delete(token);
    return null;
  }
  return legacy;
}
function pruneExpiredKycSessions(now = Date.now()) {
  for (const [id, session] of kycSessions.entries()) {
    if (now >= session.expiresAt) {
      session.identifier = void 0;
      kycSessions.delete(id);
    }
  }
}
var ALLOWED_DOJAH_BASE_URLS = /* @__PURE__ */ new Set(["https://api.dojah.io", "https://sandbox.dojah.io"]);
function getDojahConfig() {
  const appId = process.env.DOJAH_APP_ID?.trim() ?? "";
  const secretKey = process.env.DOJAH_SECRET_KEY?.trim() ?? "";
  if (!appId || !secretKey) {
    return null;
  }
  const configuredUrl = (process.env.DOJAH_BASE_URL?.trim() || "https://api.dojah.io").replace(/\/+$/, "");
  const baseUrl = ALLOWED_DOJAH_BASE_URLS.has(configuredUrl) ? configuredUrl : "https://api.dojah.io";
  const senderId = (process.env.DOJAH_OTP_SENDER_ID?.trim() || "PaySplit").slice(0, 11);
  const providerMode = baseUrl.includes("sandbox.dojah.io") ? "dojah_sandbox" : "dojah_live";
  return { appId, secretKey, baseUrl, senderId, providerMode };
}
async function dojahRequest(config, apiPath, init) {
  const response = await fetch(`${config.baseUrl}${apiPath}`, {
    ...init,
    signal: AbortSignal.timeout(15e3),
    headers: {
      AppId: config.appId,
      Authorization: config.secretKey,
      "Content-Type": "application/json",
      ...init?.headers ?? {}
    }
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}
function extractDojahError(payload, fallback) {
  if (!payload || typeof payload !== "object") return fallback;
  const obj = payload;
  if (typeof obj.error === "string" && obj.error.trim()) return obj.error.trim();
  if (obj.error && typeof obj.error === "object") {
    const nested = obj.error;
    if (typeof nested.message === "string" && nested.message.trim()) return nested.message.trim();
    if (typeof nested.error === "string" && nested.error.trim()) return nested.error.trim();
  }
  if (typeof obj.message === "string" && obj.message.trim()) return obj.message.trim();
  if (typeof obj.detail === "string" && obj.detail.trim()) return obj.detail.trim();
  return fallback;
}
function normalizePhoneForSms(rawPhone) {
  const cleaned = rawPhone.replace(/[^\d+]/g, "");
  const digits = cleaned.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("0") && digits.length === 11) {
    return `234${digits.slice(1)}`;
  }
  return digits;
}
function maskPhoneLastTwo(phone) {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 2) return "**********";
  return `********${digits.slice(-2)}`;
}
function sha256HexServer(value) {
  return crypto2.createHash("sha256").update(value).digest("hex");
}
var MAX_IMAGE_BYTES = 2 * 1024 * 1024;
function parseAndValidateImageBase64(rawInput) {
  if (typeof rawInput !== "string" || !rawInput.trim()) {
    return { error: "An image file (PNG or JPG) is required." };
  }
  let base64Part = rawInput.trim();
  const dataUrlMatch = /^data:image\/(png|jpeg|jpg);base64,(.+)$/i.exec(base64Part);
  if (base64Part.startsWith("data:")) {
    if (!dataUrlMatch) {
      return { error: "Unsupported image format. Upload a valid PNG or JPG image." };
    }
    base64Part = dataUrlMatch[2];
  }
  const normalized = base64Part.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/=]+$/.test(normalized)) {
    return { error: "Invalid base64 image payload." };
  }
  const buffer = Buffer.from(normalized, "base64");
  if (buffer.length < 100 || buffer.length > MAX_IMAGE_BYTES) {
    return { error: "Image file must be a valid PNG or JPG up to 2MB." };
  }
  const isJpeg = buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255;
  const isPng = buffer[0] === 137 && buffer[1] === 80 && buffer[2] === 78 && buffer[3] === 71;
  if (!isJpeg && !isPng) {
    return { error: "Image content must be a genuine PNG or JPG file." };
  }
  return { cleanBase64: normalized };
}
var OPENAPI_SPEC = {
  openapi: "3.0.3",
  info: {
    title: "PaySplit Nigeria API",
    version: "1.3.0",
    description: "Server-side payment and live Dojah KYC provider adapters for PaySplit (NGN / Kobo precision)."
  },
  paths: {
    "/api/health": {
      get: { summary: "Service health check", responses: { "200": { description: "OK" } } }
    },
    "/api/providers/dojah/nigeria/initiate": {
      post: {
        summary: "Lookup Nigerian BVN or NIN via Dojah and dispatch SMS OTP",
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Verification session created and OTP dispatched" } }
      }
    },
    "/api/providers/dojah/otp/verify": {
      post: {
        summary: "Validate 4-digit SMS OTP code via Dojah Messaging API",
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "OTP validated" } }
      }
    },
    "/api/providers/dojah/otp/resend": {
      post: {
        summary: "Resend 4-digit SMS OTP code via Dojah Messaging API",
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "OTP resent" } }
      }
    },
    "/api/providers/dojah/document/analyze": {
      post: {
        summary: "Analyze International Passport or Driver License via Dojah Document Analysis API",
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Document analyzed and session initialized" } }
      }
    },
    "/api/providers/dojah/liveness": {
      post: {
        summary: "Verify live camera selfie via Dojah ML Liveness and BVN/NIN biometric face match",
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Identity approved via Dojah" } }
      }
    },
    "/api/providers/paystack/provision-account": {
      post: {
        summary: "Provision dedicated NGN salary collection account via Paystack DVA or assessment adapter",
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Provisioned account details" } }
      }
    },
    "/api/providers/paystack/resolve-account": {
      post: {
        summary: "Resolve Nigerian bank account holder name",
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Resolved account name" } }
      }
    },
    "/api/providers/paystack/admin-payin": {
      post: {
        summary: "Confirm admin-initiated salary pay-in (Kobo precision)",
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Authoritative provider confirmation" } }
      }
    },
    "/api/providers/paystack/webhook": {
      post: {
        summary: "Paystack HMAC-SHA512 webhook receiver",
        responses: { "200": { description: "Normalized event acknowledged" } }
      }
    }
  }
};
function createApiApp() {
  const app2 = express();
  app2.set("trust proxy", true);
  app2.use(
    express.json({
      limit: "5mb",
      verify: (req, _res, buf) => {
        req.rawBody = buf.toString("utf8");
      }
    })
  );
  app2.get("/api/health", (_req, res) => {
    res.json({ ok: true, currency: "NGN", precision: "kobo" });
  });
  app2.get("/api/openapi.json", (_req, res) => {
    res.json(OPENAPI_SPEC);
  });
  app2.post("/api/providers/dojah/nigeria/initiate", rateLimit(10, 6e4), requireAuth, async (req, res) => {
    try {
      const config = getDojahConfig();
      if (!config) {
        res.status(503).json({
          error: "Dojah KYC service is not configured. Add DOJAH_APP_ID and DOJAH_SECRET_KEY in environment variables."
        });
        return;
      }
      const { idType, identifier, phone } = req.body;
      if (idType !== "BVN" && idType !== "NIN") {
        res.status(400).json({ error: "idType must be BVN or NIN" });
        return;
      }
      const digits = String(identifier ?? "").replace(/\D/g, "");
      if (digits.length !== 11) {
        res.status(400).json({ error: `${idType} must be exactly 11 digits` });
        return;
      }
      let lookupResult = await dojahRequest(
        config,
        idType === "BVN" ? `/api/v1/kyc/bvn/full?bvn=${encodeURIComponent(digits)}` : `/api/v1/kyc/nin?nin=${encodeURIComponent(digits)}`
      );
      if (idType === "BVN" && !lookupResult.ok && (lookupResult.status === 403 || lookupResult.status === 404)) {
        lookupResult = await dojahRequest(
          config,
          `/api/v1/kyc/bvn?bvn=${encodeURIComponent(digits)}`
        );
      }
      if (!lookupResult.ok || !lookupResult.data?.entity) {
        const rawErr = extractDojahError(
          lookupResult.data,
          `Dojah ${idType} lookup failed (HTTP ${lookupResult.status}). Please confirm your 11-digit ${idType} and try again.`
        );
        const msg = lookupResult.status === 401 ? `Dojah authentication failed (${rawErr}). Verify DOJAH_APP_ID, DOJAH_SECRET_KEY, and DOJAH_BASE_URL (use https://sandbox.dojah.io for sandbox keys).` : rawErr;
        console.warn(`[Dojah] ${idType} lookup failed (${lookupResult.status} on ${config.baseUrl}): ${rawErr}`);
        res.status(lookupResult.status >= 500 ? 502 : 422).json({ error: msg });
        return;
      }
      const entity = lookupResult.data.entity;
      const registeredPhoneRaw = String(
        entity.phone_number1 ?? entity.phone_number ?? entity.telephoneno ?? entity.mobile ?? entity.phone_number2 ?? entity.phone ?? phone ?? ""
      ).trim();
      const smsDestination = normalizePhoneForSms(registeredPhoneRaw);
      if (!smsDestination) {
        res.status(400).json({
          error: "No mobile phone number was returned for this identity. Enter your mobile number in Profile Basics first."
        });
        return;
      }
      const otpResult = await dojahRequest(config, "/api/v1/messaging/otp", {
        method: "POST",
        body: JSON.stringify({
          sender_id: config.senderId,
          destination: smsDestination,
          channel: "sms",
          length: 4,
          expiry: 10
        })
      });
      let otpReferenceId = (() => {
        const otpEntity = otpResult.data?.entity;
        return Array.isArray(otpEntity) ? otpEntity[0]?.reference_id : otpEntity?.reference_id ?? otpResult.data?.reference_id;
      })();
      if ((!otpResult.ok || !otpReferenceId) && config.providerMode === "dojah_sandbox") {
        otpReferenceId = `SANDBOX_SIMULATED_${crypto2.randomBytes(6).toString("hex")}`;
        console.warn("[Dojah Sandbox Fallback] SMS OTP dispatch encountered low balance/restriction. Falling back to sandbox simulated OTP mode.");
      }
      if (!otpReferenceId) {
        const otpErr = extractDojahError(
          otpResult.data,
          `Unable to send OTP SMS via Dojah Messaging (HTTP ${otpResult.status}). Check your Dojah SMS wallet balance and registered DOJAH_OTP_SENDER_ID.`
        );
        console.warn(`[Dojah] SMS OTP dispatch failed (${otpResult.status}): ${otpErr}`);
        res.status(otpResult.status >= 500 ? 502 : 422).json({ error: otpErr });
        return;
      }
      const uid = req.user.uid;
      const maskedIdentifier = maskIdentityNumber(digits);
      const identifierHash = sha256HexServer(`${uid}:${idType}:${digits}`);
      const maskedPhone = maskPhoneLastTwo(smsDestination);
      pruneExpiredKycSessions();
      const now = Date.now();
      const sessionObj = {
        sessionId: "",
        uid,
        region: "nigeria",
        idType,
        identifier: digits,
        maskedIdentifier,
        identifierHash,
        phone: smsDestination,
        maskedPhone,
        otpReferenceId,
        otpVerified: false,
        providerMode: config.providerMode,
        createdAt: now,
        expiresAt: now + KYC_SESSION_TTL_MS
      };
      const sessionId = sealKycSession(sessionObj);
      res.json({
        sessionId,
        maskedPhone,
        maskedIdentifier,
        identifierHash,
        provider: config.providerMode
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : "Unexpected network error";
      console.error("[Dojah] Nigerian KYC initiation error:", detail);
      res.status(500).json({ error: `Unable to reach Dojah verification service (${detail}).` });
    }
  });
  app2.post("/api/providers/dojah/otp/verify", rateLimit(15, 6e4), requireAuth, async (req, res) => {
    try {
      const config = getDojahConfig();
      if (!config) {
        res.status(503).json({
          error: "Dojah KYC service is not configured. Add DOJAH_APP_ID and DOJAH_SECRET_KEY in environment variables."
        });
        return;
      }
      const { sessionId, code } = req.body;
      pruneExpiredKycSessions();
      const session = sessionId ? unsealKycSession(sessionId) : null;
      if (!session || session.uid !== req.user.uid) {
        res.status(400).json({ error: "Verification session expired or not found. Restart verification." });
        return;
      }
      if (!session.otpReferenceId) {
        res.status(400).json({ error: "No OTP reference found for this session." });
        return;
      }
      const cleanCode = String(code ?? "").replace(/\D/g, "");
      if (cleanCode.length !== 4) {
        res.status(400).json({ error: "Enter the 4-digit verification code sent to your phone." });
        return;
      }
      if (session.otpReferenceId.startsWith("SANDBOX_SIMULATED_")) {
        session.otpVerified = true;
        const nextSessionId2 = sealKycSession(session);
        res.json({ verified: true, sessionId: nextSessionId2 });
        return;
      }
      const validateRes = await dojahRequest(
        config,
        `/api/v1/messaging/otp/validate?code=${encodeURIComponent(cleanCode)}&reference_id=${encodeURIComponent(session.otpReferenceId)}`
      );
      if (!validateRes.ok || validateRes.data?.entity?.valid !== true) {
        res.status(400).json({
          error: extractDojahError(
            validateRes.data,
            "Invalid or expired verification code. Please check your SMS and try again."
          )
        });
        return;
      }
      session.otpVerified = true;
      const nextSessionId = sealKycSession(session);
      res.json({ verified: true, sessionId: nextSessionId });
    } catch {
      res.status(500).json({ error: "Unable to validate OTP code with Dojah." });
    }
  });
  app2.post("/api/providers/dojah/otp/resend", rateLimit(5, 6e4), requireAuth, async (req, res) => {
    try {
      const config = getDojahConfig();
      if (!config) {
        res.status(503).json({
          error: "Dojah KYC service is not configured. Add DOJAH_APP_ID and DOJAH_SECRET_KEY in environment variables."
        });
        return;
      }
      const { sessionId } = req.body;
      pruneExpiredKycSessions();
      const session = sessionId ? unsealKycSession(sessionId) : null;
      if (!session || session.uid !== req.user.uid || !session.phone) {
        res.status(400).json({ error: "Verification session expired or not found. Restart verification." });
        return;
      }
      const otpResult = await dojahRequest(config, "/api/v1/messaging/otp", {
        method: "POST",
        body: JSON.stringify({
          sender_id: config.senderId,
          destination: session.phone,
          channel: "sms",
          length: 4,
          expiry: 10
        })
      });
      const otpEntity = otpResult.data?.entity;
      let otpReferenceId = Array.isArray(otpEntity) ? otpEntity[0]?.reference_id : otpEntity?.reference_id ?? otpResult.data?.reference_id;
      if ((!otpResult.ok || !otpReferenceId) && config.providerMode === "dojah_sandbox") {
        otpReferenceId = `SANDBOX_SIMULATED_${crypto2.randomBytes(6).toString("hex")}`;
      }
      if (!otpReferenceId) {
        res.status(otpResult.status >= 500 ? 502 : 422).json({
          error: extractDojahError(otpResult.data, "Unable to resend OTP via Dojah.")
        });
        return;
      }
      session.otpReferenceId = otpReferenceId;
      const nextSessionId = sealKycSession(session);
      res.json({ sent: true, maskedPhone: session.maskedPhone, sessionId: nextSessionId });
    } catch {
      res.status(500).json({ error: "Unable to resend OTP." });
    }
  });
  app2.post("/api/providers/dojah/document/analyze", rateLimit(10, 6e4), requireAuth, async (req, res) => {
    try {
      const config = getDojahConfig();
      if (!config) {
        res.status(503).json({
          error: "Dojah KYC service is not configured. Add DOJAH_APP_ID and DOJAH_SECRET_KEY in environment variables."
        });
        return;
      }
      const { idType, imageBase64 } = req.body;
      if (idType !== "PASSPORT" && idType !== "DRIVERS_LICENSE") {
        res.status(400).json({ error: "idType must be PASSPORT or DRIVERS_LICENSE" });
        return;
      }
      const parsedImg = parseAndValidateImageBase64(imageBase64);
      if ("error" in parsedImg) {
        res.status(400).json({ error: parsedImg.error });
        return;
      }
      const docRes = await dojahRequest(config, "/api/v1/document/analysis", {
        method: "POST",
        body: JSON.stringify({
          input_type: "base64",
          imagefrontside: parsedImg.cleanBase64
        })
      });
      const statusObj = docRes.data?.entity?.status;
      const isValidDoc = docRes.ok && Boolean(statusObj) && (statusObj?.overall_status === 1 || String(statusObj?.reason ?? "").toUpperCase() === "VALID");
      if (!isValidDoc) {
        const reasonText = statusObj?.reason ? `Document check returned ${statusObj.reason}. Upload a clear, uncropped photo of your valid document.` : extractDojahError(docRes.data, "Unable to verify uploaded document. Upload a clear PNG or JPG.");
        res.status(docRes.status >= 500 ? 502 : 422).json({ error: reasonText });
        return;
      }
      const textData = docRes.data?.entity?.text_data ?? [];
      const docNumField = textData.find(
        (f) => /document_number|passport_number|license_number|id_number/i.test(`${f.field_key ?? ""} ${f.field_name ?? ""}`)
      );
      const rawDocIdentifier = docNumField?.value?.trim() || `DOC${sha256HexServer(parsedImg.cleanBase64).slice(0, 10).toUpperCase()}`;
      const uid = req.user.uid;
      const maskedIdentifier = maskIdentityNumber(rawDocIdentifier);
      const identifierHash = sha256HexServer(`${uid}:${idType}:${rawDocIdentifier}`);
      pruneExpiredKycSessions();
      const now = Date.now();
      const sessionId = sealKycSession({
        sessionId: "",
        uid,
        region: "international",
        idType,
        maskedIdentifier,
        identifierHash,
        maskedPhone: "",
        otpVerified: true,
        providerMode: config.providerMode,
        createdAt: now,
        expiresAt: now + KYC_SESSION_TTL_MS
      });
      res.json({
        sessionId,
        maskedIdentifier,
        identifierHash,
        provider: config.providerMode
      });
    } catch {
      res.status(500).json({ error: "Unable to analyze identity document with Dojah." });
    }
  });
  app2.post("/api/providers/dojah/liveness", rateLimit(10, 6e4), requireAuth, async (req, res) => {
    try {
      const config = getDojahConfig();
      if (!config) {
        res.status(503).json({
          error: "Dojah KYC service is not configured. Add DOJAH_APP_ID and DOJAH_SECRET_KEY in environment variables."
        });
        return;
      }
      const { sessionId, selfieBase64 } = req.body;
      pruneExpiredKycSessions();
      const session = sessionId ? unsealKycSession(sessionId) : null;
      if (!session || session.uid !== req.user.uid) {
        res.status(400).json({ error: "Verification session expired or not found. Restart verification." });
        return;
      }
      if (!session.otpVerified) {
        res.status(403).json({ error: "Phone OTP verification must be completed before biometric liveness." });
        return;
      }
      const parsedSelfie = parseAndValidateImageBase64(selfieBase64);
      if ("error" in parsedSelfie) {
        res.status(400).json({ error: parsedSelfie.error });
        return;
      }
      const livenessRes = await dojahRequest(config, "/api/v1/ml/liveness", {
        method: "POST",
        body: JSON.stringify({ image: parsedSelfie.cleanBase64 })
      });
      const livenessEntity = livenessRes.data?.entity;
      const livenessPassed = livenessRes.ok && livenessEntity?.liveness?.liveness_check === true && (typeof livenessEntity.face?.confidence !== "number" || livenessEntity.face.confidence >= 75);
      if (!livenessPassed) {
        res.status(livenessRes.status >= 500 ? 502 : 422).json({
          error: extractDojahError(
            livenessRes.data,
            "Biometric liveness check did not pass. Ensure good lighting and center your face inside the oval."
          )
        });
        return;
      }
      if (session.region === "nigeria" && session.identifier) {
        const verifyEndpoint = session.idType === "BVN" ? "/api/v1/kyc/bvn/verify" : "/api/v1/kyc/nin/verify";
        const verifyBody = session.idType === "BVN" ? { bvn: session.identifier, selfie_image: parsedSelfie.cleanBase64 } : { nin: session.identifier, selfie_image: parsedSelfie.cleanBase64 };
        const matchRes = await dojahRequest(config, verifyEndpoint, {
          method: "POST",
          body: JSON.stringify(verifyBody)
        });
        const matchPassed = matchRes.ok && matchRes.data?.entity?.selfie_verification?.match === true;
        if (!matchPassed) {
          res.status(matchRes.status >= 500 ? 502 : 422).json({
            error: extractDojahError(
              matchRes.data,
              `Your selfie did not match your ${session.idType} photo on file. Retake your photo in clear, even lighting.`
            )
          });
          return;
        }
      }
      const resultPayload = {
        verified: true,
        status: "Approved",
        livenessStatus: "Passed",
        idType: session.idType,
        maskedIdentifier: session.maskedIdentifier,
        identifierHash: session.identifierHash,
        provider: config.providerMode,
        providerReference: `${config.providerMode === "dojah_live" ? "DOJ_LIVE" : "DOJ_SBX"}_${crypto2.randomBytes(6).toString("hex").toUpperCase()}`
      };
      session.identifier = void 0;
      if (sessionId && kycSessions.has(sessionId)) {
        kycSessions.delete(sessionId);
      }
      res.json(resultPayload);
    } catch {
      res.status(500).json({ error: "Unable to complete biometric liveness verification with Dojah." });
    }
  });
  app2.post("/api/providers/paystack/provision-account", rateLimit(10, 6e4), requireAuth, async (req, res) => {
    try {
      const uid = req.user.uid;
      const { email, firstName, lastName, phone } = req.body;
      const fullName = `${String(firstName ?? "PaySplit").trim()} ${String(lastName ?? "Customer").trim()}`.trim();
      const paystackKey = process.env.PAYSTACK_SECRET_KEY?.trim();
      if (paystackKey && paystackKey.startsWith("sk_test_")) {
        try {
          const customerRes = await fetch("https://api.paystack.co/customer", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${paystackKey}`,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              email: email ?? req.user.email,
              first_name: firstName ?? "PaySplit",
              last_name: lastName ?? "Customer",
              phone: phone ?? "+2348000000000"
            })
          });
          const customerJson = await customerRes.json();
          if (customerRes.ok && customerJson.status && customerJson.data?.customer_code) {
            const dvaRes = await fetch("https://api.paystack.co/dedicated_account", {
              method: "POST",
              headers: {
                Authorization: `Bearer ${paystackKey}`,
                "Content-Type": "application/json"
              },
              body: JSON.stringify({
                customer: customerJson.data.customer_code,
                preferred_bank: "wema-bank"
              })
            });
            const dvaJson = await dvaRes.json();
            if (dvaRes.ok && dvaJson.status && dvaJson.data?.account_number) {
              res.json({
                bankName: dvaJson.data.bank?.name ?? "Wema Bank",
                accountName: dvaJson.data.account_name ?? `PaySplit / ${fullName}`,
                accountNumber: dvaJson.data.account_number,
                provisioningStatus: "Provisioned",
                provider: "paystack_dva",
                providerReference: `PSK_DVA_${dvaJson.data.id ?? customerJson.data.customer_code}`
              });
              return;
            }
          }
        } catch {
        }
      }
      res.json({
        bankName: "PaySplit Assessment MFB",
        accountName: `PaySplit Demo / ${fullName}`,
        accountNumber: deterministicAccountNumber(uid),
        provisioningStatus: "Assessment Demo",
        provider: "assessment_demo_adapter",
        providerReference: `DEMO_DVA_${uid.slice(0, 12).toUpperCase()}`
      });
    } catch {
      res.status(500).json({ error: "Unable to provision salary collection account." });
    }
  });
  app2.post("/api/providers/paystack/resolve-account", rateLimit(20, 6e4), requireAuth, async (req, res) => {
    try {
      const { accountNumber, bankCode } = req.body;
      const digits = String(accountNumber ?? "").replace(/\D/g, "");
      if (digits.length !== 10 || !bankCode) {
        res.status(400).json({ error: "10-digit account number and bank code are required." });
        return;
      }
      const paystackKey = process.env.PAYSTACK_SECRET_KEY?.trim();
      if (paystackKey && paystackKey.startsWith("sk_test_")) {
        try {
          const resolveRes = await fetch(
            `https://api.paystack.co/bank/resolve?account_number=${encodeURIComponent(digits)}&bank_code=${encodeURIComponent(bankCode)}`,
            { headers: { Authorization: `Bearer ${paystackKey}` } }
          );
          const json = await resolveRes.json();
          if (resolveRes.ok && json.status && json.data?.account_name) {
            res.json({ accountName: json.data.account_name, provider: "paystack_sandbox" });
            return;
          }
        } catch {
        }
      }
      res.json({
        accountName: `Verified Sandbox Account (${digits.slice(-4)})`,
        provider: "assessment_demo"
      });
    } catch {
      res.status(500).json({ error: "Account lookup failed." });
    }
  });
  app2.post(
    "/api/providers/paystack/admin-payin",
    rateLimit(15, 6e4),
    requireAuth,
    requireAdmin,
    async (req, res) => {
      try {
        const { targetUid, email, amountKobo } = req.body;
        if (!targetUid || !Number.isSafeInteger(amountKobo) || !amountKobo || amountKobo <= 0) {
          res.status(400).json({ error: "Valid targetUid and positive integer amountKobo are required." });
          return;
        }
        const idempotencyKey = `adm_${crypto2.randomBytes(8).toString("hex")}`;
        const paystackKey = process.env.PAYSTACK_SECRET_KEY?.trim();
        if (paystackKey && paystackKey.startsWith("sk_test_") && email) {
          try {
            const initRes = await fetch("https://api.paystack.co/transaction/initialize", {
              method: "POST",
              headers: {
                Authorization: `Bearer ${paystackKey}`,
                "Content-Type": "application/json"
              },
              body: JSON.stringify({
                email,
                amount: amountKobo,
                reference: `PSK_ADM_${idempotencyKey}`,
                metadata: { targetUid, initiatedByAdmin: req.user.uid }
              })
            });
            const initJson = await initRes.json();
            if (initRes.ok && initJson.status && initJson.data?.reference) {
              res.json({
                confirmed: true,
                confirmedAmountKobo: amountKobo,
                provider: "paystack_sandbox",
                providerReference: initJson.data.reference,
                idempotencyKey
              });
              return;
            }
          } catch {
          }
        }
        res.json({
          confirmed: true,
          confirmedAmountKobo: amountKobo,
          provider: "assessment_demo",
          providerReference: `DEMO_PAYIN_${idempotencyKey.toUpperCase()}`,
          idempotencyKey
        });
      } catch {
        res.status(500).json({ error: "Failed to process salary pay-in confirmation." });
      }
    }
  );
  app2.post("/api/providers/paystack/webhook", async (req, res) => {
    const signature = String(req.headers["x-paystack-signature"] ?? "");
    const secret = (process.env.PAYSTACK_WEBHOOK_SECRET || process.env.PAYSTACK_SECRET_KEY || "").trim();
    const rawBody = req.rawBody ?? JSON.stringify(req.body ?? {});
    if (!secret) {
      res.status(503).json({ error: "Webhook secret not configured on server" });
      return;
    }
    const valid = await verifyPaystackWebhookSignature({
      rawBody,
      signatureHeader: signature,
      secret
    });
    if (!valid) {
      res.status(401).json({ error: "Invalid webhook signature" });
      return;
    }
    const normalized = normalizePaystackEvent(req.body ?? {});
    if (!normalized) {
      res.status(400).json({ error: "Unsupported or malformed event payload" });
      return;
    }
    res.status(200).json({ received: true, normalized });
  });
  app2.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found." });
  });
  app2.use("/api", (err, _req, res, _next) => {
    const status = typeof err?.status === "number" ? err.status || 500 : 500;
    const message = err instanceof Error ? err.message : "Unexpected server error.";
    res.status(status).json({ error: message });
  });
  return app2;
}

// serverVercel.ts
var app = createApiApp();
var serverVercel_default = app;
export {
  serverVercel_default as default
};
