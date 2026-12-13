"use client";

import type { SessionUser } from "../lib/session-store";
import AccountSettings from "./account-settings";
import Dialog from "./dialog";

/**
 * Desktop: Innstillinger in a dialog over the map, standing from a fixed
 * top so deleting's confirmation folds open downwards. Phones have them in
 * the account's sheet instead.
 */
export default function SettingsDialog({
  user,
  onClose,
  onSignedOut,
}: {
  user: SessionUser;
  onClose: () => void;
  onSignedOut?: () => void;
}) {
  return (
    <Dialog
      title="Innstillinger"
      onClose={onClose}
      placement="top"
      className="w-[460px]"
      returnFocusSelector="[data-settings-menu]"
    >
      <div className="px-5 pt-[17px] pb-5" data-settings-dialog="">
        <h1 className="flex min-h-11 items-center pr-12 text-title">
          Innstillinger
        </h1>
        <div className="mt-3">
          <AccountSettings user={user} variant="dialog" onSignedOut={onSignedOut} />
        </div>
      </div>
    </Dialog>
  );
}
