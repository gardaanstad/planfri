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
  type LucideIcon,
  Monitor,
  Moon,
  Sun,
} from "lucide-react";
import { navigateWithFreshSession } from "../lib/auth-navigation";
import { loadAuthClient, type SessionUser } from "../lib/session-store";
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
  button,
  dangerTone,
  dangerOutlineTone,
  fieldControl,
  secondaryBorder,
  secondaryTone,
  segmentedFrame,
  segmentedOption,
  smallControlSize,
  textLink,
  underHeaderGap,
  panelScroll,
} from "../lib/ui";
import { radioKeys, radioTab } from "./radio-keys";
import { cx } from "../lib/cn";
import { mobileQuery, useMediaQuery } from "../lib/media";
import { chooseTheme, useThemeChoice, type ThemeChoice } from "./theme-toggle";
import { SwitchTrack } from "./action-sheet";
import ProfileAvatar from "./profile-avatar";
import GoogleSignIn, { GoogleMark } from "./google-sign-in";
import SignOutPrompt from "./sign-out-prompt";
import { currentPath } from "./username-form";
import { storeLoginIntent } from "../lib/login-intent";

type User = SessionUser;

/**
 * One's settings, on one page: Visning (theme, the list's view, the map's
 * legend), kept in this browser, then Konto (the Google account, logging
 * out, deleting it). Each setting is one row, its name at the start and its
 * control at the end. The profile is edited on the profile itself. On its
 * own page (`/konto`), in the account panel on phones, or in a dialog on
 * desktop (`SettingsDialog`).
 */
export default function AccountSettings({
  user,
  variant = "page",
  onSignedOut,
}: {
  user: User;
  variant?: "page" | "panel" | "dialog";
  /** Signed out in place; otherwise the page reloads where it is. */
  onSignedOut?: () => void;
}) {
  return (
    <div
      data-drawer-scroll={variant === "panel" ? "" : undefined}
      data-account-settings=""
      className={cx(variant === "panel" && [panelScroll, underHeaderGap])}
    >
      {variant === "page" && (
        <header className="mb-7">
          <h1 className="text-display">Innstillinger</h1>
          <div className="mt-3 flex items-center gap-2.5">
            <ProfileAvatar name={user.username!} className="size-8 text-xs" />
            <p className="min-w-0 text-sm font-medium wrap-anywhere">
              @{user.username}
            </p>
          </div>
        </header>
      )}
      <DisplaySettings />
      <AccountSection
        user={user}
        embedded={variant !== "page"}
        onSignedOut={onSignedOut}
      />
    </div>
  );
}

/** A group of settings under a quiet name: Visning, Konto. */
function SettingGroup({
  title,
  children,
  className,
  ...rest
}: {
  title: string;
  children: ReactNode;
  className?: string;
  "data-settings-group"?: string;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={className} {...rest}>
      <h2 id={id} className="text-ui font-medium text-muted">
        {title}
      </h2>
      <div className="mt-1 flex flex-col">{children}</div>
    </section>
  );
}

/** A row's height: 48px, as a drawer's rows are. */
const rowShape = "flex min-h-12 items-center gap-3 py-2 text-left";

/** A setting's name and, under it, a line on what it does. */
function RowLabel({
  id,
  label,
  detail,
  className,
}: {
  id?: string;
  label: ReactNode;
  detail?: ReactNode;
  className?: string;
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span id={id} className={cx("text-body text-ink", className)}>
        {label}
      </span>
      {detail && (
        <span className="text-xs leading-5 text-muted">{detail}</span>
      )}
    </span>
  );
}

/** One setting: its name at the start, its control at the end. */
function SettingRow({
  label,
  detail,
  children,
}: {
  label: string;
  detail?: ReactNode;
  children: (labelId: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={rowShape}>
      <RowLabel id={id} label={label} detail={detail} />
      {children(id)}
    </div>
  );
}

/**
 * Two or three choices side by side in a segmented control, each with its
 * icon; the chosen one raised.
 */
function Segmented<T extends string>({
  labelledBy,
  value,
  options,
  onChange,
}: {
  labelledBy: string;
  value: T;
  options: { value: T; label: string; icon: LucideIcon; tooltip?: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      onKeyDown={radioKeys}
      className={cx(segmentedFrame, "shrink-0")}
    >
      {options.map(({ value: option, label, icon: Icon, tooltip }) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={option === value}
          tabIndex={radioTab(option === value)}
          data-tooltip={tooltip}
          className={cx(segmentedOption, "px-2.5 text-ui")}
          onClick={() => onChange(option)}
        >
          <Icon size={14} aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>
  );
}

/**
 * An on/off setting: the whole row is the switch, washed under the pointer
 * past its text so the words don't move.
 */
function SwitchRow({
  label,
  detail,
  on,
  onChange,
}: {
  label: string;
  detail?: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={cx(
        rowShape,
        "-mx-3 rounded-lg px-3 max-md:-mx-2 max-md:px-2",
        "pointer-fine:hover:bg-ink/[0.05] dark:pointer-fine:hover:bg-surface-muted/65",
        "pointer-coarse:active:bg-ink/[0.05] dark:pointer-coarse:active:bg-surface-muted/65 [-webkit-tap-highlight-color:transparent]",
        "focus-visible:-outline-offset-2",
      )}
      onClick={() => onChange(!on)}
    >
      <RowLabel label={label} detail={detail} />
      <SwitchTrack on={on} />
    </button>
  );
}

const themeOptions: {
  value: ThemeChoice;
  label: string;
  icon: LucideIcon;
  tooltip?: string;
}[] = [
  { value: "system", label: "Auto", icon: Monitor, tooltip: "Som enheten" },
  { value: "light", label: "Lys", icon: Sun },
  { value: "dark", label: "Mørk", icon: Moon },
];

const densityOptions: {
  value: ListDensity;
  label: string;
  icon: LucideIcon;
}[] = [
  { value: "compact", label: "Kompakt", icon: LayoutList },
  { value: "expanded", label: "Utvidet", icon: GalleryVertical },
];

/** How the app looks, kept in this browser. */
function DisplaySettings() {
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
    <SettingGroup title="Visning" data-settings-group="display">
      <SettingRow label="Tema">
        {(id) => (
          <Segmented
            labelledBy={id}
            value={theme}
            options={themeOptions}
            onChange={chooseTheme}
          />
        )}
      </SettingRow>
      <SettingRow label="Prosjektlisten">
        {(id) => (
          <Segmented
            labelledBy={id}
            value={density}
            options={densityOptions}
            onChange={storeDensity}
          />
        )}
      </SettingRow>
      <SwitchRow
        label="Tegnforklaring"
        detail="Vis hva fargene på kartet betyr"
        on={legend}
        onChange={storeLegend}
      />
    </SettingGroup>
  );
}

/** A button at a row's end. */
const rowButton = button(secondaryTone, cx(smallControlSize, "shrink-0"));
const rowDangerButton = button(
  dangerOutlineTone,
  cx(smallControlSize, "shrink-0"),
);

function AccountSection({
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

  async function deleteAccount() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const authClient = await loadAuthClient();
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
      <SettingGroup
        title="Konto"
        className="mt-6"
        data-settings-group="account"
      >
        <div className={rowShape}>
          <GoogleMark className="size-5" />
          <RowLabel
            label={user.email}
            className="wrap-anywhere"
            detail="Logget inn med Google"
          />
          <button
            type="button"
            className={rowButton}
            onClick={() => setSigningOut(true)}
          >
            Logg ut
          </button>
        </div>
        <div className={rowShape} data-settings-group="delete">
          <RowLabel
            label="Slett konto"
            detail="Profil, kommentarer og stemmer slettes for godt"
          />
          {!deleting && (
            <button
              ref={deleteTrigger}
              type="button"
              aria-label="Slett kontoen min"
              className={rowDangerButton}
              onClick={() => {
                setDeleting(true);
                setError(null);
              }}
            >
              Slett
            </button>
          )}
        </div>
        {deleting && (
          <div
            className={cx(
              "mt-1 mb-2 rounded-xl border border-danger/20 bg-danger-soft p-4",
              accountView,
            )}
          >
            <label
              htmlFor={`${id}-confirmation`}
              className="block text-ui leading-5"
            >
              Svar andre har skrevet til deg blir stående. Skriv{" "}
              <span className="font-semibold wrap-anywhere">
                {user.username}
              </span>{" "}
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
              className={cx(fieldControl, "mt-3 bg-surface")}
            />
            <div aria-live="polite" aria-atomic="true">
              {error && (
                <p role="alert" className="mt-2 text-xs leading-5 text-danger">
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
                  className={cx(
                    button(cx(secondaryBorder, "bg-surface"), smallControlSize),
                    "mt-3 w-full",
                  )}
                >
                  Bekreft med Google
                </Link>
              ))}
            <div className="mt-3 flex justify-end gap-2 max-xs:flex-col-reverse">
              <button
                type="button"
                className={button(
                  cx(secondaryBorder, "bg-surface"),
                  smallControlSize,
                )}
                disabled={busy}
                onClick={cancelDelete}
              >
                Avbryt
              </button>
              <button
                type="button"
                disabled={busy || confirmation !== user.username}
                className={button(dangerTone, smallControlSize)}
                onClick={() => void deleteAccount()}
              >
                {busy ? "Sletter …" : "Slett konto permanent"}
              </button>
            </div>
          </div>
        )}
      </SettingGroup>

      <p className="mt-5 text-xs leading-5 text-muted">
        E-posten din vises aldri for andre.{" "}
        <Link href="/personvern" className={textLink}>
          Personvern
        </Link>
      </p>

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
