"use client";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Bell, LoaderCircle } from "lucide-react";
import { apiRequest } from "../lib/api-client";
import { alertKind, type Alert, type AlertPage } from "../lib/alerts";
import { cn } from "../lib/cn";
import { keyboardFocused, textButton, underHeader } from "../lib/ui";
import { Entry, wash, type FeedTarget } from "./activity-feed";
import { useCommunity } from "./community-provider";
import EmptyState from "./empty-state";
import { PanelHeader } from "./panel";

type Loaded = { alerts: Alert[]; more?: string };

const post = (body: unknown) =>
  apiRequest("/api/alerts", { method: "POST", body: JSON.stringify(body) });

/**
 * "Varsler": the member's alerts, newest first, each read through its
 * kind's entry in `alertKinds` and laid out as a comment in "Nytt". Opening
 * it marks them seen, clearing the account's badge; a row keeps its unread
 * dot until it's opened. Self-contained inside a titled `Panel`.
 */
export default function AlertList({
  onOpen,
  onHover,
}: {
  onOpen: (projectId: string, target: FeedTarget) => void;
  onHover?: (id: string, hovering: boolean) => void;
}) {
  const { activity, alerts: unseen, refresh } = useCommunity();
  const [state, setState] = useState<Loaded | "error" | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const marked = useRef(false);
  const unseenRef = useRef(unseen);
  useEffect(() => {
    unseenRef.current = unseen;
  });

  // The newest page again whenever the community's comments change (its
  // polling, a return to the tab), with no timer of its own; older pages
  // already shown stay under it.
  useEffect(() => {
    let current = true;
    void apiRequest<AlertPage>("/api/alerts")
      .then(async (page) => {
        if (!current) return;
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
      onOpen(alert.projectId, alertKind(alert.kind).target(alert));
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

  const loaded = state && state !== "error" ? state : null;
  const unread = loaded?.alerts.filter((item) => !item.read).length ?? 0;
  return (
    <section
      className="flex min-h-0 flex-1 flex-col"
      aria-labelledby="alerts-title"
      data-alerts=""
    >
      <PanelHeader id="alerts-title" title="Varsler" />
      <div
        className={cn(
          "min-h-0 flex-1 overflow-y-auto overscroll-contain px-4.5 pb-8 scrollbar-thin md:px-gutter-scroll",
          underHeader,
        )}
        data-drawer-scroll
      >
        {state === null ? (
          <p
            role="status"
            className="flex items-center justify-center gap-2 py-10 text-sm text-muted"
          >
            <LoaderCircle
              size={18}
              className="animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
            Henter varslene …
          </p>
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
            description="Når noen svarer på kommentarene dine, ser du det her."
          />
        ) : (
          <>
            {/* A count row, as Lagret's and the comments' heads. */}
            {unread > 0 && (
              <div className="-mr-2 flex min-h-11 items-center justify-between gap-3 text-ui text-muted">
                <span>{unread} {unread === 1 ? "ulest" : "uleste"}</span>
                <button
                  type="button"
                  className={cn(textButton, "text-ui")}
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
              <div className="flex justify-center pt-3">
                <button
                  type="button"
                  className={cn(textButton, "text-sm")}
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
  return (
    <li
      className={cn(
        "relative isolate border-b border-border py-3.5",
        wash,
        "before:inset-y-1.5 hover:before:bg-ink/[0.05] pointer-coarse:active:before:bg-ink/[0.05] dark:hover:before:bg-surface-muted/65 dark:pointer-coarse:active:before:bg-surface-muted/65",
      )}
      data-alert={alert.id}
      data-alert-kind={alert.kind}
      data-unread={fresh || undefined}
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse") onHover?.(alert.projectId, true);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") onHover?.(alert.projectId, false);
      }}
      onFocus={(e) => {
        if (keyboardFocused(e.target)) onHover?.(alert.projectId, true);
      }}
      onBlur={() => onHover?.(alert.projectId, false)}
    >
      <button
        type="button"
        className={cn(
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
