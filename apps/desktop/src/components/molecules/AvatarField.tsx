import { useEffect, useId, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import type { Agent } from '@agents-office-app/domain';
import { resizeAvatar } from '../../lib/avatar/resize-avatar.ts';
import type { AvatarChange } from '../../lib/view/agent-form.ts';
import { Avatar } from '../atoms/Avatar.tsx';

/** Picks, previews and removes the face picture; nothing is uploaded until the form is saved. */
export const AvatarField = ({
  agent,
  displayName,
  avatarColor,
  value,
  onChange,
}: {
  agent: Agent | undefined;
  displayName: string;
  avatarColor: string;
  value: AvatarChange;
  onChange: (next: AvatarChange) => void;
}) => {
  const inputId = useId();
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    if (value.kind !== 'set') {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(value.image);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [value]);

  const hasSaved = Boolean(agent?.avatarUpdatedAt);
  const shown = value.kind === 'set' ? preview : value.kind === 'remove' ? null : undefined;
  const hasPicture = value.kind === 'set' || (value.kind === 'keep' && hasSaved);
  const sample = { ...(agent ?? {}), displayName: displayName || '?', avatarColor } as Agent;

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      onChange({ kind: 'set', image: await resizeAvatar(file) });
    } catch {
      setError('この画像は読み込めませんでした。PNG か JPEG を選んでください');
    }
  };

  return (
    <div className="field">
      <span>顔画像</span>
      <div className="avatar-field">
        <Avatar agent={sample} size="lg" preview={shown} />
        <div className="avatar-field__actions">
          <label className="button" htmlFor={inputId}>
            <ImagePlus size={14} aria-hidden="true" />
            画像を選ぶ…
          </label>
          <input
            id={inputId}
            className="avatar-field__input"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => {
              void choose(event.currentTarget.files?.[0]);
              event.currentTarget.value = '';
            }}
          />
          {hasPicture ? (
            <button
              type="button"
              className="button"
              onClick={() => onChange(hasSaved ? { kind: 'remove' } : { kind: 'keep' })}
            >
              <X size={14} aria-hidden="true" />
              外す
            </button>
          ) : null}
        </div>
      </div>
      {error ? <p className="notice notice--error" role="alert">{error}</p> : null}
    </div>
  );
};
