import "server-only";
import { and, eq } from "drizzle-orm";
import { suggestion } from "../db/schema";
import { agentUserId } from "../suggestions";

/**
 * What the agent published without review (approved by itself), not yet
 * looked over by a moderator: Forslag's "Publisert av agent".
 */
export const selfPublished = and(
  eq(suggestion.kind, "agent"),
  eq(suggestion.status, "approved"),
  eq(suggestion.reviewerId, agentUserId),
)!;
