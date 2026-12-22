import type { ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import { startCard, startName, startOwn, startPicture, startWaiting } from "../lib/ui";

/** A way to start a drawing, shown as what it gives (`startCard`): a small picture over its name; `own`, from nothing. */
export function StartCard({
  name,
  picture,
  own = false,
  busy = false,
  waiting = false,
  onPress,
  onOver,
  ...data
}: {
  name: string;
  picture: ReactNode;
  own?: boolean;
  /** Pressed, and on its way: its picture spins. */
  busy?: boolean;
  /** What it stands for is on its way by itself: its picture pulses until it can be pressed. */
  waiting?: boolean;
  onPress?: () => void;
  /** Under the pointer or in focus, and no longer: what it stands for picked out elsewhere. */
  onOver?: (over: boolean) => void;
  [data: `data-${string}`]: string | boolean | undefined;
}) {
  return (
    <button
      type="button"
      className={waiting ? startWaiting : own ? startOwn : startCard}
      onClick={onPress}
      disabled={busy || waiting}
      aria-busy={busy || waiting || undefined}
      onPointerEnter={onOver && (() => onOver(true))}
      onPointerLeave={onOver && (() => onOver(false))}
      onFocus={onOver && (() => onOver(true))}
      onBlur={onOver && (() => onOver(false))}
      {...data}
    >
      <span className={startPicture}>{busy ? <LoaderCircle size={20} className="animate-spin" aria-hidden="true" /> : waiting ? <span className="size-full bg-surface-muted motion-safe:animate-pulse" /> : picture}</span>
      <span className={startName}>{name}</span>
    </button>
  );
}
