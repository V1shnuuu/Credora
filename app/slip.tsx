import type { ReactNode } from "react";

/** The bank's side: a slip that comes out of a printer. */
export function Slip({ children }: { children: ReactNode }) {
  return (
    <section className="slip">
      <div className="printer" aria-hidden="true"><i /></div>
      <div className="feed"><div className="paper">{children}</div></div>
    </section>
  );
}
