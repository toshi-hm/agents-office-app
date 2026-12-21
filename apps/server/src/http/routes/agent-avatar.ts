import { AVATAR_MAX_BYTES } from '../../db/agents.ts';
import { OfficeError } from '../../db/error.ts';
import type { JsonResponse, RouteServices } from './types.ts';

type AvatarServices = Pick<RouteServices, 'db' | 'changed' | 'requireOpen'>;

/** Stores the request body (PNG, JPEG or WebP bytes) as the agent's face picture. */
export const setAgentAvatar = async (
  id: string,
  request: Request,
  json: JsonResponse,
  { db, changed, requireOpen }: AvatarServices,
) => {
  const declared = Number(request.headers.get('Content-Length') ?? '0');
  if (declared > AVATAR_MAX_BYTES)
    throw new OfficeError(413, 'アバター画像は 512 KiB 以下にしてください');
  const data = new Uint8Array(await request.arrayBuffer());
  requireOpen();
  const agent = db.setAgentAvatar(id, data);
  changed();
  return json({ agent });
};

export const clearAgentAvatar = (
  id: string,
  json: JsonResponse,
  { db, changed }: AvatarServices,
) => {
  const agent = db.clearAgentAvatar(id);
  changed();
  return json({ agent });
};

export const getAgentAvatar = (id: string, headers: Headers, { db }: Pick<RouteServices, 'db'>) => {
  const avatar = db.getAgentAvatar(id);
  headers.set('Content-Type', avatar.mime);
  headers.set('Cache-Control', 'private, no-cache');
  return new Response(new Blob([new Uint8Array(avatar.data)], { type: avatar.mime }), { headers });
};
