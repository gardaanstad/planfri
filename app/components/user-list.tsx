"use client";
import { useEffect, useMemo, useState } from "react";
import { ArrowDownUp, ShieldCheck, UsersRound } from "lucide-react";
import { apiRequest } from "../lib/api-client";
import { formatDateYear } from "../lib/data";
import type { UserRow } from "../lib/server/user-list";
import { cx } from "../lib/cn";
import { panelScroll, sortChoice, underHeader } from "../lib/ui";
import { wash } from "./activity-feed";
import ChoiceSelect from "./choice-select";
import EmptyState, { LoadingState } from "./empty-state";
import { PanelHeader } from "./panel";
import ProfileAvatar from "./profile-avatar";
import RelativeTime from "./relative-time";

type Sort = "joined" | "active" | "contributions";

const time = (date: string | null) => (date ? Date.parse(date) : 0);
const contributions = (row: UserRow) => row.comments + row.suggestions;
const sorts: Record<Sort, (a: UserRow, b: UserRow) => number> = {
  joined: (a, b) => time(b.joined) - time(a.joined),
  active: (a, b) => time(b.lastSeen) - time(a.lastSeen),
  contributions: (a, b) =>
    contributions(b) - contributions(a) || b.votes - a.votes || time(b.lastSeen) - time(a.lastSeen),
};

const counted = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** What a user has done, the counts they have, in a line. */
function summary(row: UserRow) {
  return [
    row.comments && counted(row.comments, "kommentar", "kommentarer"),
    row.score && `${row.score} poeng`,
    row.votes && counted(row.votes, "stemme", "stemmer"),
    row.suggestions &&
      `${counted(row.suggestions, "forslag", "forslag")}${row.approved ? ` (${row.approved} godkjent)` : ""}`,
    row.saved && `${row.saved} lagret`,
    row.opened && `${row.opened} åpnet`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Moderators: every registered user, newest first, with when they joined,
 * when they were last signed in and what they've done. A row opens the
 * user's profile. Self-contained inside a titled `Panel`.
 */
export default function UserList({ onOpenProfile }: { onOpenProfile: (username: string) => void }) {
  const [users, setUsers] = useState<UserRow[] | "error" | null>(null);
  const [sort, setSort] = useState<Sort>("joined");
  useEffect(() => {
    let current = true;
    apiRequest<UserRow[]>("/api/users")
      .then((rows) => current && setUsers(rows))
      .catch(() => current && setUsers("error"));
    return () => {
      current = false;
    };
  }, []);
  const sorted = useMemo(
    () => (Array.isArray(users) ? [...users].sort(sorts[sort]) : []),
    [users, sort],
  );
  // Read in the browser: the list only loads there.
  const [now] = useState(() => Date.now());
  const active = sorted.filter((row) => now - time(row.lastSeen) < 30 * 86_400_000).length;

  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-labelledby="users-title" data-users="">
      <PanelHeader id="users-title" title="Brukere" />
      <div className={cx(panelScroll, underHeader)} data-drawer-scroll>
        {users === null ? (
          <LoadingState className="py-10">Henter brukerne …</LoadingState>
        ) : users === "error" ? (
          <EmptyState
            level={2}
            icon={<UsersRound size={24} />}
            title="Kunne ikke hente brukerne"
            description="Prøv igjen om litt."
          />
        ) : (
          <>
            {/* How many, then the order, as a list's count row. */}
            <div className="flex min-h-11 items-center gap-3" data-count-row="">
              <p className="min-w-0 truncate text-ui text-muted tabular-nums" data-users-count="">
                {counted(sorted.length, "bruker", "brukere")} · {active} aktive siste 30 dager
              </p>
              {sorted.length > 1 && (
                <ChoiceSelect
                  label="Sorter brukere"
                  value={sort}
                  className={cx(sortChoice, "ml-auto")}
                  menuAlign="end"
                  icon={<ArrowDownUp size={14} />}
                  onChange={(value) => setSort(value as Sort)}
                  options={[
                    { value: "joined", label: "Nyeste" },
                    { value: "active", label: "Sist aktiv" },
                    { value: "contributions", label: "Mest bidrag" },
                  ]}
                />
              )}
            </div>
            <ol aria-label="Brukere">
              {sorted.map((row) => (
                <UserItem key={row.id} row={row} onOpen={onOpenProfile} />
              ))}
            </ol>
          </>
        )}
      </div>
    </section>
  );
}

function UserItem({ row, onOpen }: { row: UserRow; onOpen: (username: string) => void }) {
  const done = summary(row);
  const name = row.username;
  return (
    <li
      className={cx(
        "relative isolate border-b border-border py-3",
        name &&
          cx(
            wash,
            "before:inset-y-1.5 hover:before:bg-ink/[0.05] pointer-coarse:active:before:bg-ink/[0.05] dark:hover:before:bg-surface-muted/65 dark:pointer-coarse:active:before:bg-surface-muted/65",
          ),
      )}
      data-user-row={name ?? row.id}
    >
      {name && (
        <button
          type="button"
          className={cx(
            "absolute inset-x-[-12px] inset-y-0 z-1 outline-none max-md:inset-x-[-8px]",
            "after:absolute after:inset-x-0 after:inset-y-1.5 after:rounded-xl focus-visible:after:outline-2 focus-visible:after:outline-focus",
          )}
          aria-label={name}
          data-press=""
          onClick={() => onOpen(name)}
        />
      )}
      <div className="grid grid-cols-[32px_minmax(0,1fr)] gap-x-3" aria-hidden={name ? true : undefined}>
        <ProfileAvatar name={name ?? "?"} className="size-8 text-sm" />
        <div className="min-w-0">
          <p className="flex min-w-0 items-center gap-1 text-ui leading-5">
            <span className={cx("truncate font-medium", name ? "text-ink" : "text-muted")}>
              {name ?? "Uten brukernavn"}
            </span>
            {row.moderator && (
              <ShieldCheck size={13} className="shrink-0 text-muted" aria-label="Moderator" />
            )}
          </p>
          <p className="truncate text-xs leading-4.5 text-muted">
            Ble med {formatDateYear(row.joined)}
            {row.location && ` · ${row.location}`}
            {row.lastSeen && (
              <>
                {" "}· aktiv <RelativeTime date={row.lastSeen} mode="relative" />
              </>
            )}
          </p>
          {done && (
            <p className="mt-0.5 text-xs leading-4.5 text-ink-soft tabular-nums">{done}</p>
          )}
        </div>
      </div>
    </li>
  );
}
