"use client";
import {
  createContext,
  useCallback,
  useContext,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { authClient } from "../lib/auth-client";
import { storeLoginIntent, type LoginIntent } from "../lib/login-intent";
import { storeMemberView } from "../lib/member-view";
import dynamic from "next/dynamic";
import { notify } from "./toast";

// Only once asked for, and then it is drawn with its sign-in button.
const LoginPrompt = dynamic(() => import("./login-prompt"));

type User = typeof authClient.$Infer.Session.user;
type AuthContext = {
  user: User | null;
  pending: boolean;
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
const subscribeHydration = () => () => {};
const clientHydrated = () => true;
const serverHydrated = () => false;
const Context = createContext<AuthContext | null>(null);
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
  const { data, isPending, error } = authClient.useSession();
  const hydrated = useSyncExternalStore(
    subscribeHydration,
    clientHydrated,
    serverHydrated,
  );
  const user = hydrated
    ? (data?.user ?? (isPending && !error ? initialUser : null))
    : initialUser;
  const [prompt, setPrompt] = useState(false);
  const closePrompt = useCallback(() => setPrompt(false), []);
  const [memberView, setMemberViewState] = useState(initialMemberView);
  const setMemberView = useCallback((on: boolean) => {
    // The cookie first, so the server's next answers match.
    storeMemberView(on);
    setMemberViewState(on);
  }, []);
  const moderator = !!user && user.id === initialUser?.id && isModerator;
  function openLogin(intent?: LoginIntent) {
    storeLoginIntent(intent);
    setPrompt(true);
  }
  function requireLogin(reason: string, intent?: LoginIntent) {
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
  }
  return (
    <Context.Provider
      value={{
        user,
        pending: hydrated && isPending && !initialUser,
        canModerate: moderator && !memberView,
        isModerator: moderator,
        memberView: moderator && memberView,
        setMemberView,
        googleEnabled,
        devLogin,
        requireLogin,
        openLogin,
      }}
    >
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
