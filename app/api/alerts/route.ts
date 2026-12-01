import { z } from "zod";
import {
  markAlertsRead,
  markAlertsSeen,
  readAlerts,
} from "@/app/lib/server/alerts";
import { throttle } from "@/app/lib/server/community";
import { api, json, readBody, requireUser } from "@/app/lib/server/http";

const alertSchema = z.discriminatedUnion("action", [
  // The list was opened: what it showed is off the badge.
  z.object({ action: z.literal("seen"), until: z.iso.datetime() }),
  // One alert opened, or all marked read.
  z.object({ action: z.literal("read"), id: z.string().min(1).max(100) }),
  z.object({ action: z.literal("read-all") }),
]);
/** A page of the member's alerts, newest first; `before` for older ones. */
export function GET(request: Request) {
  return api(async () => {
    const member = await requireUser(request);
    const before = new URL(request.url).searchParams.get("before");
    return json(await readAlerts(member.id, before ?? undefined));
  });
}
export function POST(request: Request) {
  return api(async () => {
    const body = alertSchema.parse(await readBody(request));
    const member = await requireUser(request);
    await throttle(member.id, { key: `alerts:${member.id}`, limit: 120 });
    if (body.action === "seen") await markAlertsSeen(member.id, body.until);
    else
      await markAlertsRead(
        member.id,
        body.action === "read" ? body.id : undefined,
      );
    return json({ ok: true });
  });
}
