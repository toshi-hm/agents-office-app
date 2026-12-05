import { expect, mock, test } from 'bun:test';
import { watchParent } from './parent-watch.ts';

const setupWatch = (pid: string | undefined) => {
  let tick: (() => void) | undefined;
  const onParentExit = mock(() => {});
  const stop = mock(() => {});
  const getParentPid = mock(() => 42);
  const probe = mock((_pid: number) => {});
  const schedule = mock((check: () => void) => {
    tick = check;
    return stop;
  });
  watchParent(pid, onParentExit, { getParentPid, probe, schedule });
  return { tick: () => tick?.(), onParentExit, stop, getParentPid, probe, schedule };
};

test('a missing parent triggers shutdown only once', () => {
  const { tick, onParentExit, stop, probe } = setupWatch('42');
  tick();
  expect(probe).toHaveBeenCalledWith(42);
  expect(onParentExit).not.toHaveBeenCalled();

  probe.mockImplementation(() => {
    throw Object.assign(new Error(), { code: 'ESRCH' });
  });
  tick();
  tick();
  expect(onParentExit).toHaveBeenCalledTimes(1);
  expect(stop).toHaveBeenCalledTimes(1);
});

test('watching is disabled without a configured parent PID', () => {
  const { onParentExit, schedule, getParentPid, probe } = setupWatch(undefined);
  expect(schedule).not.toHaveBeenCalled();
  expect(getParentPid).not.toHaveBeenCalled();
  expect(probe).not.toHaveBeenCalled();
  expect(onParentExit).not.toHaveBeenCalled();
});

test('EPERM means the parent still exists', () => {
  const { tick, onParentExit, stop, probe } = setupWatch('42');
  probe.mockImplementation(() => {
    throw Object.assign(new Error(), { code: 'EPERM' });
  });
  tick();
  expect(onParentExit).not.toHaveBeenCalled();
  expect(stop).not.toHaveBeenCalled();
});

test('a changed parent PID triggers shutdown even if the original PID exists', () => {
  const { tick, getParentPid, onParentExit, stop } = setupWatch('42');
  getParentPid.mockReturnValue(1);
  tick();
  expect(onParentExit).toHaveBeenCalledTimes(1);
  expect(stop).toHaveBeenCalledTimes(1);
});
