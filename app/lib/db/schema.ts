import { relations, sql } from "drizzle-orm";
import {
  blob,
  customType,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { normalizeCategories } from "../categories";
import { upgradeKeys, upgradeProject } from "../timeline";

/**
 * A JSON column, stored as text like `text(…, { mode: "json" })`, whose
 * value passes through `read` on its way out of the database.
 */
const json = <T>(name: string, read: (value: T) => T) =>
  customType<{ data: T; driverData: string }>({
    dataType: () => "text",
    toDriver: (value) => JSON.stringify(value),
    fromDriver: (value) => read(JSON.parse(value) as T),
  })(name);

type Categorized = { categories?: string[] } | undefined;
/** Categories as the tree has them now (see `retiredCategories`). */
function currentCategories<T extends Categorized>(value: T): T {
  return value && Array.isArray(value.categories)
    ? { ...value, categories: normalizeCategories(value.categories) }
    : value;
}

/**
 * A project as the app reads it: categories as the tree has them now, its
 * timeline as steps, where it stands read off them. Rows stored before
 * timelines were steps, or saved by the old code while the migration's
 * deploy went out, read as steps here (see `upgradeProject`).
 */
const currentProject = <T extends object>(value: T): T =>
  upgradeProject(currentCategories(value as Categorized) as T);

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" })
    .notNull()
    .default(false),
  image: text("image"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  username: text("username").unique(),
  bio: text("bio").notNull().default(""),
  location: text("location").notNull().default(""),
});
export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);
export const account = sqliteTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: integer("access_token_expires_at", {
      mode: "timestamp_ms",
    }),
    refreshTokenExpiresAt: integer("refresh_token_expires_at", {
      mode: "timestamp_ms",
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("account_user_idx").on(t.userId),
    uniqueIndex("account_provider_idx").on(t.providerId, t.accountId),
  ],
);
export const verification = sqliteTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);
export const rateLimit = sqliteTable("rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: integer("last_request").notNull(),
});
export const project = sqliteTable(
  "project",
  {
    id: text("id").primaryKey(),
    data: json<import("../data").Project>("data", currentProject).notNull(),
    /**
     * The budgets and Ferdig years its revisions recorded, each change once:
     * worked out as a revision is written, so reading never scans them.
     * The server's alone; no edit or correction sets it.
     */
    recorded: text("recorded", { mode: "json" }).$type<
      import("../data").Recorded
    >(),
    /**
     * Its page's address after `/prosjekt/`, from its title: `fornebubanen`.
     * The server's alone, set as it's saved; see `lib/db/slugs.ts`.
     */
    slug: text("slug"),
  },
  (t) => [uniqueIndex("project_slug_idx").on(t.slug)],
);
/**
 * Every slug a project has had, so a link made before a rename still leads
 * to it. A slug is one project's for good, until that project is deleted.
 */
export const projectSlug = sqliteTable(
  "project_slug",
  {
    slug: text("slug").primaryKey(),
    projectId: text("project_id").notNull(),
  },
  (t) => [index("project_slug_project_idx").on(t.projectId)],
);
export const comment = sqliteTable(
  "comment",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    // Empty string means no update reference; preserves existing comments and votes.
    updateId: text("update_id").notNull(),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    seedAuthor: text("seed_author"),
    parentId: text("parent_id"),
    text: text("text").notNull(),
    date: text("date").notNull(),
    seedVotes: integer("seed_votes").notNull().default(0),
  },
  (t) => [
    index("comment_project_idx").on(t.projectId),
    index("comment_user_idx").on(t.userId),
    // A comment's replies: deleting one, and their alerts.
    index("comment_parent_idx").on(t.parentId),
  ],
);
/**
 * Projects a user has opened, with how far they have read each one, and
 * whether they saved it. The table keeps its original name from when it held
 * saved projects only, so existing rows carry over unchanged.
 */
export const projectView = sqliteTable(
  "bookmark",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    /** On the user's saved list. Always given on insert. */
    saved: integer("saved", { mode: "boolean" }).notNull().default(true),
    // Always given on insert (see newView in server/community.ts). The
    // database defaults only let the columns be added to old rows, which the
    // migration then sets.
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`0`),
    /** Activity on the project up to this time is read. */
    seenAt: integer("seen_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`0`),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.projectId] }),
    index("bookmark_project_idx").on(t.projectId),
  ],
);
export const vote = sqliteTable(
  "vote",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    commentId: text("comment_id")
      .notNull()
      .references(() => comment.id, { onDelete: "cascade" }),
    value: integer("value").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.commentId] }),
    index("vote_comment_idx").on(t.commentId),
  ],
);
/**
 * What a member is alerted to in "Varsler" (see `alertKinds` in
 * lib/alerts.ts): written where the event happens, and removed with its
 * subject. `milestone` tells apart alerts about one subject that can recur
 * (5, 10, 25 votes); 0 for kinds that happen once.
 */
export const alert = sqliteTable(
  "alert",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    /** None for a suggested project turned down: there's none to open. */
    projectId: text("project_id").references(() => project.id, {
      onDelete: "cascade",
    }),
    /**
     * What it is about, by kind: a reply's comment, a suggestion, or the
     * save that changed the project.
     */
    subjectId: text("subject_id").notNull(),
    /** Who caused it, if anyone; their alerts go with their account. */
    actorId: text("actor_id").references(() => user.id, {
      onDelete: "cascade",
    }),
    milestone: integer("milestone").notNull().default(0),
    /** What it says besides, by kind: a figure before and after, say. */
    data: text("data", { mode: "json" }).$type<import("../alerts").AlertData>(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    /** Shown in the opened list: no longer on the badge. */
    seenAt: integer("seen_at", { mode: "timestamp_ms" }),
    /** Opened itself: no longer marked unread. */
    readAt: integer("read_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    uniqueIndex("alert_once_idx").on(
      t.userId,
      t.kind,
      t.subjectId,
      t.milestone,
    ),
    index("alert_user_idx").on(t.userId, t.createdAt),
    index("alert_subject_idx").on(t.subjectId),
    // The unseen ones a new change is told with, and those a project's going takes.
    index("alert_project_idx").on(t.projectId),
  ],
);
/**
 * Places a member follows, by the name the site lists each under
 * (`lib/places.ts`): new projects there, and those that move on, alert them.
 */
export const placeFollow = sqliteTable(
  "place_follow",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    place: text("place").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.place] }),
    index("place_follow_place_idx").on(t.place),
  ],
);
/** Images moderators upload; served from /api/uploads/[id]. */
export const upload = sqliteTable("upload", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  data: blob("data", { mode: "buffer" }).notNull(),
  userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  // Members' photos stay private until a moderator approves their suggestion.
  public: integer("public", { mode: "boolean" }).notNull().default(true),
});
/**
 * Developers' logos, by the slug their pages have (`lib/developers.ts`):
 * nothing else is stored of a developer, which is read off its projects.
 * Agents add them (`/api/agent/logos`).
 */
export const developerLogo = sqliteTable("developer_logo", {
  slug: text("slug").primaryKey(),
  /** The logo drawn on its square tile: an upload's address. */
  logo: text("logo").notNull(),
  /** The page it's from. */
  source: text("source").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});
/** Members' suggested projects, corrections and tips, and agents' research, awaiting moderation. */
export const suggestion = sqliteTable(
  "suggestion",
  {
    id: text("id").primaryKey(),
    kind: text("kind", { enum: ["project", "correction", "update", "agent"] }).notNull(),
    // Null for a new project until it is approved.
    projectId: text("project_id").references(() => project.id, {
      onDelete: "cascade",
    }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // A suggestion's project, changes and their base, read with current
    // categories; a new project with its timeline as steps, and what a
    // correction applied named as now. A correction's changes need its
    // project to be read as steps: see `upgradeCorrection`, where they're
    // read.
    data: json<import("../suggestions").SuggestionData>("data", (data) => {
      const parts = data as Record<string, Categorized>;
      const applied = (data as { applied?: unknown }).applied;
      return {
        ...data,
        ...Object.fromEntries(
          (["project", "changes", "base"] as const)
            .filter((key) => parts[key])
            .map((key) => [
              key,
              key === "project"
                ? currentProject(parts[key]!)
                : currentCategories(parts[key]),
            ]),
        ),
        ...(Array.isArray(applied) && { applied: upgradeKeys(applied) }),
      };
    }).notNull(),
    note: text("note").notNull().default(""),
    status: text("status", { enum: ["pending", "approved", "rejected"] })
      .notNull()
      .default("pending"),
    reason: text("reason").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    reviewedAt: integer("reviewed_at", { mode: "timestamp_ms" }),
    reviewerId: text("reviewer_id").references(() => user.id, {
      onDelete: "set null",
    }),
    // When the member saw the review; drives their "reviewed" badge.
    seenAt: integer("seen_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("suggestion_status_idx").on(t.status, t.createdAt),
    index("suggestion_user_idx").on(t.userId, t.createdAt),
    index("suggestion_project_idx").on(t.projectId),
  ],
);
/** Data read from outside services, such as OpenStreetMap, kept between reads. */
export const externalCache = sqliteTable("external_cache", {
  key: text("key").primaryKey(),
  data: text("data", { mode: "json" }).notNull(),
  fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }).notNull(),
});
/** OpenStreetMap candidates moderators have hidden from the map. */
export const osmDismissal = sqliteTable("osm_dismissal", {
  id: text("id").primaryKey(),
  userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

/**
 * Ettersyn issues moderators have marked "Ser riktig ut", one per project
 * and check: staleness until `until`, the rest while the fields the check
 * reads hash to `fingerprint` (see `app/lib/project-checks.ts`).
 */
export const checkSilence = sqliteTable(
  "check_silence",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    check: text("check").notNull(),
    fingerprint: text("fingerprint").notNull().default(""),
    until: integer("until", { mode: "timestamp_ms" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.check] })],
);

/**
 * Each state a project has been in: a snapshot of its stored data on every
 * create, edit, approved suggestion and deletion, written with the change.
 * No foreign key to the project, so a deleted one's revisions stay as an
 * audit trail, recoverable by hand; nothing in the app reads them.
 */
export const projectRevision = sqliteTable(
  "project_revision",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull(),
    kind: text("kind", {
      enum: ["baseline", "create", "edit", "delete"],
    }).notNull(),
    // The project as stored, read as the app reads projects; for a
    // deletion, as it was when deleted. Older ones stay in the old form.
    data: json<import("../data").Project>("data", currentProject).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    // Who made the change: the moderator, or the one who approved a
    // suggestion. None for the baseline.
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    // The approved suggestion it came from, which credits its member.
    suggestionId: text("suggestion_id"),
  },
  (t) => [
    index("project_revision_project_idx").on(t.projectId, t.createdAt),
  ],
);

/**
 * Migrations of stored data that SQL can't do, run in code after the SQL
 * ones (`scripts/migrate.ts`): each by name, with when it first ran, so one
 * can finish its work later (see `lib/db/timelines.ts`).
 */
export const dataMigration = sqliteTable("data_migration", {
  name: text("name").primaryKey(),
  ranAt: integer("ran_at", { mode: "timestamp_ms" }).notNull(),
});

/**
 * For Better Auth's joins (`advanced.database.joins`): a session read with
 * its user in one query, a user with their accounts.
 */
export const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account),
}));
export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, { fields: [session.userId], references: [user.id] }),
}));
export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, { fields: [account.userId], references: [user.id] }),
}));
