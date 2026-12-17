import { SCHEDULE_PROMPT_LIMIT, isScheduleTime, isWeekdayList } from '@agents-office-app/domain';
import type {
  CreateReservationInput,
  CreateScheduleInput,
  UpdateScheduleInput,
} from '@agents-office-app/domain';
import { OfficeError } from '../../db/error.ts';
import { readJsonBody, readObject, taskFields, validateBody } from '../parse-body.ts';
import type { JsonResponse, RouteServices } from './types.ts';

type Services = Pick<RouteServices, 'db' | 'changed' | 'requireOpen' | 'scheduler'>;

const filled =
  (limit: number, overLimitMessage?: string) =>
  (value: unknown): boolean | string => {
    if (typeof value !== 'string' || value.trim().length === 0 || value.includes('\0')) {
      return false;
    }
    if (value.length > limit) return overLimitMessage ?? false;
    return true;
  };

const scheduleFields = {
  title: filled(200, '題名は200文字までです'),
  prompt: filled(SCHEDULE_PROMPT_LIMIT, `依頼内容は${SCHEDULE_PROMPT_LIMIT}文字までです`),
  agentId: filled(200),
  time: isScheduleTime,
  weekdays: isWeekdayList,
  enabled: (value: unknown) => typeof value === 'boolean',
};

const { projectId: _project, ...reservationTaskFields } = taskFields;
const reservationFields = {
  ...reservationTaskFields,
  prompt: filled(
    SCHEDULE_PROMPT_LIMIT,
    `依頼内容は${SCHEDULE_PROMPT_LIMIT}文字までです（添付ファイルのパスを含みます）`,
  ),
  // Only a time still to come: one already past would be sent without the user seeing it wait.
  runAt: (value: unknown) => typeof value === 'string' && Date.parse(value) > Date.now(),
};

/** A body with `runAt` reserves one request; any other makes a weekly schedule. */
export const createSchedule = async (
  request: Request,
  json: JsonResponse,
  { db, changed, requireOpen }: Services,
) => {
  const body = await readObject(request);
  const input = Object.hasOwn(body, 'runAt')
    ? validateBody<CreateReservationInput>(body, reservationFields, [
        'title',
        'prompt',
        'agentId',
        'runAt',
      ])
    : validateBody<CreateScheduleInput>(body, scheduleFields, [
        'title',
        'prompt',
        'agentId',
        'time',
        'weekdays',
      ]);
  requireOpen();
  const schedule = 'runAt' in input ? db.createReservation(input) : db.createSchedule(input);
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
