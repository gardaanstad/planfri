import { expect, test } from "bun:test";
import type { Comment } from "../../app/lib/data";
import { seedProjects } from "../../scripts/seed-data";
import { commentCounts, commentHome, discussionThreads } from "../../app/lib/discussion";

const project = seedProjects[0];

test("recent activity includes old parent conversations with new nested replies", () => {
  const base = {
    projectId: project.id,
    author: "neighbor",
    text: "Comment",
    votes: 0,
  };
  const comments: Comment[] = [
    { ...base, id: "old", date: "2026-01-01T00:00:00Z", votes: 40 },
    { ...base, id: "reply", parentId: "old", date: "2026-01-02T00:00:00Z" },
    { ...base, id: "nested", parentId: "reply", date: "2026-09-28T00:00:00Z" },
    { ...base, id: "new", date: "2026-09-27T00:00:00Z" },
    { ...base, id: "quiet", date: "2026-02-01T00:00:00Z" },
  ];
  expect(
    discussionThreads(comments, "newest", { since: "2026-09-01" }).map(
      (c) => c.id,
    ),
  ).toEqual(["new", "old"]);
  expect(discussionThreads(comments, "newest").map((c) => c.id)).toEqual([
    "new",
    "quiet",
    "old",
  ]);
  expect(discussionThreads(comments, "top")[0].id).toBe("old");
});

test("relevant sort puts threads active since the latest update first, each group by votes", () => {
  const base = { projectId: project.id, author: "neighbor", text: "Comment" };
  const comments: Comment[] = [
    { ...base, id: "old-top", date: "2026-01-01T00:00:00Z", votes: 40 },
    { ...base, id: "old-low", date: "2026-01-02T00:00:00Z", votes: 2 },
    { ...base, id: "new-low", date: "2026-09-10T00:00:00Z", votes: 1 },
    { ...base, id: "new-top", date: "2026-09-12T00:00:00Z", votes: 5 },
    {
      ...base,
      id: "revived",
      parentId: "old-low",
      date: "2026-09-11T00:00:00Z",
      votes: 0,
    },
  ];
  expect(
    discussionThreads(comments, "relevant", { latest: "2026-09-01" }).map(
      (c) => c.id,
    ),
  ).toEqual(["new-top", "old-low", "new-low", "old-top"]);
});

test("a thread lives where its first comment was written, its replies with it", () => {
  const base = {
    projectId: project.id,
    author: "neighbor",
    text: "Comment",
    votes: 0,
    date: "2026-09-01T00:00:00Z",
  };
  const comments: Comment[] = [
    { ...base, id: "general" },
    { ...base, id: "under", updateId: "u1" },
    // A reply's own reference never moves it out of its thread.
    { ...base, id: "reply", parentId: "under", updateId: "u2" },
    { ...base, id: "nested", parentId: "reply" },
    { ...base, id: "gone", parentId: "under", deleted: true },
    { ...base, id: "elsewhere", updateId: "u2" },
  ];
  expect(discussionThreads(comments, "newest").map((c) => c.id)).toEqual([
    "general",
  ]);
  expect(
    discussionThreads(comments, "newest", { updateId: "u1" }).map((c) => c.id),
  ).toEqual(["under"]);
  expect(commentHome(comments, "nested")).toBe("u1");
  expect(commentHome(comments, "general")).toBe("");
  expect(commentHome(comments, "missing")).toBeUndefined();
  expect(Object.fromEntries(commentCounts(comments))).toEqual({
    "": 1,
    u1: 3,
    u2: 1,
  });
});
