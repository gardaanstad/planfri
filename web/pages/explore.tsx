/**
 * The explorer's pages (`/`, `/forslag`, `/prosjekt/<id>`, `/profil/<name>`,
 * an entry such as `/utvikler/<navn>`):
 * the explorer, then what machines read (structured data), or the not-found
 * page for a path the explorer doesn't know.
 */
import type { ComponentProps } from "react";
import { CommunityProvider } from "../../app/components/community-provider";
import { UnreadProvider } from "../../app/components/unread-provider";
import ExplorerShell from "../../app/components/explorer-shell";
import UsernamePrompt from "../../app/components/username-prompt";
import { DayContext } from "../../app/components/relative-time";
import dynamic from "next/dynamic";
import { decodeList, type WireList } from "../../app/lib/project-wire";
import type { CommunityData } from "../../app/lib/community";
import type { ListProject } from "../../app/lib/data";
import type { ProjectsToCome } from "../../app/lib/projects-to-come";

// Few pages aren't there.
const NotFound = dynamic(() => import("./not-found"));

export type ExploreProps = {
  /** The community read but the projects, */
  community: Omit<CommunityData, "projects">;
  /**
   * which come as they travel (see `lib/project-wire.ts`), from their own
   * address (server/pages.tsx), named by their hash.
   */
  projects: WireList;
  list: string;
  /**
   * Given where `projects` are only those the page opens on, sent with it
   * (lib/server/first-projects.ts): what's said of them all until they come.
   */
  toCome?: ProjectsToCome;
  /** The rest come whole, not in two parts (`initialWhole` in community-provider.tsx). */
  whole?: boolean;
  /** The community read's tag, for the client's first poll. */
  communityTag?: string;
  userId?: string;
  member?: string;
  unread: ComponentProps<typeof UnreadProvider>["initialUnread"];
  comments?: ComponentProps<typeof CommunityProvider>["initialComments"];
  /** The full record of the page's project, which the list leaves short. */
  records?: ComponentProps<typeof CommunityProvider>["initialRecords"];
  mobileHint: boolean;
  /** The day it is in Norway as the page is drawn (see `DayContext`). */
  day: string;
  /** Lesemodus, chosen in this browser (see `reading-mode.tsx`). */
  reading?: boolean;
  /** The page everyone shares, kept by the CDN (see `lib/shared-page.ts`). */
  shared?: boolean;
  /** The server tells the page when the community changes (see `lib/server/live.ts`). */
  live?: boolean;
  routeProject?: string;
  notFound?: boolean;
  /**
   * The marks on the map's still, drawn from the projects the map gets
   * (server/map-still.ts): on the server alone, a function, which the
   * page's data (JSON) leaves out.
   */
  still?: (projects: ListProject[]) => string;
};

export default function ExplorePage(props: ExploreProps) {
  return (
    <CommunityProvider
      initialData={{ ...props.community, projects: decodeList(props.projects) }}
      initialList={props.list}
      initialToCome={props.toCome}
      initialWhole={props.whole}
      initialTag={props.communityTag}
      initialUserId={props.userId}
      initialComments={props.comments}
      initialRecords={props.records}
      shared={props.shared}
      live={props.live}
    >
      <UnreadProvider initialUnread={props.unread} initialUserId={props.member}>
        <DayContext value={props.day}>
          <ExplorerShell
            mobileHint={props.mobileHint}
            reading={props.reading}
            routeProject={props.routeProject}
            notFound={props.notFound}
            still={props.still}
          />
        </DayContext>
        {props.notFound && <NotFound />}
        <UsernamePrompt />
      </UnreadProvider>
    </CommunityProvider>
  );
}
