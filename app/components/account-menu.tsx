"use client";
import { useRef, useState, type ReactNode } from "react";
import { Menu } from "@base-ui/react/menu";
import {
  ArchiveIcon,
  AsleepIcon,
  BookmarkIcon,
  ChevronRightIcon,
  LogoutIcon,
  NotificationIcon,
  SecurityIcon,
  SettingsIcon,
  TaskCompleteIcon,
  UserIcon,
} from "./icons";
import { useAuth } from "./auth-provider";
import { toggleTheme, useTheme } from "./theme-toggle";
import ActionSheet, { SwitchTrack, type SheetAction } from "./action-sheet";
import ProfileAvatar from "./profile-avatar";
import { DropdownMenu, DropdownPopup, DropdownTrigger } from "./dropdown";
import {
  countBadge,
  menuItem as item,
  menuSeparator as separator,
} from "../lib/ui";


function Count({ count }: { count: number }) {
  return count > 0 ? (
    <span className={countBadge}>{count > 99 ? "99+" : count}</span>
  ) : null;
}

/**
 * The signed-in member's menu from their avatar. On phones, a sheet headed
 * by who they are (avatar, name, "Se profil"), then what they saved, their
 * alerts and their suggestions, how the list is laid out, dark mode and the
 * settings, then logging out. Moderators switch
 * moderator mode off to view the app as a member, and, with it on, reach
 * the suggestion queue and Ettersyn just below it. On desktop, a card up
 * from the account's pill previewing their profile, with the way to all of
 * it and logging out; the pill's own buttons hold the rest (what they
 * saved, their alerts, and `SettingsMenu`).
 */
export default function AccountMenu({
  username,
  mobile,
  trigger,
  triggerLabel,
  triggerTooltip,
  triggerClassName,
  onProfile,
  onSaved,
  onSettings,
  onMemberView,
  suggestions,
  reviewed,
  alerts,
  onAlerts,
  onSuggestions,
  checks = 0,
  onChecks,
  onSignOut,
  display = [],
}: {
  username: string;
  mobile: boolean;
  trigger: ReactNode;
  triggerLabel: string;
  triggerTooltip?: string;
  triggerClassName: string;
  onProfile: () => void;
  onSaved: () => void;
  onSettings: () => void;
  onMemberView: (on: boolean) => void;
  /** Suggestions waiting for a moderator. */
  suggestions: number;
  /** A member's suggestions reviewed since they last looked. */
  reviewed: number;
  /** The member's alerts not yet seen in "Varsler". */
  alerts: number;
  onAlerts: () => void;
  onSuggestions: () => void;
  /** Moderators: projects with a serious issue in Ettersyn. */
  checks?: number;
  onChecks?: () => void;
  onSignOut: () => void;
  /** Phones: how the list is laid out, chosen above dark mode. */
  display?: SheetAction[];
}) {
  const { user, isModerator, memberView, canModerate } = useAuth();
  const dark = useTheme() === "dark";
  // Moderators get the queue; members their own suggestions.
  const suggestionsName = canModerate ? "Forslag" : "Mine forslag";
  const [sheetOpen, setSheetOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  // A panel opened from the menu returns focus to the avatar, not to the
  // item that is gone once the menu closes.
  function run(action: () => void) {
    button.current?.focus({ preventScroll: true });
    action();
  }
  if (mobile) {
    const actions: SheetAction[] = [
      // The sheet's head: who they are, the way to their profile under the
      // name. Named "Din profil" for screen readers.
      {
        id: "profile",
        label: username,
        icon: (
          <>
            <ProfileAvatar name={username} className="size-10 text-sm" />
            <span className="sr-only">Din profil,</span>
          </>
        ),
        detail: "Se profil",
        onSelect: onProfile,
      },
      {
        id: "saved",
        label: "Lagret",
        icon: <BookmarkIcon size={20} />,
        onSelect: onSaved,
        divided: true,
      },
      {
        id: "alerts",
        label: "Varsler",
        icon: <NotificationIcon size={20} />,
        trailing: <Count count={alerts} />,
        onSelect: onAlerts,
      },
      ...(!canModerate
        ? [
            {
              id: "suggestions",
              label: suggestionsName,
              icon: <ArchiveIcon size={20} />,
              trailing: <Count count={reviewed} />,
              onSelect: onSuggestions,
            },
          ]
        : []),
      ...(isModerator
        ? [
            {
              id: "moderator-mode",
              label: "Moderatormodus",
              icon: <SecurityIcon size={20} />,
              checked: !memberView,
              onSelect: () => onMemberView(!memberView),
              keepsOpen: true,
              divided: true,
            },
          ]
        : []),
      ...(canModerate
        ? [
            {
              id: "suggestions",
              label: "Forslag",
              icon: <ArchiveIcon size={20} />,
              trailing: <Count count={suggestions} />,
              onSelect: onSuggestions,
            },
            ...(onChecks
              ? [
                  {
                    id: "checks",
                    label: "Ettersyn",
                    icon: <TaskCompleteIcon size={20} />,
                    trailing: <Count count={checks} />,
                    onSelect: onChecks,
                  },
                ]
              : []),
          ]
        : []),
      ...display.map((action, index) => ({ ...action, divided: index === 0 })),
      {
        id: "theme",
        label: "Mørk modus",
        icon: <AsleepIcon size={20} />,
        checked: dark,
        onSelect: toggleTheme,
        keepsOpen: true,
        divided: display.length === 0,
      },
      {
        id: "settings",
        label: "Innstillinger",
        icon: <SettingsIcon size={20} />,
        onSelect: onSettings,
      },
      {
        id: "sign-out",
        label: "Logg ut",
        icon: <LogoutIcon size={20} />,
        onSelect: onSignOut,
        divided: true,
      },
    ];
    return (
      <>
        <button
          ref={button}
          type="button"
          className={triggerClassName}
          aria-label={triggerLabel}
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
          data-account-menu=""
          data-press=""
          onClick={() => setSheetOpen(true)}
        >
          {trigger}
        </button>
        {sheetOpen && (
          <ActionSheet
            label="Konto"
            actions={actions}
            onClose={() => setSheetOpen(false)}
          />
        )}
      </>
    );
  }

  // Desktop: a card previewing the profile, with the way to the whole of
  // it, and logging out.
  const joined = user?.createdAt
    ? new Intl.DateTimeFormat("nb-NO", { month: "long", year: "numeric" }).format(
        new Date(user.createdAt),
      )
    : "";
  return (
    <DropdownMenu>
      <DropdownTrigger
        ref={button}
        className={triggerClassName}
        aria-label={triggerLabel}
        data-tooltip={triggerTooltip}
        // Base UI opens it on press already; no data-press here.
        data-account-menu=""
      >
        {trigger}
      </DropdownTrigger>
      {/* Up from the pill at the window's foot, along its start. */}
      <DropdownPopup
        aria-label="Konto"
        side="top"
        align="start"
        className="w-72 overflow-hidden"
      >
        <div data-profile-card="">
          {/* A drawing's hatched band, as a cover, the avatar standing on
              its rule, framed in paper. */}
          <div
            aria-hidden="true"
            className="-mx-1.5 -mt-1.5 h-14 border-b border-ink text-ink/25 hatch-diagonal"
          />
          <div className="px-2.5 pb-3">
            <span className="-mt-8 inline-flex bg-surface p-[3px]">
              <ProfileAvatar name={username} className="size-14 text-xl" />
            </span>
            <p className="mt-1.5 text-heading wrap-anywhere text-ink">{username}</p>
            <p className="mt-0.5 text-xs leading-4.5 text-muted">
              {[user?.location, joined && `Medlem siden ${joined}`]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {user?.bio && (
              <p className="mt-2 line-clamp-3 text-ui leading-5 text-ink-soft wrap-anywhere">
                {user.bio}
              </p>
            )}
          </div>
        </div>
        <Menu.Separator className={separator} />
        <Menu.Item className={item} onClick={() => run(onProfile)}>
          <UserIcon size={16} aria-hidden="true" />
          <span className="flex-1">Gå til profil</span>
          <ChevronRightIcon size={14} className="shrink-0 text-muted" aria-hidden="true" />
        </Menu.Item>
        <Menu.Separator className={separator} />
        <Menu.Item className={item} onClick={() => run(onSignOut)}>
          <LogoutIcon size={16} aria-hidden="true" />
          Logg ut
        </Menu.Item>
      </DropdownPopup>
    </DropdownMenu>
  );
}

/**
 * Desktop: the settings' button on the account's pill, and its menu up from
 * it: dark mode, and, signed in, the way to all the settings and one's
 * suggestions (a moderator's mode, queue and Ettersyn).
 */
export function SettingsMenu({
  triggerClassName,
  trigger,
  triggerLabel = "Innstillinger",
  onSettings,
  account,
}: {
  triggerClassName: string;
  trigger: ReactNode;
  triggerLabel?: string;
  /** Opens the settings; none while signed out. */
  onSettings?: () => void;
  /** Signed in: what else the menu holds. */
  account?: {
    suggestions: number;
    reviewed: number;
    onSuggestions: () => void;
    checks?: number;
    onChecks?: () => void;
    onMemberView: (on: boolean) => void;
  };
}) {
  const { isModerator, memberView, canModerate } = useAuth();
  const dark = useTheme() === "dark";
  const button = useRef<HTMLButtonElement>(null);
  // A panel opened from the menu returns focus to the button, not to the
  // item that is gone once the menu closes.
  function run(action: () => void) {
    button.current?.focus({ preventScroll: true });
    action();
  }
  const suggestionsName = canModerate ? "Forslag" : "Mine forslag";
  const suggestionsCount = account
    ? canModerate
      ? account.suggestions
      : account.reviewed
    : 0;
  const checks = account?.checks ?? 0;
  return (
    <DropdownMenu>
      <DropdownTrigger
        ref={button}
        className={triggerClassName}
        aria-label={triggerLabel}
        data-tooltip="Innstillinger"
        data-settings-menu=""
      >
        {trigger}
      </DropdownTrigger>
      <DropdownPopup aria-label="Innstillinger" side="top" align="end" className="min-w-60">
        <Menu.CheckboxItem
          className={item}
          checked={dark}
          onCheckedChange={toggleTheme}
        >
          <AsleepIcon size={16} aria-hidden="true" />
          <span className="mr-3 flex-1">Mørk modus</span>
          <SwitchTrack on={dark} />
        </Menu.CheckboxItem>
        {onSettings && (
          <Menu.Item className={item} onClick={() => run(onSettings)}>
            <SettingsIcon size={16} aria-hidden="true" />
            Innstillinger
          </Menu.Item>
        )}
        {account && (
          <>
            <Menu.Separator className={separator} />
            {isModerator && (
              <Menu.CheckboxItem
                className={item}
                checked={!memberView}
                onCheckedChange={(on) => account.onMemberView(!on)}
              >
                <SecurityIcon size={16} aria-hidden="true" />
                <span className="mr-3 flex-1">Moderatormodus</span>
                <SwitchTrack on={!memberView} />
              </Menu.CheckboxItem>
            )}
            <Menu.Item
              className={item}
              aria-label={`${suggestionsName}${suggestionsCount > 0 ? ` (${suggestionsCount})` : ""}`}
              onClick={() => run(account.onSuggestions)}
            >
              <ArchiveIcon size={16} aria-hidden="true" />
              <span className="flex-1">{suggestionsName}</span>
              <Count count={suggestionsCount} />
            </Menu.Item>
            {canModerate && account.onChecks && (
              <Menu.Item
                className={item}
                aria-label={`Ettersyn${checks > 0 ? ` (${checks})` : ""}`}
                onClick={() => run(account.onChecks!)}
              >
                <TaskCompleteIcon size={16} aria-hidden="true" />
                <span className="flex-1">Ettersyn</span>
                <Count count={checks} />
              </Menu.Item>
            )}
          </>
        )}
      </DropdownPopup>
    </DropdownMenu>
  );
}
