"use client";
import { useRef, useState, type ReactNode } from "react";
import { Menu } from "@base-ui/react/menu";
import {
  Bookmark,
  ChevronRight,
  ClipboardCheck,
  Inbox,
  LogOut,
  Bell,
  Moon,
  Settings,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "./auth-provider";
import { toggleTheme, useTheme } from "./theme-toggle";
import ActionSheet, { SwitchTrack, type SheetAction } from "./action-sheet";
import ProfileAvatar from "./profile-avatar";
import { cn } from "../lib/cn";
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
 * The signed-in member's menu from their avatar: their profile, with
 * settings beside it, what they saved, their alerts and their
 * suggestions, dark mode, then
 * logging out. Moderators switch moderator mode off to view the app as a
 * member, and, with it on, reach the suggestion queue just below it. A
 * dropdown on desktop, a sheet on phones.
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
}) {
  const { isModerator, memberView, canModerate } = useAuth();
  const dark = useTheme() === "dark";
  // Moderators get the queue; members their own suggestions.
  const suggestionsName = canModerate ? "Forslag" : "Mine forslag";
  const suggestionsCount = canModerate ? suggestions : reviewed;
  const suggestionsLabel = `${suggestionsName}${suggestionsCount > 0 ? ` (${suggestionsCount})` : ""}`;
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
      {
        id: "profile",
        label: "Din profil",
        icon: <ProfileAvatar name={username} className="size-6 text-2xs" />,
        opens: true,
        onSelect: onProfile,
        aside: {
          id: "settings",
          label: "Innstillinger",
          icon: <Settings size={20} />,
          onSelect: onSettings,
        },
      },
      {
        id: "saved",
        label: "Lagret",
        icon: <Bookmark size={20} />,
        onSelect: onSaved,
        divided: true,
      },
      {
        id: "alerts",
        label: "Varsler",
        icon: <Bell size={20} />,
        trailing: <Count count={alerts} />,
        onSelect: onAlerts,
      },
      ...(!canModerate
        ? [
            {
              id: "suggestions",
              label: suggestionsName,
              icon: <Inbox size={20} />,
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
              icon: <ShieldCheck size={20} />,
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
              icon: <Inbox size={20} />,
              trailing: <Count count={suggestions} />,
              onSelect: onSuggestions,
            },
            ...(onChecks
              ? [
                  {
                    id: "checks",
                    label: "Ettersyn",
                    icon: <ClipboardCheck size={20} />,
                    trailing: <Count count={checks} />,
                    onSelect: onChecks,
                  },
                ]
              : []),
          ]
        : []),
      {
        id: "theme",
        label: "Mørk modus",
        icon: <Moon size={20} />,
        checked: dark,
        onSelect: toggleTheme,
        keepsOpen: true,
        divided: true,
      },
      {
        id: "sign-out",
        label: "Logg ut",
        icon: <LogOut size={20} />,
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
      <DropdownPopup aria-label="Konto" className="min-w-60">
        <div className="flex gap-1">
          <Menu.Item
            // Reaches across the gap to settings, and with it, down over the
            // separator below the pair, so none is dead.
            className={cn(
              item,
              "min-w-0 flex-1 after:-right-1 after:-bottom-1.75",
            )}
            onClick={() => run(onProfile)}
          >
            <ProfileAvatar
              name={username}
              className="-mx-0.5 size-5 text-2xs"
            />
            Din profil
            <ChevronRight
              size={14}
              className="-ml-1 shrink-0 text-muted"
              aria-hidden="true"
            />
          </Menu.Item>
          <Menu.Item
            className={cn(
              item,
              "w-9 justify-center px-0 py-0 after:-bottom-1.75 pointer-coarse:w-11",
            )}
            aria-label="Innstillinger"
            data-tooltip="Innstillinger"
            onClick={() => run(onSettings)}
          >
            <Settings size={16} aria-hidden="true" />
          </Menu.Item>
        </div>
        <Menu.Separator className={separator} />
        <Menu.Item className={item} onClick={() => run(onSaved)}>
          <Bookmark size={16} aria-hidden="true" />
          Lagret
        </Menu.Item>
        <Menu.Item
          className={item}
          aria-label={`Varsler${alerts > 0 ? ` (${alerts} ${alerts === 1 ? "nytt" : "nye"})` : ""}`}
          onClick={() => run(onAlerts)}
        >
          <Bell size={16} aria-hidden="true" />
          <span className="flex-1">Varsler</span>
          <Count count={alerts} />
        </Menu.Item>
        {!canModerate && (
          <Menu.Item
            className={item}
            aria-label={suggestionsLabel}
            onClick={() => run(onSuggestions)}
          >
            <Inbox size={16} aria-hidden="true" />
            <span className="flex-1">{suggestionsName}</span>
            <Count count={reviewed} />
          </Menu.Item>
        )}
        {isModerator && (
          <>
            <Menu.Separator className={separator} />
            <Menu.CheckboxItem
              className={item}
              checked={!memberView}
              onCheckedChange={(on) => onMemberView(!on)}
            >
              <ShieldCheck size={16} aria-hidden="true" />
              <span className="mr-3 flex-1">Moderatormodus</span>
              <SwitchTrack on={!memberView} />
            </Menu.CheckboxItem>
          </>
        )}
        {canModerate && (
          <Menu.Item
            className={item}
            aria-label={suggestionsLabel}
            onClick={() => run(onSuggestions)}
          >
            <Inbox size={16} aria-hidden="true" />
            <span className="flex-1">Forslag</span>
            <Count count={suggestions} />
          </Menu.Item>
        )}
        {canModerate && onChecks && (
          <Menu.Item
            className={item}
            aria-label={`Ettersyn${checks > 0 ? ` (${checks})` : ""}`}
            onClick={() => run(onChecks)}
          >
            <ClipboardCheck size={16} aria-hidden="true" />
            <span className="flex-1">Ettersyn</span>
            <Count count={checks} />
          </Menu.Item>
        )}
        <Menu.Separator className={separator} />
        <Menu.CheckboxItem
          className={item}
          checked={dark}
          onCheckedChange={toggleTheme}
        >
          <Moon size={16} aria-hidden="true" />
          <span className="mr-3 flex-1">Mørk modus</span>
          <SwitchTrack on={dark} />
        </Menu.CheckboxItem>
        <Menu.Separator className={separator} />
        <Menu.Item className={item} onClick={() => run(onSignOut)}
        >
          <LogOut size={16} aria-hidden="true" />
          Logg ut
        </Menu.Item>
      </DropdownPopup>
    </DropdownMenu>
  );
}
