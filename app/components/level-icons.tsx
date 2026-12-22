/** A road's levels as small signs, in the line icons' measure (24 units, 2 wide). */
import type { ReactNode } from "react";
import type { DeckForm } from "../lib/street";

const Sign = ({ children }: { children: ReactNode }) => (
  <svg className="shrink-0" width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
export const levelIcons: Record<DeckForm, ReactNode> = {
  bore: (
    <Sign>
      <path d="M2 4h20M4 20v-4a8 8 0 0 1 16 0v4M2 20h20" />
    </Sign>
  ),
  box: (
    <Sign>
      <path d="M2 6h20M4 6v14M20 6v14M12 6v14M2 20h20" />
    </Sign>
  ),
  bridge: (
    <Sign>
      <path d="M2 8h20M2 4v4M22 4v4M8 8v12M16 8v12M2 20h20" />
    </Sign>
  ),
};
