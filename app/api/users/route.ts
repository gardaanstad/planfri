import { api, json, requireModerator } from "@/app/lib/server/http";
import { readUserList } from "@/app/lib/server/user-list";

/** Moderators: every registered user, with what they've done. */
export function GET(request: Request) {
  return api(async () => {
    await requireModerator(request);
    return json(await readUserList());
  });
}
