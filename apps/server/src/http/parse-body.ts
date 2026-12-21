import { OfficeError } from '../db/error.ts';

type Body = Record<string, unknown>;
const MAX_RELAY_STEPS = 5;
type Rule = (value: unknown) => boolean | string;
export const nonEmpty = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && !value.includes('\0');
export const text = (value: unknown): value is string =>
  typeof value === 'string' && !value.includes('\0');
export const oneOf =
  (...values: string[]) =>
  (value: unknown): boolean =>
    typeof value === 'string' && values.includes(value);
const settings = {
  provider: oneOf('claude', 'codex', 'agy', 'demo'),
  model: text,
  effort: oneOf('low', 'medium', 'high', 'xhigh'),
  workspacePath: nonEmpty,
};
export const agentFields = {
  displayName: nonEmpty,
  role: oneOf('president', 'dept_manager', 'employee'),
  teamId: (value: unknown) => value === null || nonEmpty(value),
  avatarColor: (value: unknown) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value),
  ...settings,
};
export const taskFields = {
  title: nonEmpty,
  prompt: nonEmpty,
  agentId: nonEmpty,
  kind: oneOf('task', 'consultation', 'proposal'),
  projectId: (value: unknown) => value === null || nonEmpty(value),
  relay: (value: unknown) =>
    Array.isArray(value) &&
    value.length <= MAX_RELAY_STEPS &&
    value.every(
      (step: unknown) =>
        typeof step === 'object' &&
        step !== null &&
        nonEmpty((step as Record<string, unknown>).agentId) &&
        nonEmpty((step as Record<string, unknown>).prompt),
    ),
  ...settings,
};

export const readJsonBody = async <T>(
  request: Request,
  fields: Record<string, Rule>,
  required: string[] = [],
  optional = false,
) => validateBody<T>(await readObject(request, optional), fields, required);

export const readObject = async (request: Request, optional = false): Promise<Body> => {
  const raw = await request.text();
  let parsed: unknown;
  try {
    parsed = optional && raw.trim() === '' ? {} : JSON.parse(raw);
  } catch {
    throw new OfficeError(400, 'JSON の形式が正しくありません');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new OfficeError(400, 'JSON オブジェクトを指定してください');
  }
  return parsed as Body;
};

export const validateBody = <T>(input: Body, fields: Record<string, Rule>, required: string[]) => {
  for (const name of required) {
    if (!Object.hasOwn(input, name)) throw new OfficeError(400, '必須項目がありません: ' + name);
  }
  for (const [name, value] of Object.entries(input)) {
    if (!Object.hasOwn(fields, name)) {
      throw new OfficeError(400, '入力項目が正しくありません: ' + name);
    }
    const result = fields[name]!(value);
    if (typeof result === 'string') throw new OfficeError(400, result);
    if (!result) throw new OfficeError(400, '入力項目が正しくありません: ' + name);
  }
  return input as T;
};
