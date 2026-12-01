import { NextResponse, type NextRequest } from "next/server";
import { commentListHeader, type CommentList } from "./app/lib/community";

/**
 * Whether a request would rather have Markdown than HTML: an agent asking
 * with `Accept: text/markdown`, ranked above `text/html` or without it.
 */
function wantsMarkdown(accept: string | null) {
  if (!accept) return false;
  const rank = (type: string) => {
    for (const part of accept.split(",")) {
      const [name, ...params] = part.trim().split(";");
      if (name.trim().toLowerCase() !== type) continue;
      const q = params.find((param) => param.trim().startsWith("q="));
      return q ? Number(q.trim().slice(2)) || 0 : 1;
    }
    return -1;
  };
  const markdown = rank("text/markdown");
  return markdown > 0 && markdown > rank("text/html");
}

/**
 * A project's page as Markdown, at its address with `.md` or when asked for
 * by `Accept`, is served by its own route. Otherwise, as layouts can't read
 * the path, this names the comments the explorer's layout renders with: a
 * project's on its page, a member's on their profile.
 */
export function proxy(request: NextRequest) {
  const [kind, value] = request.nextUrl.pathname.split("/").filter(Boolean);
  if (kind === "prosjekt") {
    const markdown = value.endsWith(".md");
    if (markdown || wantsMarkdown(request.headers.get("accept"))) {
      const url = request.nextUrl.clone();
      url.pathname = `/api/markdown/prosjekt/${markdown ? value.slice(0, -3) : value}`;
      return NextResponse.rewrite(url);
    }
  }
  const headers = new Headers(request.headers);
  headers.delete(commentListHeader);
  try {
    const list: CommentList = `${kind === "prosjekt" ? "project" : "author"}:${decodeURIComponent(value)}`;
    headers.set(commentListHeader, list);
  } catch {
    // A malformed path renders without comments, and then its not-found page.
  }
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/prosjekt/:id", "/profil/:username"],
};
