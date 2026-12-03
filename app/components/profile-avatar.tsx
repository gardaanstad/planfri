import { cx } from "../lib/cn";
import { avatarTone } from "../lib/ui";

export default function ProfileAvatar({
  name,
  tone = "sage",
  className = "size-12 text-lg",
}: {
  name: string;
  tone?: keyof typeof avatarTone;
  /** Its size and type size, with whatever else: `size-12 text-lg` by default. */
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        "inline-grid shrink-0 place-items-center rounded-full font-semibold",
        avatarTone[tone],
        className,
      )}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}
