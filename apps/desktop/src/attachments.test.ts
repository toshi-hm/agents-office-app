import { describe, expect, test } from 'bun:test';
import {
  appendAttachments,
  attachmentName,
  hasOutsideAttachment,
  mergeAttachments,
  promptLengthWithAttachments,
} from './domain/task/attachments.ts';

describe('appendAttachments', () => {
  test('leaves the request alone without files', () => {
    expect(appendAttachments('直して', [])).toBe('直して');
  });

  test('lists full paths after the request', () => {
    expect(appendAttachments('これを見て\n', ['/Users/a/x.png', '/tmp/b c.txt'])).toBe(
      'これを見て\n\n添付ファイル:\n- /Users/a/x.png\n- /tmp/b c.txt',
    );
  });
});

describe('promptLengthWithAttachments', () => {
  test('counts UTF-16 code units matching appendAttachments', () => {
    expect(promptLengthWithAttachments('直して', [])).toBe(3);
    expect(promptLengthWithAttachments('直して  \n', [])).toBe(6);
    const paths = ['/Users/a/x.png', '/tmp/b c.txt'];
    expect(promptLengthWithAttachments('これを見て  \n', paths)).toBe(
      appendAttachments('これを見て  \n', paths).length,
    );
    // Surrogate-pair emoji count as 2 UTF-16 code units, matching server length checks.
    expect(promptLengthWithAttachments('🌱', [])).toBe(2);
    expect(promptLengthWithAttachments('🌱', ['/a'])).toBe('🌱\n\n添付ファイル:\n- /a'.length);
  });
});

describe('mergeAttachments', () => {
  test('keeps order and drops duplicates and empty paths', () => {
    expect(mergeAttachments(['/a', '/b'], ['/b', '', '/c'])).toEqual(['/a', '/b', '/c']);
  });
});

describe('attachmentName', () => {
  test('shows the last part of a path', () => {
    expect(attachmentName('/Users/a/report.pdf')).toBe('report.pdf');
    expect(attachmentName('/Users/a/folder/')).toBe('folder');
  });
});

describe('hasOutsideAttachment', () => {
  test('files under a work folder are inside', () => {
    expect(hasOutsideAttachment(['/w/app/src/a.ts', '/w/app'], ['/w/app/'])).toBe(false);
  });

  test('a sibling folder with the same prefix is outside', () => {
    expect(hasOutsideAttachment(['/w/app-old/a.ts'], ['/w/app'])).toBe(true);
  });

  test('any of several folders counts', () => {
    expect(hasOutsideAttachment(['/w/b/x'], ['/w/a', '/w/b'])).toBe(false);
  });

  test('no known folder warns about nothing', () => {
    expect(hasOutsideAttachment(['/x'], ['', ''])).toBe(false);
  });
});
