import { readSession } from "@/app/lib/auth";
import { id } from "@/app/lib/community-rules";
import { api, json, moderates } from "@/app/lib/server/http";
import { readHistory } from "@/app/lib/server/revisions";

/** A project's history (`?project=`), public. */
export function GET(request: Request) {
  return api(async () => {
    const session = await readSession(request.headers);
    const moderator = !!session && moderates(session.user, request.headers);
    const projectId = id.parse(new URL(request.url).searchParams.get("project"));
    return json(await readHistory(projectId, moderator));
  });
}
