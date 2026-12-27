import type { ReactNode } from "react";
import type { Verdict } from "../lib/db.ts";

const NODES: Record<Verdict, ReactNode> = {
  proven: <path d="M-5 0.5 L-1.5 4 L5.5 -4" />,
  open: <circle r="2.5" />,
  contradicted: <path d="M-4 -4 L4 4 M4 -4 L-4 4" />,
  escalated: <path d="M0 -5 V1.5 M0 5 V5.2" />,
};

/** What the buyer said, joined to what the bank shows. The join is whole, waiting or broken, as the verdict is. */
export function Pair({ verdict, said, shown }: { verdict: Verdict; said: ReactNode; shown: ReactNode }) {
  return (
    <div className={`pair join-${verdict}`}>
      <section>{said}</section>
      <div className="join" aria-hidden="true">
        <span />
        <svg viewBox="-16 -16 32 32" width="32" height="32"><circle r="15" />{NODES[verdict]}</svg>
        <span />
      </div>
      <section>{shown}</section>
    </div>
  );
}
