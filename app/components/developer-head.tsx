import { ArrowUpRight } from "lucide-react";
import DeveloperMark from "./developer-mark";
import type { DeveloperProfile } from "../lib/developer-profiles";
import { cx } from "../lib/cn";
import { textLink } from "../lib/ui";

/**
 * A developer's page's head: its mark, its name, and under it what kind of
 * body it is, its facts and its site, as its profile has them.
 */
export default function DeveloperHead({
  slug,
  name,
  profile,
}: {
  slug: string;
  name: string;
  profile: DeveloperProfile;
}) {
  const line = [profile.fullName !== name && profile.fullName, profile.kind].filter(Boolean);
  return (
    <div className="flex items-center gap-4" data-developer-head={slug}>
      <DeveloperMark slug={slug} name={name} />
      <div className="min-w-0">
        <h1 id="collection-title" className="text-display text-balance text-ink">
          {name}
        </h1>
        {(line.length > 0 || profile.facts?.length || profile.website) && (
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted" data-developer-facts="">
            {line.length > 0 && <span>{line.join(" · ")}</span>}
            {profile.facts?.map((fact) => (
              <span key={fact.label}>
                {fact.label} <span className="text-ink-soft">{fact.value}</span>
              </span>
            ))}
            {profile.website && (
              <a
                href={profile.website}
                target="_blank"
                rel="noreferrer"
                className={cx("inline-flex items-center gap-0.5 font-medium text-ink", textLink)}
              >
                {new URL(profile.website).hostname.replace(/^www\./, "")}
                <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            )}
          </p>
        )}
      </div>
    </div>
  );
}
