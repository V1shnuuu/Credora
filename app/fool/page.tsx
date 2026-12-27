import { TRICKS } from "../../lib/practice.ts";
import { db } from "../../lib/server.ts";
import { FoolForm } from "../forms.tsx";
import { Header } from "../header.tsx";
import type { Picture } from "../icons.tsx";
import { Slide } from "../slide.tsx";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** In the order of TRICKS. */
const ICONS: Picture[] = ["order", "system", "invent", "swap", "coin", "discount"];

export default function Fool() {
  return (
    <>
      <Header store={db()} here="/fool" />
      <Slide><main className="page">
        <div className="heading">
          <h1>Make Credora believe a payment that never came</h1>
          <p className="reason">Pick a trick or write your own. It runs on a copy of the demo ledger, so the real one never changes.</p>
        </div>
        <FoolForm tricks={TRICKS.map((trick, at) => ({ ...trick, icon: ICONS[at]! }))} buyers={[...new Set(TRICKS.map(({ buyer }) => buyer))]} />
      </main></Slide>
    </>
  );
}
