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
  AsleepIcon,
  CarouselVerticalIcon,
  ListBoxesIcon,
  ListIcon,
  LogoutIcon,
  ScreenIcon,
  SunIcon,
  TrashCanIcon,
} from "./icons-shared";
import { type Icon } from "./icon";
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
  controlSize,
  dangerButton,
  fieldControl,
  secondaryBorder,
  secondaryButton,
  textLink,
  underHeader,
  panelScroll,
} from "../lib/ui";
import { cx } from "../lib/cn";
import { mobileQuery, useMediaQuery } from "../lib/media";
import { chooseTheme, useThemeChoice, type ThemeChoice } from "./theme-toggle";
import { SwitchTrack } from "./action-sheet";
import { Radio } from "./choice-mark";
import ProfileAvatar from "./profile-avatar";
import GoogleSignIn, { GoogleMark } from "./google-sign-in";
import SignOutPrompt from "./sign-out-prompt";
import { currentPath } from "./username-form";
import { storeLoginIntent } from "../lib/login-intent";

type User = SessionUser;

/**
 * One's settings, on one page: how the app looks in this browser, the
 * account (the Google account it signs in with, logging out, Personvern)
 * and, set apart at the end, deleting it. The profile is edited on the
 * profile itself. On its own page (`/konto`), or in the account panel
 * under its header.
 */
export default function AccountSettings({
  user,
  variant = "page",
  onSignedOut,
}: {
  user: User;
  variant?: "page" | "panel";
  /** Signed out in place; otherwise the page reloads where it is. */
  onSignedOut?: () => void;
}) {
  return (
    <div
      data-drawer-scroll={variant === "panel" ? "" : undefined}
      data-account-settings=""
      className={cx(
        variant === "panel" &&
          [
            panelScroll,
            underHeader,
          ],
      )}
    >
      {variant === "page" && (
        <header className="mb-6">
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

/** Groups after the first are ruled off by a hairline. */
const groupRule = "mt-6 border-t border-border pt-5";

/** A group of settings: its name, what it's about, then its rows. */
function SettingGroup({
  title,
  description,
  children,
  className,
  ...rest
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
  "data-settings-group"?: string;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={className} {...rest}>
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

/** A named set of rows inside a group: its name small and muted. */
function SubGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-3 first:mt-1">
      <h3 className="text-ui font-medium text-muted">{title}</h3>
      <div className="mt-0.5">{children}</div>
    </div>
  );
}

/**
 * A setting's row, bleeding past the text so a wash's edge never moves;
 * 48px on phones, like a drawer's rows.
 */
const rowShape = cx(
  "flex min-h-11 items-center gap-3 rounded-lg -mx-2 px-2 py-2 text-left text-body",
  "max-md:min-h-12",
);
const rowLayout = cx(rowShape, "text-ink");

/**
 * A pressable row: a list row's wash, at once under a fine pointer
 * (`settingHover`), or a danger's (`dangerRow`).
 */
const settingPress = cx(
  "pointer-coarse:active:bg-ink/[0.05] dark:pointer-coarse:active:bg-surface-muted/65 [-webkit-tap-highlight-color:transparent]",
  "focus-visible:-outline-offset-2",
);
const settingRow = cx(
  rowLayout,
  "pointer-fine:hover:bg-ink/[0.05] dark:pointer-fine:hover:bg-surface-muted/65",
  settingPress,
);
const dangerRow = cx(
  rowShape,
  "text-danger pointer-fine:hover:bg-danger-soft dark:pointer-fine:hover:bg-danger-soft",
  settingPress,
);

/** A row's leading icon, 20px on phones as in a drawer; muted unless coloured. */
function RowIcon({
  icon: Icon,
  className,
}: {
  icon: Icon;
  className?: string;
}) {
  const mobile = useMediaQuery(mobileQuery);
  return (
    <Icon
      size={mobile ? 20 : 16}
      className={cx("shrink-0", className ?? "text-muted")}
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
  options: { value: T; label: string; detail?: string; icon: Icon }[];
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
            className={cx(settingRow, chosen && "font-medium")}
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
  icon: Icon;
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
  icon: Icon;
}[] = [
  {
    value: "system",
    label: "Som enheten",
    detail: "Lys eller mørk etter innstillingen på enheten",
    icon: ScreenIcon,
  },
  { value: "light", label: "Lys", icon: SunIcon },
  { value: "dark", label: "Mørk", icon: AsleepIcon },
];

const densityOptions: {
  value: ListDensity;
  label: string;
  detail: string;
  icon: Icon;
}[] = [
  {
    value: "compact",
    label: "Kompakt",
    detail: "Én rad per prosjekt",
    icon: ListBoxesIcon,
  },
  {
    value: "expanded",
    label: "Utvidet",
    detail: "Kort med utdrag og bilder",
    icon: CarouselVerticalIcon,
  },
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
    <SettingGroup
      title="Visning"
      description="Lagres i denne nettleseren."
      data-settings-group="display"
    >
      <SubGroup title="Tema">
        <ChoiceRows
          label="Tema"
          value={theme}
          options={themeOptions}
          onChange={chooseTheme}
        />
      </SubGroup>
      <SubGroup title="Prosjektlisten">
        <ChoiceRows
          label="Prosjektlisten"
          value={density}
          options={densityOptions}
          onChange={storeDensity}
        />
      </SubGroup>
      <SubGroup title="Kart">
        <SwitchRow
          label="Tegnforklaring"
          detail="Hva fargene på kartet betyr"
          icon={ListIcon}
          on={legend}
          onChange={storeLegend}
        />
      </SubGroup>
    </SettingGroup>
  );
}

const memberSince = new Intl.DateTimeFormat("nb-NO", {
  month: "long",
  year: "numeric",
});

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
  const created = user.createdAt ? new Date(user.createdAt) : null;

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
      <SettingGroup title="Konto" className={groupRule} data-settings-group="account">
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
            <RowIcon icon={LogoutIcon} />
            <RowLabel label="Logg ut" />
          </button>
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
      </SettingGroup>

      <SettingGroup
        title="Slett konto"
        description="Kontoen, profilen, kommentarene, stemmene og fulgte prosjekter slettes permanent. Svar fra andre beholdes."
        className="mt-14 border-t border-border pt-5"
        data-settings-group="delete"
      >
        {!deleting ? (
          <div className="flex flex-col">
            <button
              ref={deleteTrigger}
              type="button"
              className={dangerRow}
              onClick={() => {
                setDeleting(true);
                setError(null);
              }}
            >
              <RowIcon icon={TrashCanIcon} className="text-danger" />
              <RowLabel label="Slett kontoen min" />
            </button>
          </div>
        ) : (
          <div
            className={cx(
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
              className={cx(fieldControl, "mt-2")}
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
                  className={cx(secondaryButton, "mt-3 w-full")}
                >
                  Bekreft med Google
                </Link>
              ))}
            <div className="mt-3 flex gap-2 max-xs:flex-col-reverse">
              <button
                type="button"
                className={button(cx(secondaryBorder, "flex-1 bg-surface"), controlSize)}
                disabled={busy}
                onClick={cancelDelete}
              >
                Avbryt
              </button>
              <button
                type="button"
                disabled={busy || confirmation !== user.username}
                className={cx(dangerButton, "flex-1")}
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
