import type { ReactNode } from "react";
import { Avatar } from "./icons.tsx";

/** The buyer's side: a phone showing who wrote, and what. */
export function Phone({ name, note, children }: { name: string; note: string; children: ReactNode }) {
  return (
    <section className="phone">
      <div className="screen">
        <header><Avatar name={name} /><div><h2>{name}</h2><small>{note}</small></div></header>
        <div className="chat">{children}</div>
      </div>
    </section>
  );
}
