import Link from "next/link";
import { today } from "../lib/dates.ts";
import { buyers, type Db } from "../lib/db.ts";
import { Panel, ReplyForm, StatementForm } from "./forms.tsx";

const PAGES = [
  { href: "/", name: "Desk" },
  { href: "/invoices", name: "Invoices" },
  { href: "/fool", name: "Try to fool it" },
];

export function Header({ store, here }: { store: Db; here: string }) {
  return (
    <header className="top">
      <strong className="brand">Credora</strong>
      <nav aria-label="Main">
        {PAGES.map(({ href, name }) => <Link key={href} href={href} aria-current={href === here ? "page" : undefined}>{name}</Link>)}
      </nav>
      <div className="tools">
        <Panel label="Upload statement" title="Upload a bank statement" look="glass"><StatementForm /></Panel>
        <Panel label="Check a reply" title="Check a reply" look="glass"><ReplyForm buyers={buyers(store)} today={today()} /></Panel>
      </div>
    </header>
  );
}
