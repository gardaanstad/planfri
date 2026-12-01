import { readSession } from "@/app/lib/auth";
import type { MutationResult } from "@/app/lib/community";
import { mutationSchema } from "@/app/lib/community-rules";
import {
  addComment,
  castVote,
  deleteComment,
  deleteProject,
  readCommunity,
  saveProject,
  setSaved,
  throttle,
} from "@/app/lib/server/community";
import {
  api,
  conditionalJson,
  HttpError,
  moderates,
  json,
  readBody,
  requireUser,
} from "@/app/lib/server/http";
export function GET(request: Request) {
  return api(async () => {
    const session = await readSession(request.headers);
    return conditionalJson(
      request,
      await readCommunity(
        session?.user.id,
        !!session && moderates(session.user, request.headers),
      ),
    );
  });
}
/** Each change answers with only what it changed. */
export function POST(request: Request) {
  return api(async () => {
    const body = mutationSchema.parse(await readBody(request));
    const member = await requireUser(request);
    await throttle(member.id);
    let result: MutationResult;
    switch (body.action) {
      case "project":
        if (!moderates(member, request.headers))
          throw new HttpError(403, "Bare moderatorer kan endre prosjekter.");
        {
          const [project, ...also] = await saveProject(
            body.project,
            body.create,
            { userId: member.id },
            body.membership,
          );
          result = { action: "project", project, also };
        }
        break;
      case "delete-project":
        if (!moderates(member, request.headers))
          throw new HttpError(403, "Bare moderatorer kan slette prosjekter.");
        await deleteProject(body.projectId, { userId: member.id });
        result = { action: "delete-project", projectId: body.projectId };
        break;
      case "vote":
        result = {
          action: "vote",
          commentId: body.commentId,
          value: body.value,
          votes: await castVote(member.id, body.commentId, body.value),
        };
        break;
      case "save":
        await setSaved(member.id, body.projectId, body.saved);
        result = { action: "save", projectId: body.projectId, saved: body.saved };
        break;
      case "comment":
        result = {
          action: "comment",
          projectId: body.projectId,
          ...(await addComment(member.id, body)),
        };
        break;
      case "delete-comment":
        result = {
          action: "delete-comment",
          ...(await deleteComment(member.id, body.commentId)),
        };
        break;
    }
    return json(result);
  });
}
