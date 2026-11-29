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
  IdCard,
  LayoutList,
  List as ListIcon,
  LogOut,
  Monitor,
  Moon,
  Palette,
  ShieldCheck,
  Sun,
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
  dangerOutlineButton,
  fieldControl,
  secondaryButton,
  textLink,
} from "../lib/ui";
import { cn } from "../lib/cn";
import { mobileQuery, useMediaQuery } from "../lib/media";
import { chooseTheme, useThemeChoice, type ThemeChoice } from "./theme-toggle";
import { SwitchTrack } from "./action-sheet";
import { Radio } from "./choice-mark";
import ProfileAvatar from "./profile-avatar";
import ProfileEditor from "./profile-editor";
import GoogleSignIn from "./google-sign-in";
import SignOutPrompt from "./sign-out-prompt";
import { currentPath } from "./username-form";
import { storeLoginIntent } from "../lib/login-intent";

type User = typeof authClient.$Infer.Session.user;

/** The settings' tabs, in order; they open on the account. */
export type SettingsTab = "account" | "profile" | "display";

const tabs: { id: SettingsTab; label: string; icon: LucideIcon }[] = [
  { id: "account", label: "Konto", icon: UserRound },
  { id: "profile", label: "Profil", icon: IdCard },
  { id: "display", label: "Visning", icon: Palette },
];

/**
 * One's settings, in tabs: the account (the Google account it signs in
 * with, logging out and, set apart at the end, deleting it), the profile
 * others see, and how the app looks in this browser. On its own page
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
          "min-h-0 flex-1 overflow-y-auto overscroll-contain px-4.5 pb-8 scrollbar-thin md:px-gutter-scroll",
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
        {tabs.map(({ id: tabId, label, icon: Icon }) => (
          <button
            type="button"
            role="tab"
            key={tabId}
            id={`${id}-${tabId}-tab`}
            className={cn(
              "-mb-px flex min-h-11 items-center justify-center gap-1.75 border-b-2 border-transparent",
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
      {/* Every tab stays mounted, so a half-written bio survives a look
          elsewhere; the one shown fades in. */}
      <div className="pt-5">
        <TabBody id={`${id}-account`} shown={tab === "account"}>
          <AccountTab
            user={user}
            embedded={variant !== "page"}
            onSignedOut={onSignedOut}
          />
        </TabBody>
        <TabBody id={`${id}-profile`} shown={tab === "profile"}>
          <ProfileTab user={user} />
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
      className={accountView}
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
 * A setting's row: a list row's wash, bleeding past the text so its edge
 * never moves; 48px on phones, like a drawer's rows.
 */
const settingRow = cn(
  "flex min-h-11 items-center gap-3 rounded-lg -mx-3 px-3 py-2 text-left text-body text-ink",
  "max-md:-mx-2 max-md:min-h-12 max-md:px-2",
  "transition-colors duration-150 motion-reduce:transition-none",
  "hover:bg-ink/[0.05] dark:hover:bg-surface-muted/65",
  "pointer-coarse:active:bg-surface-muted [-webkit-tap-highlight-color:transparent]",
  "focus-visible:-outline-offset-2",
);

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
        const Icon = option.icon;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={chosen}
            className={cn(settingRow, chosen && "font-medium")}
            onClick={() => onChange(option.value)}
          >
            <Icon
              size={mobile ? 20 : 16}
              className="shrink-0 text-muted"
              aria-hidden="true"
            />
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
  icon: Icon,
  on,
  onChange,
}: {
  label: string;
  detail?: string;
  icon: LucideIcon;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  const mobile = useMediaQuery(mobileQuery);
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
        <Icon
          size={mobile ? 20 : 16}
          className="shrink-0 text-muted"
          aria-hidden="true"
        />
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

/** What others see: the username, set once, then the editable profile. */
function ProfileTab({ user }: { user: User }) {
  return (
    <div className="space-y-6">
      <SettingGroup title="Brukernavn">
        <div className="flex items-center gap-3 rounded-xl border border-border bg-surface-subtle px-3.5 py-3">
          <ProfileAvatar
            name={user.username!}
            className="size-8 shrink-0 text-xs"
          />
          <div className="min-w-0">
            <p className="text-sm font-medium wrap-anywhere">
              @{user.username}
            </p>
            <p className="text-xs text-muted">Brukernavnet kan ikke endres.</p>
          </div>
        </div>
      </SettingGroup>
      <ProfileEditor key={user.id} user={user} />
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
      <section aria-label="Innlogging">
        <div className="flex items-center gap-3 rounded-xl border border-border bg-surface-subtle px-3.5 py-3">
          <ShieldCheck
            size={18}
            className="shrink-0 text-accent"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="text-xs text-muted">Koblet til Google</p>
            <p className="text-sm wrap-anywhere">{user.email}</p>
          </div>
        </div>
        <p className="mt-2 text-xs leading-5 text-muted">
          {created && !Number.isNaN(created.getTime()) && (
            <>Medlem siden {memberSince.format(created)}. </>
          )}
          E-posten din vises aldri for andre.{" "}
          <Link href="/personvern" className={textLink}>
            Personvern
          </Link>
        </p>
        <button
          type="button"
          className={cn(secondaryButton, "mt-4 w-full")}
          onClick={() => setSigningOut(true)}
        >
          <LogOut size={18} aria-hidden="true" />
          Logg ut
        </button>
      </section>

      <section
        aria-labelledby={`${id}-delete`}
        className="mt-8 border-t border-border pt-6"
      >
        <h2 id={`${id}-delete`} className="text-item text-ink">
          Slett konto
        </h2>
        <p className="mt-1 text-ui leading-relaxed text-muted">
          Kontoen, profilen, kommentarene, stemmene og fulgte prosjekter slettes
          permanent. Svar fra andre beholdes.
        </p>
        {!deleting ? (
          <button
            ref={deleteTrigger}
            type="button"
            className={cn(dangerOutlineButton, "mt-3 w-full")}
            onClick={() => {
              setDeleting(true);
              setError(null);
            }}
          >
            Slett kontoen min
          </button>
        ) : (
          <div
            className={cn(
              "mt-3 rounded-xl border border-danger/20 bg-danger-soft p-4",
              accountView,
            )}
          >
            <label
              htmlFor={`${id}-confirmation`}
              className="block text-ui leading-6"
            >
              Skriv <strong className="wrap-anywhere">{user.username}</strong>{" "}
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
      </section>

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
