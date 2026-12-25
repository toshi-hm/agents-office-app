import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Paperclip, X } from 'lucide-react';
import {
  attachmentName,
  hasOutsideAttachment,
  mergeAttachments,
} from '../../domain/task/attachments.ts';
import type { AttachmentSlot } from '../molecules/attachment-slot.ts';

/** What the page lends every form that takes files. */
export type AttachmentHost = Readonly<{
  /** Native file picker with full paths; null where the host has none (browser preview). */
  pickFiles: (() => Promise<readonly string[] | null>) | null;
  /** Keeps a file that has no path (pasted, or picked in the browser) and answers its path. */
  save: (file: Blob, name: string) => Promise<string>;
  /** Files dropped from Finder in the app, with where they landed. */
  onDrop: (handler: (paths: string[], x: number, y: number) => void) => () => void;
  onError: (error: unknown) => void;
  /** Antigravity may read files anywhere on the Mac. */
  macFileAccess: boolean;
}>;

/** Set once by the page; without it forms take no files. */
export const AttachmentContext = createContext<AttachmentHost | null>(null);

/**
 * The attach button and the attached files' chips. Files dropped or pasted anywhere on the
 * element that holds this bar (the form) are attached too.
 */
export const AttachmentBar = ({
  paths,
  onChange,
  folders,
  onSaving,
}: {
  paths: Parameters<AttachmentSlot>[0];
  onChange: Parameters<AttachmentSlot>[1];
  folders: Parameters<AttachmentSlot>[2];
  onSaving?: Parameters<AttachmentSlot>[3];
}) => {
  const host = useContext(AttachmentContext);
  const bar = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  /** How many batches of files are being saved. */
  const [savingCount, setSavingCount] = useState(0);
  const saving = savingCount > 0;
  useEffect(() => {
    if (!saving) return;
    onSaving?.(true);
    return () => onSaving?.(false);
  }, [saving, onSaving]);

  useEffect(() => {
    const area = bar.current?.parentElement;
    if (!host || !area) return;
    const add = (added: readonly string[]) =>
      onChange((current) => mergeAttachments(current, added));
    const save = (files: readonly File[]) => {
      setSavingCount((count) => count + 1);
      return Promise.all(files.map((file) => host.save(file, file.name || 'image.png')))
        .then(add, host.onError)
        .finally(() => setSavingCount((count) => count - 1));
    };
    // The browser hands over file contents only; the app's own drops come from `onDrop` with paths.
    const over = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
    };
    const drop = (event: DragEvent) => {
      const files = [...(event.dataTransfer?.files ?? [])];
      if (!files.length) return;
      event.preventDefault();
      void save(files);
    };
    const paste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (!files.length) return;
      event.preventDefault();
      void save(files);
    };
    area.addEventListener('dragover', over);
    if (!host.pickFiles) area.addEventListener('drop', drop);
    area.addEventListener('paste', paste);
    const stopNative = host.onDrop((dropped, x, y) => {
      const target = document.elementFromPoint(x, y);
      if (target && area.contains(target)) add(dropped);
    });
    const files = input.current;
    const picked = () => {
      void save([...(files?.files ?? [])]);
      if (files) files.value = '';
    };
    files?.addEventListener('change', picked);
    return () => {
      area.removeEventListener('dragover', over);
      area.removeEventListener('drop', drop);
      area.removeEventListener('paste', paste);
      files?.removeEventListener('change', picked);
      stopNative();
    };
  }, [host, onChange]);

  if (!host) return null;
  const pick = () => {
    if (!host.pickFiles) {
      input.current?.click();
      return;
    }
    host.pickFiles().then((picked) => {
      if (picked?.length) onChange((current) => mergeAttachments(current, picked));
    }, host.onError);
  };
  return (
    <div ref={bar} className="attachment-bar">
      <div className="attachment-bar__row">
        <button
          type="button"
          className="link attachment-bar__add"
          title="ファイルを選ぶ（ドラッグ＆ドロップや画像の貼り付けもできます）"
          onClick={pick}
        >
          <Paperclip size={12} aria-hidden="true" />
          添付
        </button>
        <input ref={input} type="file" multiple hidden />
        {paths.map((path) => {
          const name = attachmentName(path);
          return (
            <span key={path} className="chip attachment-chip" title={path}>
              <span>{name}</span>
              <button
                type="button"
                aria-label={`${name}を外す`}
                onClick={() => onChange((current) => current.filter((item) => item !== path))}
              >
                <X size={10} aria-hidden="true" />
              </button>
            </span>
          );
        })}
      </div>
      {saving && (
        <p className="field-hint attachment-bar__note" role="status">
          添付を保存中…
        </p>
      )}
      {!host.macFileAccess && hasOutsideAttachment(paths, folders) && (
        <p className="field-hint attachment-bar__note">
          作業フォルダの外のファイルがあります。Antigravity は、設定の「Mac
          のファイル操作」を許可しないと読めないことがあります。
        </p>
      )}
    </div>
  );
};

export const renderAttachments: AttachmentSlot = (paths, onChange, folders, onSaving) => (
  <AttachmentBar paths={paths} onChange={onChange} folders={folders} onSaving={onSaving} />
);
