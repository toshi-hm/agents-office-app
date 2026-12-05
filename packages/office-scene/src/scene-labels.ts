/** Show every nameplate or only the focused and hovered employees. */
export type LabelMode = 'all' | 'focus';

export const shouldShowMemberLabel = (
  mode: LabelMode,
  memberId: string,
  selectedId: string | null,
): boolean => mode === 'all' || memberId === selectedId;

export const defaultLabelMode = (): LabelMode => 'focus';
