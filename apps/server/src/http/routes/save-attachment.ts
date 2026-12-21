import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { OfficeError } from '../../db/error.ts';
import type { JsonResponse } from './types.ts';

export const ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;

/** A file name that cannot leave its folder. */
export const safeAttachmentName = (name: string | null): string => {
  const cleaned = basename((name ?? '').replaceAll('\0', '')).trim();
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned.slice(0, 120) : 'attachment';
};

/**
 * Keeps the request body (a pasted picture, or a file picked in the browser preview, which gives
 * no path) under `dir` and answers its full path for the CLI to read.
 */
export const saveAttachment = async (
  request: Request,
  url: URL,
  json: JsonResponse,
  dir: string,
) => {
  const declared = Number(request.headers.get('Content-Length') ?? '0');
  if (declared > ATTACHMENT_MAX_BYTES)
    throw new OfficeError(413, '添付ファイルは 20 MiB 以下にしてください');
  const data = new Uint8Array(await request.arrayBuffer());
  if (data.byteLength > ATTACHMENT_MAX_BYTES)
    throw new OfficeError(413, '添付ファイルは 20 MiB 以下にしてください');
  // A folder each, so two files with the same name never overwrite one another.
  const folder = join(dir, randomUUID());
  await mkdir(folder, { recursive: true });
  const path = join(folder, safeAttachmentName(url.searchParams.get('name')));
  await writeFile(path, data);
  return json({ path });
};
