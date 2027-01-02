import { useEffect, useId, useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import type { AvatarChange } from '../../domain/agent/agent-form.ts';
import { Avatar } from '../atoms/Avatar.tsx';

/** Picks, previews and removes the face picture; nothing is uploaded until the form is saved. */
export const AvatarField = ({
  hasSavedAvatar,
  savedAvatarUrl,
  displayName,
  avatarColor,
  value,
  onResizeAvatar,
  onChange,
}: {
  hasSavedAvatar: boolean;
  savedAvatarUrl?: string | null | undefined;
  displayName: string;
  avatarColor: string;
  value: AvatarChange;
  onResizeAvatar: (file: File) => Promise<Blob>;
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

  const shownUrl = value.kind === 'set' ? preview : value.kind === 'remove' ? null : savedAvatarUrl;
  const hasPicture = value.kind === 'set' || (value.kind === 'keep' && hasSavedAvatar);

  /** Counts choices, so a slow picture never replaces what was chosen after it. */
  const latest = useRef(0);
  const choose = async (file: File | undefined) => {
    if (!file) return;
    const choice = ++latest.current;
    setError(null);
    try {
      const image = await onResizeAvatar(file);
      if (choice === latest.current) onChange({ kind: 'set', image });
    } catch {
      if (choice === latest.current)
        setError('この画像は読み込めませんでした。PNG か JPEG を選んでください');
    }
  };

  return (
    <div className="field">
      <span>顔画像</span>
      <div className="avatar-field">
        <Avatar name={displayName || '?'} color={avatarColor} src={shownUrl} size="lg" />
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
              onClick={() => {
                latest.current += 1;
                onChange(hasSavedAvatar ? { kind: 'remove' } : { kind: 'keep' });
              }}
            >
              <X size={14} aria-hidden="true" />
              外す
            </button>
          ) : null}
        </div>
      </div>
      {error ? (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
};
