import type { Comment, ListProject, Project } from "./data";

/** How many comments a project has: all of them, and from the past week. */
export type ProjectActivity = {
  comments: number;
  recent: number;
};

/**
 * What the explorer shows. Comments themselves load per project, or per
 * member for a profile, as they're opened (see `CommentList`).
 */
export type CommunityData = {
  projects: ListProject[];
  activity: Record<string, ProjectActivity>;
  /** The member's saved projects. */
  saved: string[];
  /** The member's votes, by comment. */
  votes: Record<string, number>;
  /** Pending suggestions: the queue for moderators, one's own otherwise. */
  suggestions: number;
  /** The member's alerts not yet seen in "Varsler": the avatar's badge. */
  alerts: number;
  /** The places the member follows, by name, the latest last. */
  follows: string[];
  /** Moderators: projects with a serious issue in Ettersyn. */
  checks?: number;
};

/** What each community mutation answers: only what it changed. */
export type MutationResult =
  | {
      action: "comment" | "delete-comment";
      projectId: string;
      comments: Comment[];
      activity: ProjectActivity;
    }
  | { action: "vote"; commentId: string; value: number; votes: number }
  | { action: "save"; projectId: string; saved: boolean }
  | { action: "follow"; place: string; following: boolean }
  | {
      action: "project";
      project: Project;
      /** Programmes the save changed too: a section gained or lost. */
      also?: Project[];
    }
  | { action: "delete-project"; projectId: string };

/** A list of comments: one project's discussion, or one member's comments. */
export type CommentList = `project:${string}` | `author:${string}`;

export const projectComments = (id: string): CommentList => `project:${id}`;
export const authorComments = (username: string): CommentList =>
  `author:${username}`;

export function commentListUrl(list: CommentList) {
  const at = list.indexOf(":");
  return `/api/comments?${list.slice(0, at)}=${encodeURIComponent(list.slice(at + 1))}`;
}
