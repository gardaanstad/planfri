"use client";
import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useAuth } from "./auth-provider";
import { ApiError, apiRequest } from "../lib/api-client";
import {
  commentListUrl,
  projectComments,
  type CommentList,
  type CommunityData,
  type MutationResult,
} from "../lib/community";
import type { CommunityMutation } from "../lib/community-rules";
import type { Comment, ListProject, Project } from "../lib/data";
import { listProject, recordUrl, withRecord } from "../lib/list-project";
import { early } from "../lib/early";
import { afterMap, dataArrived } from "../lib/page-data";
import {
  changesUrl,
  decodeList,
  firstPartUrl,
  keepHeld,
  type ListChanges,
  listUrl,
  restUrl,
  lacks,
  withChanges,
  wholeOf,
  withRest,
  type WireList,
} from "../lib/project-wire";
import type { ProjectsToCome } from "../lib/projects-to-come";
import { withProgrammes } from "../lib/programmes";
import { retrying } from "../lib/retrying";
import type { SuggestionInput, SuggestionMutation } from "../lib/suggestions";

type CommentLists = Partial<Record<CommentList, Comment[]>>;
type CommunityContext = Omit<CommunityData, "votes"> & {
  /**
   * Until all the projects are in, what's said of them: `projects` are then
   * those the page opened with alone (see lib/server/first-projects.ts).
   */
  toCome: ProjectsToCome | null;
  mutate: (mutation: CommunityMutation) => Promise<void>;
  /**
   * Saves a change to a project, made to it as it stands: `change` is given
   * its record, and again if someone saves it before this does, so nobody's
   * work is undone. `membership` as in the mutation.
   */
  editProject: (
    id: string,
    change: (current: Project) => Project,
    membership?: boolean,
  ) => Promise<void>;
  refresh: () => Promise<void>;
  /** Sends a member's suggestion to the moderation queue. */
  suggest: (suggestion: SuggestionInput) => Promise<void>;
};
/** A project's full record, and the list's `rev` it was read for. */
type HeldRecord = { project: Project; rev: string | undefined };
/**
 * Projects' full records, read as they open (see `lib/list-project.ts`): a
 * context of its own, so a record arriving re-renders only what reads it.
 */
type RecordsContext = {
  records: Record<string, HeldRecord>;
  /** Reads a project's record, unless the one held is its list form's. */
  load: (project: ListProject) => void;
};
/**
 * The discussions: comment lists and the member's votes. A context of its
 * own, so loading a project's comments or casting a vote re-renders only
 * what reads them, not everything that reads the projects.
 */
type CommentsContext = {
  /** Comment lists loaded so far; read them with `useComments`. */
  comments: CommentLists;
  /** The member's votes, by comment, pending ones included. */
  votes: Record<string, number>;
  /** Keeps a list loaded and current while the returned cleanup is pending. */
  watch: (list: CommentList) => () => void;
};
// Returning to the tab reads again only if the last request is this old.
const STALE_AFTER = 30_000;
const Context = createContext<CommunityContext | null>(null);
const Comments = createContext<CommentsContext | null>(null);
const Records = createContext<RecordsContext | null>(null);
/** Reads a project's record and comments ahead, as it's about to open. */
const Prefetch = createContext<((project: ListProject) => void) | null>(null);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// Polling mostly returns what is already shown; keeping unchanged parts by
// reference spares the explorer and map from rebuilding on every read.
function reuse<T>(current: T, next: T) {
  return same(current, next) ? current : next;
}
/** A list with each of `changes` in it or not; the same one with none. */
function withOnes(list: string[], changes: Record<string, boolean>) {
  const entries = Object.entries(changes);
  if (!entries.length) return list;
  const next = new Set(list);
  for (const [item, on] of entries)
    if (on) next.add(item);
    else next.delete(item);
  return [...next];
}
type Held = Omit<CommunityData, "votes">;
/**
 * The community as the explorer polls it: the projects named by their
 * hash, read from their own address only when it moves.
 */
type CommunityPoll = Omit<CommunityData, "projects"> & { list: string };
/** The read laid over what's held, unchanged parts kept; `current` if all are. */
function merge(current: Held, next: Held): Held {
  const merged: Held = {
    projects: keepHeld(current.projects, next.projects),
    activity: reuse(current.activity, next.activity),
    saved: reuse(current.saved, next.saved),
    suggestions: next.suggestions,
    alerts: next.alerts,
    follows: reuse(current.follows, next.follows),
    checks: next.checks,
  };
  return (Object.keys(merged) as (keyof Held)[]).every(
    (key) => merged[key] === current[key],
  )
    ? current
    : merged;
}
/** A read without the member's votes, which the discussion's context holds. */
function withoutVotes(data: CommunityData): Held {
  const rest: Partial<CommunityData> = { ...data };
  delete rest.votes;
  return rest as Held;
}
/** Lists on their way, by address: a poll may name the one the page opened asking for. */
const listsRead = new Map<string, Promise<ListProject[]>>();
/** The projects at an address, read back (see `lib/project-wire.ts`). */
function readProjects(url: string) {
  let reading = listsRead.get(url);
  if (!reading) {
    reading = early(url)
      .then((response) => {
        if (!response.ok) throw new Error("Noe gikk galt. Prøv igjen.");
        return response.json() as Promise<WireList>;
      })
      .then(decodeList)
      .finally(() => listsRead.delete(url));
    listsRead.set(url, reading);
  }
  return reading;
}
/** The projects a hash names, for a page that holds none, or few: their first part, or whole where that's gone. */
const readFirst = (hash: string, whole: boolean) =>
  whole ? readProjects(listUrl(hash)) : readProjects(firstPartUrl(hash)).catch(() => readProjects(listUrl(hash)));
/** The hash of a list read, where it's its first part. */
const partOf = (hash: string, projects: ListProject[]) => (projects.some((project) => project.partial) ? hash : undefined);
/** What the list a hash names has that the one held hadn't. */
async function readChanges(hash: string, since: string): Promise<ListChanges> {
  const response = await fetch(changesUrl(hash, since));
  if (!response.ok) throw new Error("Noe gikk galt. Prøv igjen.");
  return response.json();
}
/** Reads `url`, or null if it's unchanged since the read tagged `etag`. */
async function readTagged<T>(url: string, etag: string | null | undefined) {
  const response = await fetch(url, {
    cache: "no-store",
    headers: etag ? { "If-None-Match": etag } : {},
  });
  if (response.status === 304) return null;
  if (!response.ok) throw new Error("Noe gikk galt. Prøv igjen.");
  return {
    data: (await response.json()) as T,
    etag: response.headers.get("ETag"),
  };
}
/** The lists a read's comment counts say have changed. */
function changedLists(
  lists: Iterable<CommentList>,
  before: Held["activity"],
  after: Held["activity"],
) {
  const same = (id: string) =>
    before[id]?.comments === after[id]?.comments &&
    before[id]?.recent === after[id]?.recent;
  const ids = new Set([...Object.keys(before), ...Object.keys(after)]);
  const any = [...ids].some((id) => !same(id));
  return [...lists].filter((list) =>
    list.startsWith("project:")
      ? !same(list.slice("project:".length))
      : // A member's own list changes with any discussion.
        any,
  );
}
export function CommunityProvider({
  children,
  initialData,
  initialList,
  initialToCome,
  initialWhole = false,
  initialTag,
  initialUserId,
  initialComments,
  initialRecords,
  shared = false,
  live = false,
}: {
  children: ReactNode;
  initialData: CommunityData;
  /**
   * The server tells open pages when the community changes
   * (`/api/community/live`, lib/server/live.ts): read then, rather than
   * polled each minute while the stream holds.
   */
  live?: boolean;
  /**
   * The page everyone shares (lib/shared-page.ts): read at once, as
   * Cloudflare may have kept it a while.
   */
  shared?: boolean;
  /** The hash that names the projects as the page was rendered, which polls compare. */
  initialList?: string;
  /** Given where `initialData` has only the projects the page opens on: the rest are read once it's live. */
  initialToCome?: ProjectsToCome;
  /** The rest are read whole, not in two parts: the page opens close in, on shapes as they are. */
  initialWhole?: boolean;
  /** Records the page was rendered with: its project's. */
  initialRecords?: Project[];
  /** The server's tag for `initialData`, so the first poll can come back empty. */
  initialTag?: string;
  initialUserId?: string;
  initialComments?: CommentLists;
}) {
  const { user } = useAuth();
  const [state, setState] = useState(() => ({
    data: withoutVotes(initialData),
    userId: initialUserId,
    toCome: initialToCome ?? null,
    /** The list held in its first part alone, by its hash, until the rest is in. */
    partOf: undefined as string | undefined,
  }));
  // The member's confirmed votes: held apart, so a vote changes only the
  // discussion's context.
  const [confirmedVotes, setConfirmedVotes] = useState(initialData.votes);
  const [comments, setComments] = useState<CommentLists>(
    initialComments ?? {},
  );
  const [records, setRecords] = useState<Record<string, HeldRecord>>(() => {
    const revs = new Map(
      initialData.projects.map((project) => [project.id, project.rev]),
    );
    return Object.fromEntries(
      (initialRecords ?? []).map((project) => [
        project.id,
        { project, rev: revs.get(project.id) },
      ]),
    );
  });
  // Programmes read where they stand off their sections.
  const projects = useMemo(
    () => withProgrammes(state.data.projects),
    [state.data.projects],
  );
  // Both as last shown, for what reads them without rendering for them.
  const recordsHeld = useRef(records);
  const projectsHeld = useRef(projects);
  useEffect(() => {
    recordsHeld.current = records;
    projectsHeld.current = projects;
  }, [records, projects]);
  // Records being read, by the list's `rev` they're read for.
  const loadingRecords = useRef(new Map<string, string | undefined>());
  // Saves and votes shown before the server confirms them, by project and
  // by comment.
  const [pendingSaves, setPendingSaves] = useState<Record<string, boolean>>(
    {},
  );
  const [pendingVotes, setPendingVotes] = useState<Record<string, number>>(
    {},
  );
  const [pendingFollows, setPendingFollows] = useState<Record<string, boolean>>(
    {},
  );
  // Each project's saves, and each comment's votes, reach the server in the
  // order they were made.
  const queues = useRef(new Map<string, Promise<unknown>>());
  const identity = useRef(user?.id);
  const revision = useRef(0);
  // Whose data is held: the server's render needs no immediate refetch,
  // but a shared page's does.
  const loadedFor = useRef(initialUserId);
  const readNow = useRef(shared);
  // The tag of the read held, sent back so an unchanged read is empty.
  const etag = useRef<string | null>(initialTag ?? null);
  // The hash of the projects held, as the server named them; none until
  // they're all in.
  const list = useRef(initialToCome ? undefined : initialList);
  // The comment counts held, to tell which watched lists a read changed.
  const activity = useRef(initialData.activity);
  // When the last read or write went out, so returning to the tab reads
  // once, and only if the data is a while old.
  const lastRequest = useRef(0);
  // How many readers each comment list has, the latest read of each, and
  // the tag of the read held.
  const watched = useRef(new Map<CommentList, number>());
  const listRevision = useRef(new Map<CommentList, number>());
  const listTags = useRef(new Map<CommentList, string>());
  // Lists the server rendered with, current for their first reader.
  const rendered = useRef(
    new Set(Object.keys(initialComments ?? {}) as CommentList[]),
  );
  // Lists read ahead of their first reader, and when: one read a moment
  // ago (or still on its way) is current for it too.
  const readAhead = useRef(new Map<CommentList, number>());
  useEffect(() => {
    identity.current = user?.id;
  }, [user?.id]);
  useEffect(() => {
    activity.current = state.data.activity;
  }, [state.data.activity]);

  const setList = useCallback((list: CommentList, next: Comment[]) => {
    // Supersedes any read of the list still under way, and its tag.
    listRevision.current.set(list, (listRevision.current.get(list) ?? 0) + 1);
    listTags.current.delete(list);
    setComments((lists) => ({
      ...lists,
      [list]: lists[list] ? reuse(lists[list], next) : next,
    }));
  }, []);
  const loadList = useCallback(async (list: CommentList) => {
    const version = (listRevision.current.get(list) ?? 0) + 1;
    listRevision.current.set(list, version);
    const read = await readTagged<{ comments: Comment[] }>(
      commentListUrl(list),
      listTags.current.get(list),
    );
    if (!read || listRevision.current.get(list) !== version) return;
    if (read.etag) listTags.current.set(list, read.etag);
    else listTags.current.delete(list);
    setComments((lists) => ({
      ...lists,
      [list]: lists[list] ? reuse(lists[list], read.data.comments) : read.data.comments,
    }));
  }, []);
  const reloadWatched = useCallback(
    (only: (list: CommentList) => boolean) => {
      for (const list of watched.current.keys())
        if (only(list))
          void loadList(list).catch(() => {
            /* Keep the last successful read. */
          });
    },
    [loadList],
  );
  const watch = useCallback(
    (list: CommentList) => {
      const readers = watched.current.get(list) ?? 0;
      watched.current.set(list, readers + 1);
      // A list held from before shows at once and is read again (empty if
      // unchanged), unless it was read ahead a moment ago. A project's without comments needs no read: a comment
      // since shows in the counts, and the next read of them loads it.
      const ahead = readAhead.current.get(list);
      if (!readers) readAhead.current.delete(list);
      if (
        !readers &&
        !rendered.current.delete(list) &&
        !(ahead !== undefined && Date.now() - ahead < STALE_AFTER)
      ) {
        if (
          list.startsWith("project:") &&
          !activity.current[list.slice("project:".length)]
        )
          setComments((lists) => (lists[list] ? lists : { ...lists, [list]: [] }));
        else
          void loadList(list).catch(() => {
            /* Readers show it as loading until a read succeeds. */
          });
      }
      return () => {
        const left = (watched.current.get(list) ?? 1) - 1;
        if (left) watched.current.set(list, left);
        else watched.current.delete(list);
      };
    },
    [loadList],
  );

  const refresh = useCallback(async () => {
    const current = user?.id;
    const version = ++revision.current;
    lastRequest.current = Date.now();
    const read = await readTagged<CommunityPoll>(
      "/api/community?list",
      loadedFor.current === current ? etag.current : null,
    );
    if (!read || identity.current !== current || revision.current !== version)
      return;
    // The projects, if they've changed: from their own address, which the
    // browser and the CDN keep.
    const { list: hash, ...polled } = read.data;
    const since = list.current;
    let projects: ListProject[] | undefined;
    let changes: ListChanges | undefined;
    if (since === undefined) projects = await readFirst(hash, initialWhole);
    else if (hash !== since) {
      changes = await readChanges(hash, since);
      // Not holding what the server took it to: whole, then.
      if (lacks(projectsHeld.current, changes)) projects = await readProjects(listUrl(hash));
    }
    if (identity.current !== current || revision.current !== version) return;
    list.current = hash;
    loadedFor.current = current;
    etag.current = read.etag;
    // Watched lists are read again only where the comment counts moved.
    // Others' votes alone don't move them: those show as a list is opened.
    const changed = changedLists(
      watched.current.keys(),
      activity.current,
      read.data.activity,
    );
    activity.current = read.data.activity;
    reloadWatched((list) => changed.includes(list));
    setState((state) => {
      const held = state.data.projects;
      const next = withoutVotes({ ...polled, projects: projects ?? (changes ? withChanges(held, changes) : held) });
      return {
        data: state.userId === current ? merge(state.data, next) : next,
        userId: current,
        toCome: projects ? null : state.toCome,
        partOf: projects ? partOf(hash, projects) : state.partOf,
      };
    });
    setConfirmedVotes((votes) => reuse(votes, read.data.votes));
  }, [user?.id, reloadWatched, initialWhole]);
  // The page is live: the projects it didn't open with, which its head has
  // asked for (server/render.tsx). A transition, so a press goes before it.
  useEffect(() => {
    if (!initialToCome || !initialList) return;
    dataArrived();
    const gone = new AbortController();
    void retrying(() => readFirst(initialList, initialWhole), gone.signal).then((projects) => {
      // A poll may have brought a newer list since.
      if (list.current !== undefined) return;
      list.current = initialList;
      startTransition(() =>
        setState((state) => ({
          ...state,
          data: { ...state.data, projects: keepHeld(state.data.projects, projects) },
          toCome: null,
          partOf: partOf(initialList, projects),
        })),
      );
    });
    return () => gone.abort();
    // For the page as it was rendered.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Their first part is in: the rest once the map no longer needs the line.
  useEffect(() => {
    const hash = state.partOf;
    if (!hash) return;
    const gone = new AbortController();
    void afterMap()
      .then(() => {
        let missing = false;
        return retrying(async () => {
          // Whole, should the server not know the list any longer.
          if (missing) return { whole: await readProjects(listUrl(hash)) };
          missing = true;
          return { rest: await readProjects(restUrl(hash)) };
        }, gone.signal);
      })
      .then(({ whole, rest }) =>
        startTransition(() =>
          setState((state) => ({
            ...state,
            data: {
              ...state.data,
              projects: rest ? withRest(state.data.projects, rest) : wholeOf(state.data.projects, whole),
            },
            partOf: undefined,
          })),
        ),
      );
    return () => gone.abort();
  }, [state.partOf]);
  useEffect(() => {
    const update = () => {
      void refresh().catch(() => {
        /* Keep the last successful read. Mutations show errors. */
      });
    };
    if (loadedFor.current !== user?.id || readNow.current) {
      readNow.current = false;
      update();
    }
    else lastRequest.current = Date.now();
    // Focus and visibilitychange both fire on returning to the tab.
    const updateIfStale = () => {
      if (document.hidden) return;
      if (Date.now() - lastRequest.current < STALE_AFTER) return;
      update();
    };
    // Told of changes as they happen, where the server can: read then (or
    // on coming back to a hidden tab), and not each minute while it holds.
    // The browser opens it again itself after a drop (a deploy), polling
    // meanwhile, and reads once it has: what changed in between wasn't told.
    let streaming = false;
    let dropped = false;
    const source = live && typeof EventSource === "function" ? new EventSource("/api/community/live") : undefined;
    if (source) {
      source.onopen = () => {
        streaming = true;
        if (!dropped) return;
        dropped = false;
        if (document.hidden) lastRequest.current = 0;
        else update();
      };
      source.onerror = () => {
        streaming = false;
        dropped = true;
      };
      source.onmessage = () => {
        if (document.hidden) lastRequest.current = 0;
        else update();
      };
    }
    const timer = window.setInterval(() => {
      if (!streaming) updateIfStale();
    }, 60_000);
    window.addEventListener("focus", updateIfStale);
    document.addEventListener("visibilitychange", updateIfStale);
    return () => {
      source?.close();
      window.clearInterval(timer);
      window.removeEventListener("focus", updateIfStale);
      document.removeEventListener("visibilitychange", updateIfStale);
    };
  }, [refresh, user?.id, live]);

  /** Lays a confirmed change over the data held. */
  const apply = useCallback(
    (result: MutationResult) => {
      const update = (change: (data: Held) => Held) =>
        setState((state) => ({ ...state, data: change(state.data) }));
      switch (result.action) {
        case "save":
          return update((data) => ({
            ...data,
            saved: result.saved
              ? data.saved.includes(result.projectId)
                ? data.saved
                : [...data.saved, result.projectId]
              : data.saved.filter((id) => id !== result.projectId),
          }));
        case "follow":
          return update((data) => ({
            ...data,
            follows: withOnes(data.follows, { [result.place]: result.following }),
          }));
        case "vote": {
          setConfirmedVotes((current) => {
            const votes = { ...current, [result.commentId]: result.value };
            if (!result.value) delete votes[result.commentId];
            return votes;
          });
          return setComments((lists) => {
            const next: CommentLists = {};
            for (const [list, comments] of Object.entries(lists) as [
              CommentList,
              Comment[],
            ][]) {
              const has = comments.some((item) => item.id === result.commentId);
              // Held no longer as the server tagged it.
              if (has) listTags.current.delete(list);
              next[list] = has
                ? comments.map((item) =>
                    item.id === result.commentId
                      ? { ...item, votes: result.votes }
                      : item,
                  )
                : comments;
            }
            return next;
          });
        }
        case "comment":
        case "delete-comment":
          activity.current = {
            ...activity.current,
            [result.projectId]: result.activity,
          };
          update((data) => ({
            ...data,
            activity: { ...data.activity, [result.projectId]: result.activity },
          }));
          setList(projectComments(result.projectId), result.comments);
          // The author's own list, if a profile shows it, has changed too.
          return reloadWatched((list) => list.startsWith("author:"));
        case "project": {
          const saved = [result.project, ...(result.also ?? [])];
          // Held as their own records until a read names them anew.
          setRecords((records) => ({
            ...records,
            ...Object.fromEntries(
              saved.map((project) => [project.id, { project, rev: undefined }]),
            ),
          }));
          return update((data) => {
            const projects = [...data.projects];
            for (const project of saved) {
              const listed = listProject(project);
              const index = projects.findIndex((item) => item.id === project.id);
              if (index < 0) projects.push(listed);
              else projects[index] = listed;
            }
            return { ...data, projects };
          });
        }
        case "delete-project":
          return update((data) => {
            const activity = { ...data.activity };
            delete activity[result.projectId];
            return {
              ...data,
              projects: data.projects.filter(
                (item) => item.id !== result.projectId,
              ),
              activity,
              saved: data.saved.filter((id) => id !== result.projectId),
            };
          });
      }
    },
    [reloadWatched, setList],
  );
  const send = useCallback(
    async (mutation: CommunityMutation, current?: string) => {
      // A read already under way may predate this change; it's dropped.
      ++revision.current;
      lastRequest.current = Date.now();
      const result = await apiRequest<MutationResult>("/api/community", {
        method: "POST",
        body: JSON.stringify(mutation),
      });
      if (identity.current === current) apply(result);
    },
    [apply],
  );
  const sendInOrder = useCallback(
    async <T,>(
      key: string,
      mutation: CommunityMutation,
      current: string | undefined,
      setPending: Dispatch<SetStateAction<Record<string, T>>>,
      id: string,
      value: T,
    ) => {
      setPending((pending) => ({ ...pending, [id]: value }));
      const queue = queues.current;
      const previous = queue.get(key);
      const request = (previous ?? Promise.resolve())
        .catch(() => {})
        .then(() => send(mutation, current));
      queue.set(key, request);
      try {
        await request;
      } finally {
        // A later change of the same item keeps showing until it lands.
        if (queue.get(key) === request) {
          queue.delete(key);
          setPending((pending) => {
            const rest = { ...pending };
            delete rest[id];
            return rest;
          });
        }
      }
    },
    [send],
  );
  const userId = user?.id;
  const mutate = useCallback(
    async (mutation: CommunityMutation) => {
      // A save or a vote shows at once and falls back if the server refuses it.
      if (mutation.action === "save")
        return sendInOrder<boolean>(
          `save:${mutation.projectId}`,
          mutation,
          userId,
          setPendingSaves,
          mutation.projectId,
          mutation.saved,
        );
      if (mutation.action === "follow")
        return sendInOrder<boolean>(
          `follow:${mutation.place}`,
          mutation,
          userId,
          setPendingFollows,
          mutation.place,
          mutation.following,
        );
      if (mutation.action === "vote")
        return sendInOrder<number>(
          `vote:${mutation.commentId}`,
          mutation,
          userId,
          setPendingVotes,
          mutation.commentId,
          mutation.value,
        );
      return send(mutation, userId);
    },
    [send, sendInOrder, userId],
  );
  const editProject = useCallback(
    async (id: string, change: (current: Project) => Project, membership = false) => {
      const listed = projectsHeld.current.find((project) => project.id === id);
      const held = recordsHeld.current[id]?.project;
      // The record held, while the list has heard of none newer.
      let current =
        listed && held?.updated === listed.updated ? withRecord(listed, held) : undefined;
      for (let attempt = 0; ; attempt++) {
        current ??= {
          ...(await apiRequest<Project>(recordUrl(id))),
          partOf: listed?.partOf,
        };
        try {
          return await mutate({
            action: "project",
            project: change(current),
            create: false,
            membership,
            base: current.updated,
          });
        } catch (error) {
          if (!(error instanceof ApiError && error.status === 409) || attempt >= 3) throw error;
          current = undefined;
        }
      }
    },
    [mutate],
  );
  const suggest = useCallback(
    async (suggestion: SuggestionInput) => {
      await apiRequest("/api/suggestions", {
        method: "POST",
        body: JSON.stringify({
          action: "submit",
          suggestion,
        } satisfies SuggestionMutation),
      });
      // The pending count is part of the community read.
      void refresh().catch(() => {});
    },
    [refresh],
  );

  const saved = useMemo(
    () => withOnes(state.data.saved, pendingSaves),
    [pendingSaves, state.data.saved],
  );
  const follows = useMemo(
    () => withOnes(state.data.follows, pendingFollows),
    [pendingFollows, state.data.follows],
  );
  const votes = useMemo(() => {
    if (!Object.keys(pendingVotes).length) return confirmedVotes;
    return { ...confirmedVotes, ...pendingVotes };
  }, [pendingVotes, confirmedVotes]);
  const personal = state.userId === user?.id && !!user;
  // A pending vote moves the comment's count by its difference from the
  // member's last confirmed vote.
  const shownComments = useMemo(() => {
    if (!personal || !Object.keys(pendingVotes).length) return comments;
    const next: CommentLists = {};
    for (const [list, items] of Object.entries(comments) as [
      CommentList,
      Comment[],
    ][])
      next[list] = items.some((item) => item.id in pendingVotes)
        ? items.map((item) => {
            if (!(item.id in pendingVotes)) return item;
            const change = pendingVotes[item.id] - (confirmedVotes[item.id] || 0);
            return change ? { ...item, votes: item.votes + change } : item;
          })
        : items;
    return next;
  }, [comments, pendingVotes, personal, confirmedVotes]);
  const loadRecord = useCallback((project: ListProject) => {
    const loading = loadingRecords.current;
    if (loading.has(project.id) && loading.get(project.id) === project.rev)
      return;
    loading.set(project.id, project.rev);
    void fetch(recordUrl(project.id, project.rev))
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        const record = (await response.json()) as Project;
        // The rev it's read for, unless the server answered with another.
        const tag = response.headers.get("ETag")?.replace(/^(W\/)?"|"$/g, "");
        if (loading.get(project.id) !== project.rev) return;
        setRecords((records) => ({
          ...records,
          [project.id]: { project: record, rev: tag || project.rev },
        }));
      })
      .catch(() => {
        /* Its panel goes on showing the list's form; opening it again retries. */
      })
      .finally(() => {
        if (loading.get(project.id) === project.rev) loading.delete(project.id);
      });
  }, []);
  const recordsValue = useMemo(
    () => ({ records, load: loadRecord }),
    [records, loadRecord],
  );
  const prefetch = useCallback(
    (project: ListProject) => {
      if (recordsHeld.current[project.id]?.rev !== project.rev) loadRecord(project);
      // Its comments, if it has any and no one reads them already.
      const list: CommentList = `project:${project.id}`;
      const ahead = readAhead.current.get(list);
      if (
        activity.current[project.id] &&
        !watched.current.has(list) &&
        !(ahead !== undefined && Date.now() - ahead < STALE_AFTER)
      ) {
        readAhead.current.set(list, Date.now());
        const failed = () => {
          readAhead.current.delete(list);
          // A reader that came meanwhile left the read to this one.
          if (watched.current.has(list)) void loadList(list).catch(() => {});
        };
        void loadList(list).catch(failed);
      }
    },
    [loadRecord, loadList],
  );
  const value = useMemo(
    () => ({
      ...state.data,
      projects,
      toCome: state.toCome,
      saved: personal ? saved : [],
      follows: personal ? follows : [],
      suggestions: personal ? state.data.suggestions : 0,
      alerts: personal ? state.data.alerts : 0,
      checks: personal ? state.data.checks : 0,
      mutate,
      editProject,
      refresh,
      suggest,
    }),
    [state.data, state.toCome, projects, personal, saved, follows, mutate, editProject, refresh, suggest],
  );
  const discussion = useMemo(
    () => ({
      comments: shownComments,
      votes: personal ? votes : {},
      watch,
    }),
    [shownComments, personal, votes, watch],
  );
  return (
    <Context.Provider value={value}>
      <Records.Provider value={recordsValue}>
        <Prefetch.Provider value={prefetch}>
          <Comments.Provider value={discussion}>{children}</Comments.Provider>
        </Prefetch.Provider>
      </Records.Provider>
    </Context.Provider>
  );
}
export function useCommunity() {
  const context = useContext(Context);
  if (!context) throw new Error("useCommunity requires CommunityProvider");
  return context;
}
function useRecords() {
  const context = useContext(Records);
  if (!context) throw new Error("useProjectRecord requires CommunityProvider");
  return context;
}
/**
 * A project's full record, laid under its list form, read while it's
 * asked for; undefined until it first arrives. One held for an earlier
 * `rev` shows while the current one is read.
 */
export function useProjectRecord(project: ListProject): Project | undefined {
  const { records, load } = useRecords();
  const held = records[project.id];
  const current = !!held && held.rev === project.rev;
  useEffect(() => {
    // Read again only when the list names another record.
    if (!current) load(project);
  }, [current, project, load]);
  return useMemo(
    () => held && withRecord(project, held.project),
    [project, held],
  );
}
/**
 * Reads a project's record and comments ahead, as it's about to open.
 * Stable: reading it doesn't render again as records come in.
 */
export function usePrefetchProject() {
  const prefetch = useContext(Prefetch);
  if (!prefetch) throw new Error("usePrefetchProject requires CommunityProvider");
  return prefetch;
}
function useDiscussion() {
  const context = useContext(Comments);
  if (!context) throw new Error("useComments requires CommunityProvider");
  return context;
}
/** A comment list, loaded while it's read; undefined until it first is. */
export function useComments(list: CommentList | null) {
  const { comments, watch } = useDiscussion();
  useEffect(() => (list ? watch(list) : undefined), [list, watch]);
  return list ? comments[list] : undefined;
}
/** The member's votes, by comment, those on their way included. */
export function useVotes() {
  return useDiscussion().votes;
}
