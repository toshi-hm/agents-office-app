import { SCHEDULE_PROMPT_LIMIT, isScheduleTime, isWeekdayList } from '@agents-office-app/domain';
import type { CreateScheduleInput, UpdateScheduleInput } from '@agents-office-app/domain';
import { OfficeError } from '../../db/error.ts';
import { readJsonBody } from '../parse-body.ts';
import type { JsonResponse, RouteServices } from './types.ts';

type Services = Pick<RouteServices, 'db' | 'changed' | 'requireOpen' | 'scheduler'>;

const filled = (limit: number) => (value: unknown) =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value.length <= limit &&
  !value.includes('\0');

const scheduleFields = {
  title: filled(200),
  prompt: filled(SCHEDULE_PROMPT_LIMIT),
  agentId: filled(200),
  time: isScheduleTime,
  weekdays: isWeekdayList,
  enabled: (value: unknown) => typeof value === 'boolean',
};

export const createSchedule = async (
  request: Request,
  json: JsonResponse,
  { db, changed, requireOpen }: Services,
) => {
  const input = await readJsonBody<CreateScheduleInput>(request, scheduleFields, [
    'title',
    'prompt',
    'agentId',
    'time',
    'weekdays',
  ]);
  requireOpen();
  const schedule = db.createSchedule(input);
  changed();
  return json({ schedule }, 201);
};

export const updateSchedule = async (
  id: string,
  request: Request,
  json: JsonResponse,
  { db, changed, requireOpen }: Services,
) => {
  const input = await readJsonBody<UpdateScheduleInput>(request, scheduleFields);
  if (!Object.keys(input).length) throw new OfficeError(400, 'Nothing to change');
  requireOpen();
  const schedule = db.updateSchedule(id, input);
  changed();
  return json({ schedule });
};

export const deleteSchedule = (id: string, json: JsonResponse, { db, changed }: Services) => {
  db.deleteSchedule(id);
  changed();
  return json({ ok: true });
};

export const runSchedule = (
  id: string,
  json: JsonResponse,
  { scheduler, requireOpen }: Services,
) => {
  requireOpen();
  return json({ task: scheduler.runNow(id) }, 201);
};
