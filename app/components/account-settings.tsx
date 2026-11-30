"use client";

import Link from "next/link";
import {
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  GalleryVertical,
  LayoutList,
  List as ListIcon,
  LogOut,
  Monitor,
  Moon,
  Palette,
  Sun,
  Trash2,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { navigateWithFreshSession } from "../lib/auth-navigation";
import { authClient } from "../lib/auth-client";
import { errorMessage } from "../lib/api-client";
import {
  defaultDensity,
  storeDensity,
  storedDensity,
  storedLegend,
  storeLegend,
  subscribeDensity,
  subscribeLegend,
  type ListDensity,
} from "../lib/explore-state";
import {
  accountView,
  dangerButton,
  fieldControl,
  secondaryButton,
  textLink,
  underHeader,
} from "../lib/ui";
import { cn } from "../lib/cn";
import { mobileQuery, useMediaQuery } from "../lib/media";
import { chooseTheme, useThemeChoice, type ThemeChoice } from "./theme-toggle";
import { SwitchTrack } from "./action-sheet";
import { Radio } from "./choice-mark";
import ProfileAvatar from "./profile-avatar";
import GoogleSignIn, { GoogleMark } from "./google-sign-in";
import SignOutPrompt from "./sign-out-prompt";
import { currentPath } from "./username-form";
import { storeLoginIntent } from "../lib/login-intent";
import { sheetScroll } from "@/app/lib/sheet-scroll";

type User = typeof authClient.$Infer.Session.user;

/** The settings' tabs, in order; they open on the account. */
export type SettingsTab = "account" | "display";

const tabs: { id: SettingsTab; label: string; icon: LucideIcon }[] = [
  { id: "account", label: "Konto", icon: UserRound },
  { id: "display", label: "Visning", icon: Palette },
];

/**
 * One's settings, in tabs: the account (the Google account it signs in
 * with, logging out and, set apart at the end, deleting it) and how the
 * app looks in this browser. The profile is edited on the profile itself. On its own page
 * (`/konto`), or in the account panel under its header.
 */
export default function AccountSettings({
  user,
  variant = "page",
  initialTab = "account",
  onSignedOut,
}: {
  user: User;
  variant?: "page" | "panel";
  initialTab?: SettingsTab;
  /** Signed out in place; otherwise the page reloads where it is. */
  onSignedOut?: () => void;
}) {
  const id = useId();
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  return (
    <div
      data-drawer-scroll={variant === "panel" ? "" : undefined}
      data-account-settings=""
      className={cn(
        variant === "panel" &&
          [
            `min-h-0 flex-1 ${sheetScroll} px-4.5 pb-8 scrollbar-thin md:px-gutter-scroll`,
            underHeader,
          ],
      )}
    >
      {variant === "page" && (
        <header className="mb-4">
          <h1 className="text-display">Innstillinger</h1>
          <div className="mt-3 flex items-center gap-2.5">
            <ProfileAvatar name={user.username!} className="size-8 text-xs" />
            <p className="min-w-0 text-sm font-medium wrap-anywhere">
              @{user.username}
            </p>
          </div>
        </header>
      )}
      {/* Drawn as the project page's tabs, on the bar's hairline. */}
      <div
        role="tablist"
        aria-label="Innstillinger"
        className="flex items-center gap-6 border-b border-border"
        onKeyDown={(event) => {
          const at = tabs.findIndex(({ id: tabId }) => tabId === tab);
          const next =
            event.key === "ArrowRight"
              ? (at + 1) % tabs.length
              : event.key === "ArrowLeft"
                ? (at - 1 + tabs.length) % tabs.length
                : event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? tabs.length - 1
                    : null;
          if (next === null) return;
          event.preventDefault();
          setTab(tabs[next].id);
          document.getElementById(`${id}-${tabs[next].id}-tab`)?.focus();
        }}
      >
        {tabs.map(({ id: tabId, label, icon: Icon }, index) => (
          <button
            type="button"
            role="tab"
            key={tabId}
            id={`${id}-${tabId}-tab`}
            className={cn(
              "relative -mb-px flex min-h-11 items-center justify-center gap-1.75 border-b-2 border-transparent",
              // Each reaches halfway across the gap to its neighbours, so
              // none is dead.
              "after:absolute after:inset-y-0",
              index > 0 ? "after:-left-3" : "after:left-0",
              index < tabs.length - 1 ? "after:-right-3" : "after:right-0",
              "text-sm leading-normal font-medium whitespace-nowrap text-muted",
              "hover:text-ink",
              "aria-selected:border-ink aria-selected:text-ink max-xs:[&>svg]:hidden",
            )}
            aria-selected={tab === tabId}
            aria-controls={`${id}-${tabId}`}
            tabIndex={tab === tabId ? 0 : -1}
            data-settings-tab={tabId}
            data-press=""
            onClick={() => setTab(tabId)}
          >
            <Icon size={16} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>
      {/* Every tab stays mounted, so a half-typed confirmation survives a
          look elsewhere. */}
      <div className="pt-5">
        <TabBody id={`${id}-account`} shown={tab === "account"}>
          <AccountTab
            user={user}
            embedded={variant !== "page"}
            onSignedOut={onSignedOut}
          />
        </TabBody>
        <TabBody id={`${id}-display`} shown={tab === "display"}>
          <DisplayTab />
        </TabBody>
      </div>
    </div>
  );
}

function TabBody({
  id,
  shown,
  children,
}: {
  id: string;
  shown: boolean;
  children: ReactNode;
}) {
  return (
    <div
      id={id}
      role="tabpanel"
      aria-labelledby={`${id}-tab`}
      hidden={!shown}
    >
      {children}
    </div>
  );
}

/** A group of settings: its name, what it's about, then its rows. */
function SettingGroup({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={className}>
      <h2 id={id} className="text-item text-ink">
        {title}
      </h2>
      {description && (
        <p className="mt-1 text-ui leading-relaxed text-muted">{description}</p>
      )}
      <div className="mt-2">{children}</div>
    </section>
  );
}

/**
 * A setting's row, bleeding past the text so a wash's edge never moves;
 * 48px on phones, like a drawer's rows.
 */
const rowLayout = cn(
  "flex min-h-11 items-center gap-3 rounded-lg -mx-3 px-3 py-2 text-left text-body text-ink",
  "max-md:-mx-2 max-md:min-h-12 max-md:px-2",
);

/** A pressable row: a list row's wash, at once under a fine pointer. */
const settingRow = cn(
  rowLayout,
  "pointer-fine:hover:bg-ink/[0.05] dark:pointer-fine:hover:bg-surface-muted/65",
  "pointer-coarse:active:bg-ink/[0.05] dark:pointer-coarse:active:bg-surface-muted/65 [-webkit-tap-highlight-color:transparent]",
  "focus-visible:-outline-offset-2",
);

/** A row's leading icon, 20px on phones as in a drawer. */
function RowIcon({
  icon: Icon,
  className,
}: {
  icon: LucideIcon;
  className?: string;
}) {
  const mobile = useMediaQuery(mobileQuery);
  return (
    <Icon
      size={mobile ? 20 : 16}
      className={cn("shrink-0 text-muted", className)}
      aria-hidden="true"
    />
  );
}

function RowLabel({ label, detail }: { label: string; detail?: string }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span>{label}</span>
      {detail && (
        <span className="text-xs leading-5 font-normal text-muted">
          {detail}
        </span>
      )}
    </span>
  );
}

/** One choice of several: a radio at each row's end, the chosen one in medium. */
function ChoiceRows<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; detail?: string; icon: LucideIcon }[];
  onChange: (value: T) => void;
}) {
  const mobile = useMediaQuery(mobileQuery);
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col">
      {options.map((option) => {
        const chosen = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={chosen}
            className={cn(settingRow, chosen && "font-medium")}
            onClick={() => onChange(option.value)}
          >
            <RowIcon icon={option.icon} />
            <RowLabel label={option.label} detail={option.detail} />
            <Radio chosen={chosen} large={mobile} />
          </button>
        );
      })}
    </div>
  );
}

/** An on/off setting: a switch at the row's end. */
function SwitchRow({
  label,
  detail,
  icon,
  on,
  onChange,
}: {
  label: string;
  detail?: string;
  icon: LucideIcon;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="flex flex-col">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        className={settingRow}
        onClick={() => onChange(!on)}
      >
        <RowIcon icon={icon} />
        <RowLabel label={label} detail={detail} />
        <SwitchTrack on={on} />
      </button>
    </div>
  );
}

const themeOptions: {
  value: ThemeChoice;
  label: string;
  detail?: string;
  icon: LucideIcon;
}[] = [
  {
    value: "system",
    label: "Som enheten",
    detail: "Lys eller mørk etter innstillingen på enheten",
    icon: Monitor,
  },
  { value: "light", label: "Lys", icon: Sun },
  { value: "dark", label: "Mørk", icon: Moon },
];

const densityOptions: {
  value: ListDensity;
  label: string;
  detail: string;
  icon: LucideIcon;
}[] = [
  {
    value: "compact",
    label: "Kompakt",
    detail: "Én rad per prosjekt",
    icon: LayoutList,
  },
  {
    value: "expanded",
    label: "Utvidet",
    detail: "Kort med utdrag og bilder",
    icon: GalleryVertical,
  },
];

/** How the app looks, kept in this browser. */
function DisplayTab() {
  const theme = useThemeChoice();
  const density = useSyncExternalStore(
    subscribeDensity,
    storedDensity,
    (): ListDensity => defaultDensity,
  );
  const legend = useSyncExternalStore(
    subscribeLegend,
    storedLegend,
    () => false,
  );
  return (
    <div className="space-y-7">
      <SettingGroup title="Tema">
        <ChoiceRows
          label="Tema"
          value={theme}
          options={themeOptions}
          onChange={chooseTheme}
        />
      </SettingGroup>
      <SettingGroup title="Prosjektlisten">
        <ChoiceRows
          label="Prosjektlisten"
          value={density}
          options={densityOptions}
          onChange={storeDensity}
        />
      </SettingGroup>
      <SettingGroup title="Kart">
        <SwitchRow
          label="Tegnforklaring"
          detail="Hva fargene på kartet betyr"
          icon={ListIcon}
          on={legend}
          onChange={storeLegend}
        />
      </SettingGroup>
      <p className="text-xs leading-5 text-muted">
        Visningen lagres i denne nettleseren.
      </p>
    </div>
  );
}

const memberSince = new Intl.DateTimeFormat("nb-NO", {
  month: "long",
  year: "numeric",
});

function AccountTab({
  user,
  embedded,
  onSignedOut,
}: {
  user: User;
  embedded: boolean;
  onSignedOut?: () => void;
}) {
  const id = useId();
  const mobile = useMediaQuery(mobileQuery);
  const [signingOut, setSigningOut] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [reauth, setReauth] = useState(false);
  const deleteTrigger = useRef<HTMLButtonElement>(null);
  const created = user.createdAt ? new Date(user.createdAt) : null;

  async function deleteAccount() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await authClient.deleteUser();
      if (result.error) {
        if (result.error.code === "SESSION_EXPIRED") {
          setReauth(true);
          throw new Error(
            "Bekreft Google-kontoen på nytt før du sletter kontoen.",
          );
        }
        throw new Error("Kunne ikke slette kontoen. Prøv igjen.");
      }
      navigateWithFreshSession("/");
    } catch (failure) {
      setError(errorMessage(failure, "Noe gikk galt. Prøv igjen."));
    } finally {
      setBusy(false);
    }
  }

  function cancelDelete() {
    setDeleting(false);
    setConfirmation("");
    setReauth(false);
    setError(null);
    requestAnimationFrame(() =>
      deleteTrigger.current?.focus({ preventScroll: true }),
    );
  }

  return (
    <>
      <SettingGroup title="Innlogging">
        <div className="flex flex-col">
          <div className={rowLayout}>
            <GoogleMark className={mobile ? "size-5" : "size-4"} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="wrap-anywhere">{user.email}</span>
              <span className="text-xs leading-5 text-muted">
                Koblet til Google
              </span>
            </span>
          </div>
          <button
            type="button"
            className={settingRow}
            onClick={() => setSigningOut(true)}
          >
            <RowIcon icon={LogOut} />
            <RowLabel label="Logg ut" />
          </button>
        </div>
        <p className="mt-3 text-xs leading-5 text-muted">
          {created && !Number.isNaN(created.getTime()) && (
            <>Medlem siden {memberSince.format(created)}. </>
          )}
          E-posten din vises aldri for andre.{" "}
          <Link href="/personvern" className={textLink}>
            Personvern
          </Link>
        </p>
      </SettingGroup>

      <SettingGroup
        title="Slett konto"
        description="Kontoen, profilen, kommentarene, stemmene og fulgte prosjekter slettes permanent. Svar fra andre beholdes."
        className="mt-7 border-t border-border pt-6"
      >
        {!deleting ? (
          <div className="flex flex-col">
            <button
              ref={deleteTrigger}
              type="button"
              className={cn(
                settingRow,
                "text-danger pointer-fine:hover:bg-danger-soft dark:pointer-fine:hover:bg-danger-soft",
              )}
              onClick={() => {
                setDeleting(true);
                setError(null);
              }}
            >
              <RowIcon icon={Trash2} className="text-danger" />
              <RowLabel label="Slett kontoen min" />
            </button>
          </div>
        ) : (
          <div
            className={cn(
              "mt-1 rounded-xl border border-danger/20 bg-danger-soft p-4",
              accountView,
            )}
          >
            <label
              htmlFor={`${id}-confirmation`}
              className="block text-ui leading-6"
            >
              Skriv <span className="font-medium wrap-anywhere">{user.username}</span>{" "}
              for å bekrefte.
            </label>
            <input
              id={`${id}-confirmation`}
              aria-label="Bekreft brukernavn for sletting"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
              disabled={busy}
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              className={cn(fieldControl, "mt-2")}
            />
            <div aria-live="polite" aria-atomic="true">
              {error && (
                <p role="alert" className="mt-2 text-xs leading-6 text-danger">
                  {error}
                </p>
              )}
            </div>
            {reauth &&
              (embedded ? (
                // Back from Google to these settings, where they were.
                <div
                  className="mt-3"
                  onClickCapture={() => storeLoginIntent({ type: "account" })}
                >
                  <GoogleSignIn
                    next={currentPath()}
                    reauthenticate
                    label="Bekreft med Google"
                  />
                </div>
              ) : (
                <Link
                  href="/logg-inn?next=%2Fkonto&reauth=1"
                  className={cn(secondaryButton, "mt-3 w-full")}
                >
                  Bekreft med Google
                </Link>
              ))}
            <div className="mt-3 flex gap-2 max-xs:flex-col-reverse">
              <button
                type="button"
                className={cn(secondaryButton, "flex-1 bg-surface")}
                disabled={busy}
                onClick={cancelDelete}
              >
                Avbryt
              </button>
              <button
                type="button"
                disabled={busy || confirmation !== user.username}
                className={cn(dangerButton, "flex-1")}
                onClick={() => void deleteAccount()}
              >
                {busy ? "Sletter …" : "Slett konto permanent"}
              </button>
            </div>
          </div>
        )}
      </SettingGroup>

      {signingOut && (
        <SignOutPrompt
          mobile={mobile}
          onClose={() => setSigningOut(false)}
          onSignedOut={() => {
            setSigningOut(false);
            if (onSignedOut) onSignedOut();
            else navigateWithFreshSession(embedded ? currentPath() : "/");
          }}
        />
      )}
    </>
  );
}
