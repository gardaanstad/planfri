/**
 * The explorer's pages (`/`, `/forslag`, `/prosjekt/<id>`, `/profil/<name>`),
 * as app/(explore)/layout.tsx and [[...path]]/page.tsx render them: the
 * explorer, then what machines read (structured data), or the not-found
 * page for a path the explorer doesn't know.
 */
import type { ComponentProps } from "react";
import { CommunityProvider } from "../../app/components/community-provider";
import { UnreadProvider } from "../../app/components/unread-provider";
import ExplorerShell from "../../app/components/explorer-shell";
import UsernamePrompt from "../../app/components/username-prompt";
import { JsonLd } from "../../app/components/json-ld";
import NotFound from "../../app/not-found";

export type ExploreProps = {
  community: ComponentProps<typeof CommunityProvider>["initialData"];
  userId?: string;
  member?: string;
  unread: ComponentProps<typeof UnreadProvider>["initialUnread"];
  comments?: ComponentProps<typeof CommunityProvider>["initialComments"];
  mobileHint: boolean;
  routeProject?: string;
  structuredData?: unknown;
  notFound?: boolean;
};

export default function ExplorePage(props: ExploreProps) {
  return (
    <CommunityProvider initialData={props.community} initialUserId={props.userId} initialComments={props.comments}>
      <UnreadProvider initialUnread={props.unread} initialUserId={props.member}>
        <ExplorerShell mobileHint={props.mobileHint} routeProject={props.routeProject} />
        {props.notFound ? <NotFound /> : props.structuredData ? <JsonLd data={props.structuredData} /> : null}
        <UsernamePrompt />
      </UnreadProvider>
    </CommunityProvider>
  );
}
