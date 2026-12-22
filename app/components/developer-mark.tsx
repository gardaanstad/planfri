import { cx } from "../lib/cn";
import { developerInitials, developerTone } from "../lib/developer-profiles";
import { avatarTone } from "../lib/ui";

const sizes = {
  "2xs": "size-5 rounded-[5px] text-[9px]",
  xs: "size-6 rounded-md text-2xs",
  sm: "size-9 rounded-lg text-xs",
  lg: "size-16 rounded-2xl text-xl max-sm:size-13 max-sm:text-lg",
};

/**
 * A developer's mark: its logo where Planfri has one, else its initials on
 * its tone, as a member's avatar is drawn. The logo comes drawn on a square
 * tile of its own, white or the logo's own ground, with its margins
 * (scripts/research-logos.ts), so it fills the mark in both themes.
 */
export default function DeveloperMark({
  slug,
  name,
  logo,
  size = "lg",
  className,
}: {
  slug: string;
  name: string;
  logo?: string;
  size?: keyof typeof sizes;
  className?: string;
}) {
  if (logo)
    return (
      <img
        src={logo}
        alt=""
        loading="lazy"
        decoding="async"
        className={cx("shrink-0 border border-border bg-white object-cover", sizes[size], className)}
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
