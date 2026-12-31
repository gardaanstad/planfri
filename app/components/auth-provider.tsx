"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  loadAuthClient,
  setSessionUser,
  useSessionUser,
  whenAuthClientLoads,
  type SessionUser,
} from "../lib/session-store";
import { storeLoginIntent, type LoginIntent } from "../lib/login-intent";
import { storeMemberView } from "../lib/member-view";
import dynamic from "next/dynamic";
import { notify } from "./toast";

// Only once asked for, and then it is drawn with its sign-in button.
const LoginPrompt = dynamic(() => import("./login-prompt"), { ahead: true });

type User = SessionUser;
type AuthContext = {
  user: User | null;
  /** Acts as a moderator now: one, and not viewing the app as a member. */
  canModerate: boolean;
  /** A moderator, whether or not they view the app as a member. */
  isModerator: boolean;
  memberView: boolean;
  setMemberView: (on: boolean) => void;
  googleEnabled: boolean;
  /** Development offers signing in as a moderator or a member. */
  devLogin: boolean;
  /**
   * True for a member with a username. A guest is told why not by a toast
   * saying `reason`, which offers to log in; `intent` is picked up again
   * if they do and return.
   */
  requireLogin: (reason: string, intent?: LoginIntent) => boolean;
  /** Asks to log in; `intent` is picked up again after they return. */
  openLogin: (intent?: LoginIntent) => void;
};
type SessionState = {
  data: { user: User } | null;
  error: { status?: number } | null;
  isPending: boolean;
  isRefetching: boolean;
};
const Context = createContext<AuthContext | null>(null);
/**
 * Who is signed in, as the server rendered it (`initialUser`), then as it
 * changes (lib/session-store.ts). A signed-out visitor's page asks nothing
 * more and loads no auth code until they start signing in; a signed-in
 * member's keeps the session fresh once the page is idle: better-auth's
 * client checks it then, when the window regains focus or comes online,
 * and as other tabs sign out.
 */
export function AuthProvider({
  initialUser,
  isModerator,
  initialMemberView,
  googleEnabled,
  devLogin = false,
  children,
}: {
  initialUser: User | null;
  isModerator: boolean;
  initialMemberView: boolean;
  googleEnabled: boolean;
  devLogin?: boolean;
  children: ReactNode;
}) {
  const user = useSessionUser(initialUser);
  const signedIn = Boolean(initialUser);
  useEffect(() => {
    if (!signedIn) return;
    let unsubscribe: (() => void) | undefined;
    const stop = whenAuthClientLoads((authClient) => {
      const session = authClient.$store.atoms.session;
      unsubscribe = session.subscribe((value: SessionState) => {
        if (value.isPending || value.isRefetching) return;
        if (value.error) {
          // Signed out (or the session ended); otherwise, say offline, as was.
          if (value.error.status === 401) setSessionUser(null);
          return;
        }
        setSessionUser(value.data?.user ?? null);
      });
    });
    const idle = (run: () => void) =>
      "requestIdleCallback" in window
        ? requestIdleCallback(run, { timeout: 5000 })
        : setTimeout(run, 2000);
    idle(() => void loadAuthClient().catch(() => {}));
    return () => {
      stop();
      unsubscribe?.();
    };
  }, [signedIn]);
  const [prompt, setPrompt] = useState(false);
  const closePrompt = useCallback(() => setPrompt(false), []);
  const [memberView, setMemberViewState] = useState(initialMemberView);
  const setMemberView = useCallback((on: boolean) => {
    // The cookie first, so the server's next answers match.
    storeMemberView(on);
    setMemberViewState(on);
  }, []);
  const moderator = !!user && user.id === initialUser?.id && isModerator;
  const openLogin = useCallback((intent?: LoginIntent) => {
    storeLoginIntent(intent);
    setPrompt(true);
  }, []);
  const requireLogin = useCallback(
    (reason: string, intent?: LoginIntent) => {
      if (!user) {
        notify(reason, {
          info: true,
          action: { label: "Logg inn", run: () => openLogin(intent) },
        });
        return false;
      }
      // UsernamePrompt is over the page until a username is chosen.
      if (!user.username) {
        storeLoginIntent(intent);
        return false;
      }
      return true;
    },
    [user, openLogin],
  );
  const value = useMemo(
    () => ({
      user,
      canModerate: moderator && !memberView,
      isModerator: moderator,
      memberView: moderator && memberView,
      setMemberView,
      googleEnabled,
      devLogin,
      requireLogin,
      openLogin,
    }),
    [user, moderator, memberView, setMemberView, googleEnabled, devLogin, requireLogin, openLogin],
  );
  return (
    <Context.Provider value={value}>
      {children}
      {prompt && <LoginPrompt onClose={closePrompt} />}
    </Context.Provider>
  );
}
export function useAuth() {
  const value = useContext(Context);
  if (!value) throw new Error("useAuth requires AuthProvider");
  return value;
}
