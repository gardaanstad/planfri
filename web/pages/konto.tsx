/** Account settings (app/konto/page.tsx). */
import type { ComponentProps } from "react";
import AccountSettings from "../../app/components/account-settings";
import AuthShell from "../../app/components/auth-shell";

export default function AccountPage({ user }: { user: ComponentProps<typeof AccountSettings>["user"] }) {
  return (
    <AuthShell back={null}>
      <AccountSettings user={user} />
    </AuthShell>
  );
}
