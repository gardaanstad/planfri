"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, History, LoaderCircle } from "lucide-react";
import { apiRequest } from "../lib/api-client";
import { cn } from "../lib/cn";
import { isPost, type Project, type ProjectUpdate } from "../lib/data";
import {
  type ProjectHistory as History_,
  type Revision,
  revisionAuthor,
  revisionLabel,
} from "../lib/history";
import { profileHref } from "../lib/profiles";
import { openProfile } from "../lib/profile-overlay";
import { underHeaderGap } from "../lib/ui";
import EmptyState from "./empty-state";
import { PanelHeader } from "./panel";
import { changedFields, fields, type FieldId } from "./project-edit";
import RelativeTime from "./relative-time";
import { FieldDiff } from "./suggestion-list";

/** A project without its posts: those are told apart, as news. */
const withoutPosts = (project: Project): Project => ({
  ...project,
  updates: project.updates.filter((update) => !isPost(update)),
});

type PostChange = { kind: "added" | "removed" | "edited"; post: ProjectUpdate };

function postChanges(before: Project, after: Project): PostChange[] {
  const was = new Map(before.updates.filter(isPost).map((post) => [post.id, post]));
  const now = after.updates.filter(isPost);
  const changes: PostChange[] = [];
  for (const post of now) {
    const old = was.get(post.id);
    if (!old) changes.push({ kind: "added", post });
    else if (JSON.stringify(old) !== JSON.stringify(post))
      changes.push({ kind: "edited", post });
    was.delete(post.id);
  }
  for (const post of was.values()) changes.push({ kind: "removed", post });
  return changes;
}

const postWords: Record<PostChange["kind"], string> = {
  added: "Ny oppdatering",
  removed: "Oppdatering fjernet",
  edited: "Oppdatering endret",
};

/** What a revision changed from the one before it. */
function changesOf(revision: Revision, before: Revision | undefined) {
  if (!before)
    return { fields: [] as FieldId[], posts: [] as PostChange[] };
  return {
    fields: changedFields(withoutPosts(revision.data), withoutPosts(before.data)),
    posts: postChanges(before.data, revision.data),
  };
}

function Author({ revision }: { revision: Revision }) {
  const author = revisionAuthor(revision);
  if (!author) return null;
  const { username } = author;
  if (username) {
    return (
      <a
        href={profileHref(username)}
        className="font-medium text-ink-soft hover:underline hover:underline-offset-3"
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          openProfile(username);
        }}
      >
        @{username}
      </a>
    );
  }
  return (
    <span>
      {author.name}
      {/* Moderators see which of them it was. */}
      {revision.by && <span className="text-muted"> (@{revision.by})</span>}
    </span>
  );
}

function Entry({
  revision,
  before,
  newest,
  open,
  onToggle,
}: {
  revision: Revision;
  before: Revision | undefined;
  newest: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const changes = changesOf(revision, before);
  const count = changes.fields.length + changes.posts.length;
  const summary =
    revision.kind === "baseline"
      ? "Slik prosjektet sto da Planfri begynte å føre endringer"
      : revision.kind === "create"
        ? "Lagt til på Planfri"
        : count
            ? [
                ...changes.fields.map((field) => fields[field].label),
                ...changes.posts.map((change) => postWords[change.kind]),
              ].join(", ")
            : before
              ? "Ingen synlige endringer"
              : "";
  const expandable = count > 0;
  const id = `revision-${revision.id}`;
  return (
    <li className="py-3" data-revision={revision.kind} data-revision-id={revision.id}>
      <button
        type="button"
        className={cn(
          "group/rev relative flex w-full items-start gap-3 text-left",
          "after:absolute after:-inset-x-2 after:-inset-y-1.5",
          !expandable && "cursor-default",
        )}
        aria-expanded={expandable ? open : undefined}
        aria-controls={expandable ? id : undefined}
        disabled={!expandable}
        onClick={onToggle}
      >
        <span className="min-w-0 flex-1">
          <span className="block text-ui font-medium text-ink">
            {revisionLabel(revision)}
            {newest && (
              <span className="ml-1.5 text-xs font-normal text-muted">Nå</span>
            )}
          </span>
          {summary && (
            <span className="mt-0.5 block text-ui leading-snug text-ink-soft">
              {summary}
            </span>
          )}
        </span>
        {expandable && (
          <ChevronDown
            size={16}
            aria-hidden="true"
            className={cn(
              "mt-0.5 shrink-0 text-muted transition-transform duration-150 group-hover/rev:text-ink motion-reduce:transition-none",
              open && "rotate-180",
            )}
          />
        )}
      </button>
      <p className="relative mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-xs text-muted">
        <RelativeTime date={revision.at} withYear />
        {revisionAuthor(revision) && (
          <>
            <span aria-hidden="true">·</span>
            <Author revision={revision} />
          </>
        )}
      </p>
      {open && expandable && (
        <div id={id} className="mt-3">
          {count > 0 && before && (
            <ul className="divide-y divide-border" aria-label="Endringer">
              {changes.fields.map((field) => (
                <li key={field} className="py-3 first:pt-0" data-field={field}>
                  <h3 className="mb-1.5 text-xs font-medium text-ink">
                    {fields[field].label}
                  </h3>
                  <FieldDiff field={field} before={before.data} after={revision.data} />
                </li>
              ))}
              {changes.posts.map(({ kind, post }) => (
                <li key={post.id} className="py-3 first:pt-0" data-post-change={kind}>
                  <h3 className="mb-1 text-xs font-medium text-ink">{postWords[kind]}</h3>
                  <p className="text-ui text-ink-soft">{post.title}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * A project's history as a view in its panel: each change, newest first,
 * with when, who, and what changed field by field.
 */
export default function ProjectHistory({
  project,
}: {
  project: Project;
}) {
  const [history, setHistory] = useState<History_ | null>();
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<History_>(
      `/api/history?project=${encodeURIComponent(project.id)}`,
      { signal: controller.signal },
    )
      .then((loaded) => {
        setHistory(loaded);
        // The latest change opens with the view.
        const latest = loaded.revisions[0];
        if (latest) setOpened((opened) => (opened.size ? opened : new Set([latest.id])));
      })
      .catch(() => {
        if (!controller.signal.aborted) setHistory(null);
      });
    return () => controller.abort();
    // The project's own edits read it afresh.
  }, [project.id, project.updated]);

  const revisions = history?.revisions ?? [];
  return (
    <article
      className="flex h-full min-h-0 flex-1 flex-col"
      aria-labelledby="project-history-title"
      data-project-history=""
    >
      <PanelHeader id="project-history-title" title="Endringer" headingRef={heading} />
      <div
        className={cn(
          "min-h-0 flex-1 overflow-y-auto overscroll-contain px-4.5 pb-8 scrollbar-thin md:px-gutter-scroll",
          underHeaderGap,
        )}
        data-drawer-scroll
      >
        <p className="text-ui text-muted">{project.title}</p>
        {history === undefined ? (
          <p
            role="status"
            className="flex min-h-48 items-center justify-center gap-2 text-sm text-muted"
          >
            <LoaderCircle
              size={18}
              className="animate-spin text-muted motion-reduce:animate-none"
              aria-hidden="true"
            />
            Henter endringene …
          </p>
        ) : history === null ? (
          <EmptyState
            icon={<History size={24} />}
            title="Kunne ikke hente endringene"
            description="Prøv igjen om litt."
          />
        ) : !revisions.length ? (
          <EmptyState
            icon={<History size={24} />}
            title="Ingen endringer ennå"
            description="Endringer i prosjektet vises her fra de blir gjort."
          />
        ) : (
          <ol className="mt-2 divide-y divide-border" aria-label="Endringer">
            {revisions.map((revision, index) => (
              <Entry
                key={revision.id}
                revision={revision}
                before={revisions[index + 1]}
                newest={index === 0}
                open={opened.has(revision.id)}
                onToggle={() =>
                  setOpened((opened) => {
                    const next = new Set(opened);
                    if (next.has(revision.id)) next.delete(revision.id);
                    else next.add(revision.id);
                    return next;
                  })
                }
              />
            ))}
            {history.more && (
              <li className="py-3 text-xs text-muted">Eldre endringer vises ikke.</li>
            )}
          </ol>
        )}
      </div>
    </article>
  );
}
