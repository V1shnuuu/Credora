import type { ReactNode } from "react";
import type { Verdict } from "../lib/db.ts";
import { Lock } from "./icons.tsx";
import { Phone } from "./phone.tsx";
import { Slip } from "./slip.tsx";

const Chain = () => <span className="chain"><i /><i /><i /><i /><i /></span>;

type Props = { verdict: Verdict; name: string; note: string; said: ReactNode; shown: ReactNode; turn?: number };

/** The buyer's phone and the bank's slip, chained by a lock. A new `turn` prints a new slip and leaves the phone alone. */
export function Pair({ verdict, name, note, said, shown, turn = 0 }: Props) {
  return (
    <div className="stage">
      <div className={`pair ${verdict}`}>
        <Phone name={name} note={note}>{said}</Phone>
        <div className="join" key={`lock-${turn}`} aria-hidden="true"><Chain /><Lock verdict={verdict} /><Chain /></div>
        <Slip key={`slip-${turn}`}>{shown}</Slip>
      </div>
    </div>
  );
}
