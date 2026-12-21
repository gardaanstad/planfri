import { findProfile } from "@/app/lib/server/accounts";
import { getSeedProfile } from "@/app/lib/profiles";
import { api, json } from "@/app/lib/server/http";
export function GET(
  _request: Request,
  { params }: { params: Promise<{ username: string }> },
) {
  return api(async () => {
    // Percent-encoded, as it came: names may hold æ, ø and å.
    let username = (await params).username;
    try {
      username = decodeURIComponent(username);
    } catch {
      // Malformed: names no one.
    }
    const profile = getSeedProfile(username) || (await findProfile(username));
    return json({ profile }, profile ? 200 : 404);
  });
}
