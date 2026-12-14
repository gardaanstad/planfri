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
import { JsonLd } from "../../app/components/json-ld";
import NotFound from "./not-found";

export type ExploreProps = {
  community: ComponentProps<typeof CommunityProvider>["initialData"];
  /** The community read's tag, for the client's first poll. */
  communityTag?: string;
  userId?: string;
  member?: string;
  unread: ComponentProps<typeof UnreadProvider>["initialUnread"];
  comments?: ComponentProps<typeof CommunityProvider>["initialComments"];
  /** The full record of the page's project, which the list leaves short. */
  records?: ComponentProps<typeof CommunityProvider>["initialRecords"];
  mobileHint: boolean;
  /** Lesemodus, chosen in this browser (see `reading-mode.tsx`). */
  reading?: boolean;
  routeProject?: string;
  structuredData?: unknown;
  notFound?: boolean;
};

export default function ExplorePage(props: ExploreProps) {
  return (
    <CommunityProvider
      initialData={props.community}
      initialTag={props.communityTag}
      initialUserId={props.userId}
      initialComments={props.comments}
      initialRecords={props.records}
    >
      <UnreadProvider initialUnread={props.unread} initialUserId={props.member}>
        <ExplorerShell
          mobileHint={props.mobileHint}
          reading={props.reading}
          routeProject={props.routeProject}
          notFound={props.notFound}
        />
        {props.notFound ? <NotFound /> : props.structuredData ? <JsonLd data={props.structuredData} /> : null}
        <UsernamePrompt />
      </UnreadProvider>
    </CommunityProvider>
  );
}
