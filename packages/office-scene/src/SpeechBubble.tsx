import { useEffect, useRef, useState } from 'react';
import type { SceneSpeech } from './types.ts';

const SCROLL_DELAY_MS = 900;
const SCROLL_TAIL_MS = 1500;

/**
 * What a working member is saying. It shows for `durationMs` after each new remark; a long one
 * scrolls itself through that time. Scrolling it by hand stops the automatic scroll, and pointing
 * at it keeps it up until the pointer leaves.
 */
export const SpeechBubble = ({
  speech,
  name,
  expanded,
  reducedMotion,
  onSelect,
}: {
  speech: SceneSpeech;
  name: string;
  /** False shows a single line that opens while pointed at. */
  expanded: boolean;
  reducedMotion: boolean;
  onSelect: () => void;
}) => {
  const scroller = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  const [hovered, setHovered] = useState(false);
  const [handScrolled, setHandScrolled] = useState(false);
  const { key, text, durationMs } = speech;

  // Each new remark shows again from the top.
  useEffect(() => {
    setVisible(true);
    setHandScrolled(false);
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [key]);

  useEffect(() => {
    if (!visible || hovered) return;
    const timer = setTimeout(() => setVisible(false), durationMs);
    return () => clearTimeout(timer);
  }, [key, visible, hovered, durationMs]);

  const open = expanded || hovered;

  useEffect(() => {
    const element = scroller.current;
    if (!element || !visible || handScrolled || reducedMotion || !open) return;
    const distance = element.scrollHeight - element.clientHeight;
    if (distance <= 0) return;
    const span = Math.max(1000, durationMs - SCROLL_DELAY_MS - SCROLL_TAIL_MS);
    let frame = 0;
    let start: number | null = null;
    const step = (time: number) => {
      start ??= time;
      const progress = Math.min(1, (time - start) / span);
      element.scrollTop = distance * progress;
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    const delay = setTimeout(() => {
      frame = requestAnimationFrame(step);
    }, SCROLL_DELAY_MS);
    return () => {
      clearTimeout(delay);
      cancelAnimationFrame(frame);
    };
  }, [key, visible, handScrolled, reducedMotion, durationMs, open]);

  const takeOver = () => setHandScrolled(true);

  return (
    <div
      className="ao-speech"
      data-visible={visible}
      data-expanded={open}
      hidden={!visible}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <span className="ao-speech__name">{name}</span>
      <div
        ref={scroller}
        className="ao-speech__text"
        role="status"
        aria-label={`${name}の発言`}
        tabIndex={0}
        onWheel={(event) => {
          event.stopPropagation();
          takeOver();
        }}
        onPointerDown={(event) => {
          event.stopPropagation();
          takeOver();
        }}
        onTouchStart={takeOver}
        onKeyDown={(event) => {
          if (
            ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)
          )
            takeOver();
        }}
      >
        {text}
      </div>
      {open && (
        <button
          type="button"
          className="ao-speech__open"
          onClick={(event) => {
            event.stopPropagation();
            onSelect();
          }}
        >
          会話を開く
        </button>
      )}
    </div>
  );
};
