import "server-only";
import { desc, ne, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { user } from "../db/schema";
import { isModerator } from "./http";
import { agentUserId } from "../suggestions";

/** A registered user as moderators see them in Brukere, with what they've done. */
export type UserRow = {
  id: string;
  username: string | null;
  location: string;
  moderator: boolean;
  /** ISO dates. */
  joined: string;
  /** Their latest session's last use, if they have one left. */
  lastSeen: string | null;
  comments: number;
  /** Votes they cast. */
  votes: number;
  /** The sum of the votes on their comments. */
  score: number;
  saved: number;
  opened: number;
  suggestions: number;
  approved: number;
  pending: number;
  uploads: number;
};

const count = (query: ReturnType<typeof sql>) =>
  sql<number>`coalesce((${query}), 0)`.mapWith(Number);

// Qualified: on a select from one table Drizzle names its columns bare,
// which inside a subquery would mean the subquery's own `id`.
const id = sql.raw(`"user"."id"`);

/** Every registered user, newest first, with their counts. */
export async function readUserList(): Promise<UserRow[]> {
  const rows = await getDb()
    .select({
      id: user.id,
      username: user.username,
      email: user.email,
      emailVerified: user.emailVerified,
      location: user.location,
      createdAt: user.createdAt,
      lastSeen: sql<number | null>`(select max(s.updated_at) from session s where s.user_id = ${id})`,
      comments: count(sql`select count(*) from comment c where c.user_id = ${id}`),
      votes: count(sql`select count(*) from vote v where v.user_id = ${id}`),
      score: count(
        sql`select sum(v.value) from vote v join comment c on c.id = v.comment_id where c.user_id = ${id} and v.user_id <> ${id}`,
      ),
      saved: count(sql`select count(*) from bookmark b where b.user_id = ${id} and b.saved = 1`),
      opened: count(sql`select count(*) from bookmark b where b.user_id = ${id}`),
      suggestions: count(sql`select count(*) from suggestion s where s.user_id = ${id}`),
      approved: count(
        sql`select count(*) from suggestion s where s.user_id = ${id} and s.status = 'approved'`,
      ),
      pending: count(
        sql`select count(*) from suggestion s where s.user_id = ${id} and s.status = 'pending'`,
      ),
      uploads: count(sql`select count(*) from upload u where u.user_id = ${id}`),
    })
    .from(user)
    // The agents' account, which never signs in.
    .where(ne(user.id, agentUserId))
    .orderBy(desc(user.createdAt));
  return rows.map(({ email, emailVerified, createdAt, lastSeen, ...row }) => ({
    ...row,
    moderator: isModerator({ email, emailVerified }),
    joined: createdAt.toISOString(),
    lastSeen: lastSeen == null ? null : new Date(Number(lastSeen)).toISOString(),
  }));
}
