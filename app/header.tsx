import Link from "next/link";
import { today } from "../lib/dates.ts";
import { buyers, type Db } from "../lib/db.ts";
import { Panel, ReplyForm, StatementForm } from "./forms.tsx";
import { Icon, Mark } from "./icons.tsx";

const PAGES = [
  { href: "/", name: "Desk", icon: "desk" },
  { href: "/invoices", name: "Invoices", icon: "invoices" },
  { href: "/fool", name: "Try to fool it", icon: "mask" },
] as const;

export function Header({ store, here }: { store: Db; here: (typeof PAGES)[number]["href"] }) {
  const at = PAGES.findIndex(({ href }) => href === here);
  return (
    <header className="top">
      <strong className="brand"><Mark />Credora</strong>
      <nav aria-label="Main">
        {PAGES.map(({ href, name, icon }, index) => (
          <Link key={href} href={href} transitionTypes={[index > at ? "ahead" : "back"]} aria-current={href === here ? "page" : undefined}>
            <Icon name={icon} />{name}
          </Link>
        ))}
      </nav>
      <div className="tools">
        <Panel label="Upload statement" title="Upload a bank statement" look="glass" icon="upload"><StatementForm /></Panel>
        <Panel label="Check a reply" title="Check a reply" look="glass" icon="search"><ReplyForm buyers={buyers(store)} today={today()} /></Panel>
      </div>
    </header>
  );
}
