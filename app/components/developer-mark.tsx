import { cx } from "../lib/cn";
import { developerInitials, developerProfile, developerTone } from "../lib/developer-profiles";
import { avatarTone } from "../lib/ui";

const sizes = {
  xs: "size-6 rounded-md text-2xs",
  sm: "size-9 rounded-lg text-xs",
  lg: "size-16 rounded-2xl text-xl max-sm:size-13 max-sm:text-lg",
};

/**
 * A developer's mark: its logo where its profile names one, else its
 * initials on its tone, as a member's avatar is drawn.
 */
export default function DeveloperMark({
  slug,
  name,
  size = "lg",
  className,
}: {
  slug: string;
  name: string;
  size?: keyof typeof sizes;
  className?: string;
}) {
  const { logo } = developerProfile(slug);
  if (logo)
    return (
      <img
        src={logo}
        alt=""
        className={cx("shrink-0 border border-border bg-surface object-contain p-1.5", sizes[size], className)}
        data-developer-mark="logo"
      />
    );
  return (
    <span
      aria-hidden="true"
      className={cx(
        "grid shrink-0 place-items-center font-semibold tracking-[-0.02em]",
        avatarTone[developerTone(slug)],
        sizes[size],
        className,
      )}
      data-developer-mark="initials"
    >
      {developerInitials(name)}
    </span>
  );
}
