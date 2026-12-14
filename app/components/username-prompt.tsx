"use client";
import dynamic from "next/dynamic";
import { useAuth } from "./auth-provider";

// A dialog shown modal once it's in the browser, so drawn there alone: the
// server's would be closed, and hidden, until then anyway.
const Prompt = dynamic(() => import("./username-dialog"), { ssr: false });

/**
 * Signed in without a username: one is chosen over the page before anything
 * else. A bottom sheet on phones, a card on desktop, with no way to close it
 * but signing out.
 */
export default function UsernamePrompt() {
  const { user } = useAuth();
  if (!user || user.username) return null;
  return <Prompt />;
}

