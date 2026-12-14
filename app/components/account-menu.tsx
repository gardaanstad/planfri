"use client";
import {
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from "react";
import { Menu } from "@base-ui/react/menu";
import {
  Bell,
  BookOpen,
  Bookmark,
  ChevronRight,
  Inbox,
  List as ListIcon,
  LogOut,
  Moon,
  Settings,
  ShieldCheck,
  UserRound,
  UsersRound,
} from "lucide-react";
import { useAuth } from "./auth-provider";
import { toggleTheme, useTheme } from "./theme-toggle";
import ActionSheet, { SwitchTrack, type SheetAction } from "./action-sheet";
import ProfileAvatar from "./profile-avatar";
import { useReading } from "./reading-mode";
import { DropdownMenu, DropdownPopup, DropdownTrigger } from "./dropdown";
import { Radio } from "./choice-mark";
import { cx } from "../lib/cn";
import {
  storedLegend,
  storeLegend,
  subscribeLegend,
} from "../lib/explore-state";
import {
  countBadge,
  menuItem as item,
  menuSeparator as separator,
} from "../lib/ui";

/**
 * Phones: Lesemodus's switch in a settings sheet, below Mørk modus: the
 * list and panels at full height, the map put away.
 */
export function readingRows(mode: ReturnType<typeof useReading>): SheetAction[] {
  if (!mode) return [];
  return [
    {
      id: "reading",
      label: "Lesemodus",
      icon: <BookOpen size={20} />,
      checked: mode.reading,
      onSelect: mode.toggle,
      keepsOpen: true,
    },
  ];
}

/** Whether the map's legend is shown, as the settings keep it. */
function useLegend() {
  return useSyncExternalStore(subscribeLegend, storedLegend, () => false);
}

function Count({ count }: { count: number }) {
  return count > 0 ? (
    <span className={countBadge}>{count > 99 ? "99+" : count}</span>
  ) : null;
}

/**
 * The signed-in member's menu from their avatar. On phones, a sheet headed
 * by who they are (avatar, name, "Se profil"), then what they saved, their
 * alerts and their suggestions, how the list is laid out, the map's
 * legend, dark mode and the settings, then logging out. Moderators switch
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
  queued,
  alerts,
  onAlerts,
  onSuggestions,
  onUsers,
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
  /** Moderators: suggestions waiting, and projects with a serious issue in Ettersyn. */
  queued: number;
  /** The member's alerts not yet seen in "Varsler". */
  alerts: number;
  onAlerts: () => void;
  /** Moderators: Forslag, with Ettersyn in it. */
  onSuggestions: () => void;
  /** Moderators: Brukere, every registered user. */
  onUsers: () => void;
  onSignOut: () => void;
  /** Phones: how the list is laid out, chosen above dark mode. */
  display?: SheetAction[];
}) {
  const { user, isModerator, memberView, canModerate } = useAuth();
  const dark = useTheme() === "dark";
  const legend = useLegend();
  const readingMode = useReading();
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
              detail: "Med ettersyn",
              icon: <Inbox size={20} />,
              trailing: <Count count={queued} />,
              onSelect: onSuggestions,
            },
            {
              id: "users",
              label: "Brukere",
              icon: <UsersRound size={20} />,
              onSelect: onUsers,
            },
          ]
        : []),
      ...display.map((action, index) => ({ ...action, divided: index === 0 })),
      {
        id: "legend",
        label: "Tegnforklaring",
        icon: <ListIcon size={20} />,
        checked: legend,
        onSelect: () => storeLegend(!legend),
        keepsOpen: true,
        divided: display.length === 0,
      },
      {
        id: "theme",
        label: "Mørk modus",
        icon: <Moon size={20} />,
        checked: dark,
        onSelect: toggleTheme,
        keepsOpen: true,
      },
      ...readingRows(readingMode),
      {
        id: "settings",
        label: "Innstillinger",
        icon: <Settings size={20} />,
        onSelect: onSettings,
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
          {/* A soft band of the accent as a cover, the avatar standing on
              its edge, ringed in the card's surface. */}
          <div
            aria-hidden="true"
            className="-mx-1.5 -mt-1.5 h-14 bg-accent-soft"
          />
          <div className="px-2.5 pb-3">
            <span className="-mt-8 inline-flex rounded-full bg-surface p-[3px]">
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
          <UserRound size={16} aria-hidden="true" />
          <span className="flex-1">Gå til profil</span>
          <ChevronRight size={14} className="shrink-0 text-muted" aria-hidden="true" />
        </Menu.Item>
        <Menu.Separator className={separator} />
        <Menu.Item className={item} onClick={() => run(onSignOut)}>
          <LogOut size={16} aria-hidden="true" />
          Logg ut
        </Menu.Item>
      </DropdownPopup>
    </DropdownMenu>
  );
}

/** One of the list's views, as the settings menu offers them. */
export type ViewOption<V extends string> = {
  value: V;
  label: string;
  Icon: ComponentType<{ size?: number; "aria-hidden"?: boolean | "true" }>;
};

/**
 * Desktop: the settings' button on the account's pill, and its menu up from
 * it: the list's view (Kompakt / Utvidet, a radio at each row's end), the
 * map's legend, dark mode and, signed in, the way to all the settings.
 */
export function SettingsMenu<V extends string>({
  triggerClassName,
  trigger,
  triggerLabel = "Innstillinger",
  views,
  onSettings,
}: {
  triggerClassName: string;
  trigger: ReactNode;
  triggerLabel?: string;
  /** The list's views, the one shown and the way to change it. */
  views?: { value: V; options: readonly ViewOption<V>[]; onChange: (value: V) => void };
  /** Opens the settings; none while signed out. */
  onSettings?: () => void;
}) {
  const dark = useTheme() === "dark";
  const legend = useLegend();
  const readingMode = useReading();
  const button = useRef<HTMLButtonElement>(null);
  // A panel opened from the menu returns focus to the button, not to the
  // item that is gone once the menu closes.
  function run(action: () => void) {
    button.current?.focus({ preventScroll: true });
    action();
  }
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
      <DropdownPopup aria-label="Innstillinger" side="top" align="end" wide>
        {views && (
          <>
            <Menu.RadioGroup
              aria-label="Visning"
              value={views.value}
              onValueChange={(value) => views.onChange(value as V)}
            >
              {views.options.map(({ value, label, Icon }) => (
                <Menu.RadioItem
                  key={value}
                  className={item}
                  value={value}
                  // Stays open, so the two can be compared.
                  closeOnClick={false}
                  data-view={value}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span
                    className={cx("mr-3 flex-1", views.value === value && "font-medium")}
                  >
                    {label}
                  </span>
                  <Radio chosen={views.value === value} />
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
            <Menu.Separator className={separator} />
          </>
        )}
        <Menu.CheckboxItem
          className={item}
          checked={legend}
          onCheckedChange={storeLegend}
        >
          <ListIcon size={16} aria-hidden="true" />
          <span className="mr-3 flex-1">Tegnforklaring</span>
          <SwitchTrack on={legend} />
        </Menu.CheckboxItem>
        <Menu.CheckboxItem
          className={item}
          checked={dark}
          onCheckedChange={toggleTheme}
        >
          <Moon size={16} aria-hidden="true" />
          <span className="mr-3 flex-1">Mørk modus</span>
          <SwitchTrack on={dark} />
        </Menu.CheckboxItem>
        {readingMode && (
          <Menu.CheckboxItem
            className={item}
            checked={readingMode.reading}
            onCheckedChange={readingMode.toggle}
            data-reading-switch=""
          >
            <BookOpen size={16} aria-hidden="true" />
            <span className="mr-3 flex-1">Lesemodus</span>
            <SwitchTrack on={readingMode.reading} />
          </Menu.CheckboxItem>
        )}
        {onSettings && (
          <Menu.Item className={item} onClick={() => run(onSettings)}>
            <Settings size={16} aria-hidden="true" />
            Innstillinger
          </Menu.Item>
        )}
      </DropdownPopup>
    </DropdownMenu>
  );
}

/**
 * Desktop: a moderator's shield on the account's pill, and its menu up from
 * it: Moderatormodus, and with it on, Ettersyn og forslag (the queue, its
 * count beside it) and Brukere, the panel of every registered user. The
 * shield carries the queue's dot while suggestions wait or projects need a
 * look.
 */
export function ModeratorMenu({
  triggerClassName,
  trigger,
  triggerLabel,
  queued,
  onSuggestions,
  onUsers,
  onMemberView,
}: {
  triggerClassName: string;
  trigger: ReactNode;
  triggerLabel: string;
  queued: number;
  onSuggestions: () => void;
  onUsers: () => void;
  onMemberView: (on: boolean) => void;
}) {
  const { memberView, canModerate } = useAuth();
  const button = useRef<HTMLButtonElement>(null);
  // A panel opened from the menu returns focus to the shield.
  function run(action: () => void) {
    button.current?.focus({ preventScroll: true });
    action();
  }
  return (
    <DropdownMenu>
      <DropdownTrigger
        ref={button}
        className={triggerClassName}
        aria-label={triggerLabel}
        data-tooltip="Moderator"
        data-moderator-menu=""
      >
        {trigger}
      </DropdownTrigger>
      <DropdownPopup aria-label="Moderator" side="top" align="end" wide>
        <Menu.CheckboxItem
          className={item}
          checked={!memberView}
          onCheckedChange={(on) => onMemberView(!on)}
        >
          <ShieldCheck size={16} aria-hidden="true" />
          <span className="mr-3 flex-1">Moderatormodus</span>
          <SwitchTrack on={!memberView} />
        </Menu.CheckboxItem>
        {canModerate && (
          <>
            <Menu.Separator className={separator} />
            <Menu.Item className={item} onClick={() => run(onSuggestions)}>
              <Inbox size={16} aria-hidden="true" />
              <span className="mr-3 flex-1">Ettersyn og forslag</span>
              <Count count={queued} />
            </Menu.Item>
            <Menu.Item className={item} onClick={() => run(onUsers)}>
              <UsersRound size={16} aria-hidden="true" />
              Brukere
            </Menu.Item>
          </>
        )}
      </DropdownPopup>
    </DropdownMenu>
  );
}
