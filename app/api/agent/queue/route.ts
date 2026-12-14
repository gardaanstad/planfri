import { requireAgent } from "@/app/lib/server/agent-auth";
import { agentQueue } from "@/app/lib/server/agent-queue";
import { api, json } from "@/app/lib/server/http";

/**
 * What waits in Forslag, members' and agents' alike, for agents with
 * `AGENT_TOKEN` (`research.ts queue`); one by one at `queue/<id>`.
 */
export function GET(request: Request) {
  return api(async () => {
    requireAgent(request);
    return json({ items: await agentQueue() });
  });
}
