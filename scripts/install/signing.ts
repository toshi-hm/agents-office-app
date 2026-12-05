export const CERTIFICATE_NAME = 'Agents Office Local Signing';

/**
 * The hash of the code signing identity called `name` in `security find-identity` output, or null.
 * A self-signed certificate is listed as untrusted there and still signs; an expired one is skipped.
 */
export const pickIdentity = (listing: string, name: string): string | null => {
  const hashes = new Set<string>();
  for (const [, hash, label, status = ''] of listing.matchAll(
    /^\s*\d+\) ([0-9A-F]{40}) "([^"]*)"(.*)$/gm,
  )) {
    if (label === name && !/EXPIRED|NOT_VALID_YET|REVOKED/.test(status)) hashes.add(hash!);
  }
  if (hashes.size > 1) {
    throw new Error(
      `「${name}」という証明書が複数あります。AGENTS_OFFICE_SIGN_IDENTITY で指定してください。`,
    );
  }
  return [...hashes][0] ?? null;
};
