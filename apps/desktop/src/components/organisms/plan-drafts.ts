import { createContext } from 'react';
import type { PlanDrafts } from '../../domain/approval/delegation-plan.ts';

/** Edited plans kept by the page, so a card that goes off screen comes back as it was left. */
export const PlanDraftsContext = createContext<PlanDrafts | undefined>(undefined);
