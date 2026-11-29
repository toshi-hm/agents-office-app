import { describe, expect, test } from 'bun:test';
import { pickIdentity } from './signing.ts';

const hash = 'A'.repeat(40);
const listing = `
Policy: Code Signing
  Matching identities
  1) ${hash} "Local" (CSSMERR_TP_NOT_TRUSTED)
     1 identities found

  Valid identities only
     0 valid identities found
`;

describe('local signing identity', () => {
  test('finds an untrusted self-signed certificate by its exact name', () => {
    expect(pickIdentity(listing, 'Local')).toBe(hash);
    expect(pickIdentity(listing, 'Loc')).toBeNull();
  });

  test('skips an expired certificate left beside its renewal', () => {
    const renewed = 'B'.repeat(40);
    const lines = `  1) ${hash} "Local" (CSSMERR_TP_CERT_EXPIRED)\n  2) ${renewed} "Local" (CSSMERR_TP_NOT_TRUSTED)\n`;
    expect(pickIdentity(lines, 'Local')).toBe(renewed);
    expect(pickIdentity(`  1) ${hash} "Local" (CSSMERR_TP_CERT_EXPIRED)\n`, 'Local')).toBeNull();
  });

  test('counts one identity listed twice once, and refuses to guess between two', () => {
    const line = (value: string) => `  1) ${value} "Local"\n`;
    expect(pickIdentity(line(hash) + line(hash), 'Local')).toBe(hash);
    expect(() => pickIdentity(line(hash) + line('B'.repeat(40)), 'Local')).toThrow('複数');
  });
});
