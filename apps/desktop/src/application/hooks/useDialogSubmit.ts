import { createDialogUseCases } from '../actions/dialog-use-cases.ts';
import type { DialogSubmitContext } from '../actions/dialog-use-cases.ts';

export type { DialogSubmitContext };

/** Wires dialog form submissions to the application use cases. */
export const useDialogSubmit = (context: DialogSubmitContext) => createDialogUseCases(context);
