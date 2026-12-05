import { useMemo } from 'react';
import type { OfficeSnapshot } from '@agents-office-app/domain';
import type { SceneSpeech, SceneSpeeches } from '@agents-office-app/office-scene';
import { latestSpeech } from '../../domain/conversation/speech.ts';
import type { OfficeState } from '../../domain/office/office-state.ts';

const NO_SPEECHES: SceneSpeeches = Object.freeze({});

/** The latest remark of every working agent, for the speech bubbles in the office. */
export const useSpeeches = (
  snapshot: OfficeSnapshot | null,
  logs: OfficeState['logs'],
): SceneSpeeches =>
  useMemo(() => {
    if (!snapshot) return NO_SPEECHES;
    const speeches: Record<string, SceneSpeech> = {};
    for (const agent of snapshot.agents) {
      const speech = latestSpeech(
        logs[agent.id] ?? [],
        snapshot.agentActivities[agent.id] ?? 'idle',
      );
      if (speech) speeches[agent.id] = speech;
    }
    return speeches;
  }, [snapshot, logs]);
