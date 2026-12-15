import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import blueprint from '../../firebase-blueprint.json';

describe('Firestore Security Rules & Blueprint Synchronicity', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');

  it('includes default-deny safety net and verified user checks', () => {
    expect(rulesText).toContain("rules_version = '2';");
    expect(rulesText).toContain('match /{document=**}');
    expect(rulesText).toContain('allow read, write: if false;');
    expect(rulesText).toContain('request.auth.token.email_verified == true');
  });

  it('covers every collection path defined in firebase-blueprint.json', () => {
    const collectionPaths = Object.keys(blueprint.firestore);
    for (const colPath of collectionPaths) {
      const collectionName = colPath.split('/')[1];
      expect(rulesText).toContain(`match /${collectionName}/`);
    }
  });

  it('enforces Eight Pillars safeguards: path ID validation, immutable audit logs, and split rule destination uniqueness', () => {
    expect(rulesText).toContain('function isValidId(id)');
    expect(rulesText).toContain('ruleId == (request.auth.uid + \'_\' + incoming().destinationType + \'_\' + incoming().destinationId)');
    expect(rulesText).toContain('match /ledgerEntries/{entryId}');
    expect(rulesText).toContain('allow update, delete: if false;');
    expect(rulesText).toContain('match /adminAuditLogs/{logId}');
  });

  it('guards allow get when resource == null on deterministic owner-scoped documents', () => {
    expect(rulesText).toContain('resource == null && isVerifiedUser() && isOwner(kycId)');
    expect(rulesText).toContain("ruleId.matches('^' + request.auth.uid + '_(wallet|beneficiary)_[a-zA-Z0-9_\\\\-]+$')");
    expect(rulesText).toContain("notificationId.matches('^notif_' + request.auth.uid + '_[a-zA-Z0-9_\\\\-]+$')");
  });
});
