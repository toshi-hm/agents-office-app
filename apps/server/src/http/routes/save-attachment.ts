import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { OfficeError } from '../../db/error.ts';
import { byteLength } from '../../text-bytes.ts';
import type { JsonResponse } from './types.ts';

export const ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;

/** The longest file name the usual file systems take, in bytes; Japanese needs 3 per character. */
const NAME_BYTES = 255;

/** Shortens a name between characters, keeping the extension the CLI tells the type by (#213). */
const shortenName = (name: string): string => {
  if (byteLength(name) <= NAME_BYTES) return name;
  const found = extname(name);
  // Anything longer is part of the name after a stray dot.
  const extension = byteLength(found) <= 20 ? found : '';
  let stem = '';
  let room = NAME_BYTES - byteLength(extension);
  for (const character of name.slice(0, name.length - extension.length)) {
    room -= byteLength(character);
    if (room < 0) break;
    stem += character;
  }
  return stem + extension;
};

/** A file name that cannot leave its folder. */
export const safeAttachmentName = (name: string | null): string => {
  const cleaned = basename((name ?? '').replaceAll('\0', '')).trim();
  return cleaned && cleaned !== '.' && cleaned !== '..' ? shortenName(cleaned) : 'attachment';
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
