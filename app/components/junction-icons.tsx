/** An intersection's forms and rules as small signs, in the line icons' measure (24 units, 2 wide). */
import type { ReactNode } from "react";
import type { JunctionControl, JunctionForm } from "../lib/junction";

const Sign = ({ children }: { children: ReactNode }) => (
  <svg className="shrink-0" width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const formIcons: Record<JunctionForm, ReactNode> = {
  cross: (
    <Sign>
      <path d="M9 2v5a2 2 0 0 1-2 2H2M22 9h-5a2 2 0 0 1-2-2V2M15 22v-5a2 2 0 0 1 2-2h5M2 15h5a2 2 0 0 1 2 2v5" />
    </Sign>
  ),
  roundabout: (
    <Sign>
      <circle cx={12} cy={12} r={2.5} />
      <path d="M9.5 2v2.4a8 8 0 0 0-5.1 5.1H2M22 9.5h-2.4a8 8 0 0 0-5.1-5.1V2M14.5 22v-2.4a8 8 0 0 0 5.1-5.1H22M2 14.5h2.4a8 8 0 0 0 5.1 5.1V22" />
    </Sign>
  ),
  interchange: (
    <Sign>
      <path d="M2 9h5M17 9h5M2 15h5M17 15h5M9 2v20M15 2v20" />
      <path d="M4 5a6 6 0 0 0 5-1M20 19a6 6 0 0 0-5 1" />
    </Sign>
  ),
};

/** The signs a driver meets: the crossroads warning where the right-hand rule holds, give way, the lights. */
export const controlIcons: Record<JunctionControl, ReactNode> = {
  right: (
    <Sign>
      <path d="M12 3 22 20H2Z" />
      <path d="m9.5 11.5 5 5M14.5 11.5l-5 5" />
    </Sign>
  ),
  yield: (
    <Sign>
      <path d="M2 4h20L12 21Z" />
    </Sign>
  ),
  signals: (
    <Sign>
      <rect x={7} y={2} width={10} height={20} rx={3} />
      <path d="M12 7h.01M12 12h.01M12 17h.01" strokeWidth={2.5} />
    </Sign>
  ),
};

/** A kerb round a corner, for its radius. */
export const CornerIcon = () => (
  <Sign>
    <path d="M4 3v7a10 10 0 0 0 10 10h7" />
  </Sign>
);
/** A roundabout's island. */
export const IslandIcon = () => (
  <Sign>
    <circle cx={12} cy={12} r={9} strokeDasharray="3 3.3" />
    <circle cx={12} cy={12} r={3.5} fill="currentColor" />
  </Sign>
);
