import { expect, test } from 'bun:test';
import { ATTACHMENTS_HEADING, mapAttachmentPaths } from './attachments.ts';

const upper = (path: string) => path.toUpperCase();

test('each path in the trailing list of attached files is mapped', () => {
  const prompt = `直して\n\n${ATTACHMENTS_HEADING}\n- /repo/a.ts\n- /repo/b.ts`;
  expect(mapAttachmentPaths(prompt, upper)).toBe(
    `直して\n\n${ATTACHMENTS_HEADING}\n- /REPO/A.TS\n- /REPO/B.TS`,
  );
});

test('a request without attached files is left as it is', () => {
  expect(mapAttachmentPaths('/repo/a.ts を直して', upper)).toBe('/repo/a.ts を直して');
});

test('text after the list leaves the request as it is', () => {
  const prompt = `直して\n\n${ATTACHMENTS_HEADING}\n- /repo/a.ts\n以上`;
  expect(mapAttachmentPaths(prompt, upper)).toBe(prompt);
});

test('only the last list is mapped; a heading quoted earlier stays', () => {
  const quoted = `前の依頼:\n\n${ATTACHMENTS_HEADING}\n- /old.ts\n\n続き`;
  const prompt = `${quoted}\n\n${ATTACHMENTS_HEADING}\n- /repo/a.ts`;
  expect(mapAttachmentPaths(prompt, upper)).toBe(
    `${quoted}\n\n${ATTACHMENTS_HEADING}\n- /REPO/A.TS`,
  );
});
