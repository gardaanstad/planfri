"use client";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Bell } from "lucide-react";
import { apiRequest } from "../lib/api-client";
import { alertKind, type Alert, type AlertPage } from "../lib/alerts";
import { cx } from "../lib/cn";
import {
  button,
  keyboardFocused,
  panelScroll,
  textButton,
  textTone,
  underHeader,
} from "../lib/ui";
import { Entry, wash, type FeedTarget } from "./activity-feed";
import { useAuth } from "./auth-provider";
import { useCommunity } from "./community-provider";
import EmptyState, { LoadingState } from "./empty-state";
import { PanelHeader } from "./panel";

type Loaded = { alerts: Alert[]; more?: string };

const post = (body: unknown) =>
  apiRequest("/api/alerts", { method: "POST", body: JSON.stringify(body) });

// The newest page as last read, and whose, so the list opens at once at
// its height, read again as it opens.
let cached: { user: string; loaded: Loaded } | null = null;
let fetching: Promise<void> | null = null;
let fetchedAt = 0;
/**
 * Reads the newest page ahead, without marking it seen: the desktop's bell
 * calls it as the pointer comes, so its dropdown opens already filled.
 */
export function prefetchAlerts(user: string) {
  // Once in a while, not at every pass over the bell.
  if (cached?.user === user && Date.now() - fetchedAt < 15_000) return;
  fetchedAt = Date.now();
  fetching ??= apiRequest<AlertPage>("/api/alerts")
    .then((page) => {
      cached = { user, loaded: page };
    })
    .catch(() => {
      /* The list reads it as it opens. */
    })
    .finally(() => {
      fetching = null;
    });
}

export default function AlertList({
  onOpen,
  onHover,
  popup = false,
}: {
  onOpen: (projectId: string, target: FeedTarget) => void;
  onHover?: (id: string, hovering: boolean) => void;
  popup?: boolean;
}) {
  const { activity, alerts: unseen, refresh } = useCommunity();
  const user = useAuth().user?.id ?? "";
  const [state, setState] = useState<Loaded | "error" | null>(() =>
    cached?.user === user ? cached.loaded : null,
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const marked = useRef(false);
  // What was read here: a read that was asked for before these were marked
  // may answer after, and mustn't mark them unread again.
  const readHere = useRef<{ ids: Set<string>; until?: string }>({ ids: new Set() });
  const withReadHere = (page: Loaded): Loaded => {
    const { ids, until } = readHere.current;
    if (!ids.size && !until) return page;
    return {
      ...page,
      alerts: page.alerts.map((item) =>
        !item.read && (ids.has(item.id) || (until !== undefined && item.date <= until))
          ? { ...item, read: true }
          : item,
      ),
    };
  };
  const unseenRef = useRef(unseen);
  const shownRef = useRef(state);
  useEffect(() => {
    unseenRef.current = unseen;
    shownRef.current = state;
  });

  // The newest page again whenever the community's comments change (its
  // polling, a return to the tab), with no timer of its own; older pages
  // already shown stay under it.
  useEffect(() => {
    let current = true;
    void apiRequest<AlertPage>("/api/alerts")
      .then(async (read) => {
        if (!current) return;
        const page = { ...read, ...withReadHere(read) };
        setState((state) => {
          if (!state || state === "error") return page;
          const ids = new Set(page.alerts.map((item) => item.id));
          const older = state.alerts.filter((item) => !ids.has(item.id));
          const last = page.alerts.at(-1);
          // Older pages hold on below the newest, as they were.
          return last && page.more
            ? {
                alerts: [
                  ...page.alerts,
                  ...older.filter((item) => item.date <= last.date),
                ],
                more: state.more,
              }
            : page;
        });
        // Seen once shown: the first time, then only if more came since.
        if (marked.current && unseenRef.current === 0) return;
        marked.current = true;
        await post({ action: "seen", until: page.readAt });
        await refresh();
      })
      .catch(() => {
        if (current) setState((state) => state ?? "error");
      });
    return () => {
      current = false;
    };
  }, [activity, refresh]);

  const markRead = useCallback((ids: "all" | string) => {
    if (ids === "all") {
      // Everything shown so far: what's newer than the newest is news.
      const shown = shownRef.current;
      readHere.current.until =
        shown && shown !== "error" && shown.alerts.length
          ? shown.alerts.reduce((newest, item) => (item.date > newest ? item.date : newest), "")
          : new Date().toISOString();
    } else readHere.current.ids.add(ids);
    setState((state) =>
      state && state !== "error"
        ? {
            ...state,
            alerts: state.alerts.map((item) =>
              ids === "all" || item.id === ids ? { ...item, read: true } : item,
            ),
          }
        : state,
    );
    void post(
      ids === "all" ? { action: "read-all" } : { action: "read", id: ids },
    ).catch(() => {
      /* Shown read here; the next read tells the truth. */
    });
  }, []);
  const open = useCallback(
    (alert: Alert) => {
      if (!alert.read) markRead(alert.id);
      // A suggested project turned down has nowhere to go: it's only read.
      if (alert.projectId) onOpen(alert.projectId, alertKind(alert.kind).target(alert));
    },
    [markRead, onOpen],
  );
  async function showOlder() {
    if (!state || state === "error" || !state.more) return;
    setLoadingMore(true);
    try {
      const page = await apiRequest<AlertPage>(
        `/api/alerts?before=${encodeURIComponent(state.more)}`,
      );
      setState((state) =>
        state && state !== "error"
          ? { alerts: [...state.alerts, ...page.alerts], more: page.more }
          : state,
      );
    } catch {
      /* The button stays to try again. */
    } finally {
      setLoadingMore(false);
    }
  }

  // Kept for the next time it opens.
  useEffect(() => {
    if (state && state !== "error") cached = { user, loaded: state };
  }, [state, user]);

  const loaded = state && state !== "error" ? state : null;
  const unread = loaded?.alerts.filter((item) => !item.read).length ?? 0;
  return (
    <section
      className="flex min-h-0 flex-1 flex-col"
      aria-labelledby="alerts-title"
      data-alerts=""
    >
      {popup ? (
        // The button that opened it already says what it is.
        <h2 id="alerts-title" className="sr-only">
          Varsler
        </h2>
      ) : (
        <PanelHeader id="alerts-title" title="Varsler" />
      )}
      <div
        className={
          popup
            ? // The last row's rule gives way to the foot's.
              "scroller min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 [&_li:last-child]:border-b-0"
            : cx(panelScroll, underHeader)
        }
        data-drawer-scroll
      >
        {state === null ? (
          <LoadingState className="py-10">Henter varslene …</LoadingState>
        ) : state === "error" ? (
          <EmptyState
            level={2}
            icon={<Bell size={24} />}
            title="Kunne ikke hente varslene"
            description="Prøv igjen om litt."
          />
        ) : state.alerts.length === 0 ? (
          <EmptyState
            level={2}
            icon={<Bell size={24} />}
            title="Ingen varsler ennå"
            description="Lagre et prosjekt eller følg et sted, så får du vite når noe endrer seg."
          />
        ) : (
          <>
            {/* A count row, as Lagret's and the comments' heads; in the
                popup, its foot marks them read instead. */}
            {unread > 0 && !popup && (
              <div className="-mr-2 flex min-h-11 items-center justify-between gap-3 text-ui text-muted">
                <span>{unread} {unread === 1 ? "ulest" : "uleste"}</span>
                <button
                  type="button"
                  className={button(textTone, "min-h-11 rounded-lg px-2 text-ui")}
                  onClick={() => markRead("all")}
                >
                  Merk alle som lest
                </button>
              </div>
            )}
            <ol aria-label="Varsler">
              {state.alerts.map((alert) => (
                <AlertRow
                  key={alert.id}
                  alert={alert}
                  onOpen={open}
                  onHover={onHover}
                />
              ))}
            </ol>
            {state.more && (
              <div className={cx("flex justify-center pt-3", popup && "pb-3")}>
                <button
                  type="button"
                  className={textButton}
                  disabled={loadingMore}
                  onClick={() => void showOlder()}
                >
                  {loadingMore ? "Henter …" : "Vis eldre"}
                </button>
              </div>
            )}
          </>
        )}
      </div>
      {popup && unread > 0 && (
        <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-t border-border pr-2 pl-4 text-ui">
          {/* Those not yet opened, until they're marked read. */}
          <span className="text-muted" data-alerts-unread="">
            {unread} {unread === 1 ? "ulest" : "uleste"}
          </span>
          <button
            type="button"
            className="h-8 rounded-lg px-2 font-medium text-ink hover:bg-ink/[0.05]"
            onClick={() => markRead("all")}
          >
            Merk alle som lest
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * One alert, as a comment reads in "Nytt": its project quietly on top, the
 * actor's avatar (or the kind's icon), the headline and when, the words, then
 * a quiet quote. The whole row opens it.
 */
const AlertRow = memo(function AlertRow({
  alert,
  onOpen,
  onHover,
}: {
  alert: Alert;
  onOpen: (alert: Alert) => void;
  onHover?: (id: string, hovering: boolean) => void;
}) {
  const kind = alertKind(alert.kind);
  const headline = kind.headline(alert);
  const body = kind.body?.(alert);
  const quote = kind.quote?.(alert);
  const fresh = !alert.read;
  const said = [headline.actor, headline.text].filter(Boolean).join(" ");
  const { projectId } = alert;
  const hover = (on: boolean) => projectId && onHover?.(projectId, on);
  return (
    <li
      className={cx(
        "relative isolate border-b border-border py-3.5",
        wash,
        "before:inset-y-1.5 hover:before:bg-ink/[0.05] pointer-coarse:active:before:bg-ink/[0.05] dark:hover:before:bg-surface-muted/65 dark:pointer-coarse:active:before:bg-surface-muted/65",
      )}
      data-alert={alert.id}
      data-alert-kind={alert.kind}
      data-unread={fresh || undefined}
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse") hover(true);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") hover(false);
      }}
      onFocus={(e) => {
        if (keyboardFocused(e.target)) hover(true);
      }}
      onBlur={() => hover(false)}
    >
      <button
        type="button"
        className={cx(
          // The whole row, to the dividers, as Nytt's rows.
          "absolute inset-x-[-12px] inset-y-0 z-1 outline-none max-md:inset-x-[-8px]",
          "after:absolute after:inset-x-0 after:inset-y-1.5 after:rounded-xl focus-visible:after:outline-2 focus-visible:after:outline-focus",
        )}
        aria-label={`${said}, ${alert.projectTitle}${fresh ? ", ulest" : ""}`}
        data-press=""
        onClick={() => onOpen(alert)}
      />
      <div aria-hidden="true">
        <p className="mb-2 truncate text-xs leading-4 text-muted">
          {alert.projectTitle}
        </p>
        <Entry
          author={headline.actor}
          icon={kind.icon}
          head={
            headline.actor ? (
              <>
                {headline.actor}{" "}
                <span className="font-normal text-muted">{headline.text}</span>
              </>
            ) : (
              headline.text
            )
          }
          date={alert.date}
          fresh={fresh}
        >
          {body}
        </Entry>
        {quote && (
          <p className="mt-1.5 truncate pl-7.5 text-xs leading-4 text-muted">
            {quote}
          </p>
        )}
      </div>
    </li>
  );
});
