# PaySplit Security Specification (Phase 0 TDD)

## 1. Core Data Invariants
1. **Owner & Admin Isolation**: Customer PII (`profiles`, `kycVerifications`, `salaryAccounts`, `beneficiaries`, `transactions`, `ledgerEntries`, `notifications`) is readable only by the owning user (`uid == request.auth.uid`) or a verified administrator (`isAdmin()`).
2. **No Self-Assigned Roles**: Customers cannot write to `admins/{uid}` (unless matching the verified runtime bootstrap admin email) and cannot escalate privileges inside `profiles/{uid}`.
3. **Destination Uniqueness for Split Rules**: Every `splitRules/{ruleId}` document ID must equal `{uid}_{destinationType}_{destinationId}`, and the referenced wallet/beneficiary must exist and belong to the same `uid`.
4. **Immutable Financial Audit History**: `splitExecutionItems`, `ledgerEntries`, and `adminAuditLogs` are strictly append-only (`update` and `delete` forbidden).
5. **Terminal State Locking**: Once a `splitExecutions` or `transactions` document enters a terminal state (`Reversed`, `Failed`, or `Successful` on executions), non-admin updates cannot mutate it.
6. **Temporal Integrity**: `createdAt` and `updatedAt` must match `request.time`, and `createdAt` and `uid` are immutable after creation.
7. **Integer Kobo Precision**: All monetary amounts (`amountKobo`, `balanceKobo`, `requestedKobo`, `actualKobo`) must be integers (`is int`), non-negative, and strictly validated.

## 2. The "Dirty Dozen" Attack Payloads
1. **Unauthenticated Profile Read**: Anonymous client attempts `get /profiles/user_1` -> `PERMISSION_DENIED`.
2. **Cross-User Profile Hijack**: Authenticated user `user_a` attempts `create /profiles/user_b` with `uid: "user_b"` -> `PERMISSION_DENIED`.
3. **Ghost Field Shadow Update**: User `user_a` sends `update /profiles/user_a` injecting `"isAdmin": true` -> `PERMISSION_DENIED`.
4. **Email Spoofing Admin Bypass**: User with matching admin email but `email_verified: false` attempts `list /profiles` -> `PERMISSION_DENIED`.
5. **Self-Admin Escalation**: User `user_a` attempts `create /admins/user_a` -> `PERMISSION_DENIED`.
6. **Non-Zero Initial Wallet Balance**: User `user_a` attempts `create /wallets/w1` with `balanceKobo: 1000000` -> `PERMISSION_DENIED`.
7. **Duplicate Split Rule Injection**: User `user_a` attempts `create /splitRules/arbitrary_id` not matching `{uid}_{destinationType}_{destinationId}` -> `PERMISSION_DENIED`.
8. **Orphaned Split Rule Reference**: User `user_a` attempts `create /splitRules/user_a_wallet_missing` pointing to a non-existent wallet -> `PERMISSION_DENIED`.
9. **Ledger Entry Tampering**: User `user_a` attempts `update /ledgerEntries/le_1` to alter `amountKobo` -> `PERMISSION_DENIED`.
10. **ID Poisoning**: Attacker attempts `create /wallets/<1500_char_junk_id>` -> `PERMISSION_DENIED`.
11. **Timestamp Backdating**: User `user_a` submits `createdAt` from 2020 instead of `request.time` -> `PERMISSION_DENIED`.
12. **Blanket List Query Scraping**: User `user_a` runs `list /transactions` without `where('uid', '==', 'user_a')` -> `PERMISSION_DENIED`.
