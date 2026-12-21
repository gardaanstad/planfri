import { eq } from "drizzle-orm";
import { profileSchema } from "@/app/lib/account-schemas";
import { getDb } from "@/app/lib/db/client";
import { user } from "@/app/lib/db/schema";
import { publicProfile } from "@/app/lib/server/accounts";
import {
  accountChanged,
  api,
  json,
  readBody,
  requireUser,
} from "@/app/lib/server/http";
import { changed } from "@/app/lib/server/changes";
import { serverNow } from "@/app/lib/server/clock";
export function PATCH(request: Request) {
  return api(async () => {
    const data = profileSchema.parse(await readBody(request));
    const member = await requireUser(request);
    const [updated] = await getDb()
      .update(user)
      .set({ ...data, updatedAt: serverNow() })
      .where(eq(user.id, member.id))
      .returning();
    changed({ kind: "member" });
    return accountChanged(request, json({ profile: publicProfile(updated) }));
  });
}
