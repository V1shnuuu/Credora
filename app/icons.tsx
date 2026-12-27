import type { ReactNode } from "react";
import type { Verdict } from "../lib/db.ts";

const PICTURES = {
  desk: <><path d="M4 5h16v11H9l-5 4z" /><path d="M8 9h8M8 12h5" /></>,
  invoices: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></>,
  mask: <><path d="M3 6c6 2 12 2 18 0 0 8-3 13-9 13S3 14 3 6z" /><path d="M7 11q2-1.6 3.6 0M13.4 11q1.6-1.6 3.6 0M9 15q3 2 6 0" /></>,
  upload: <path d="M12 15V4M8 8l4-4 4 4M4 15v5h16v-5" />,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5 21 21M8 10.6l1.8 1.8L13.2 9" /></>,
  add: <path d="M12 5v14M5 12h14" />,
  edit: <path d="M4 20l1-5L16 4l4 4L9 19zM13.5 6.5l4 4" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  send: <path d="M4 12 20 4l-5 16-4-7zM11 13l9-9" />,
  undo: <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />,
  bank: <path d="M3 9.5 12 4l9 5.5zM5 10v7M10 10v7M14 10v7M19 10v7M3 20h18" />,
  person: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1-5 4-7 8-7s7 2 8 7" /></>,
  order: <path d="M4 10v4h4l8 5V5L8 10zM19.5 9.5q1.5 2.5 0 5" />,
  system: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 10l3 2.5L7 15M13 15h4" /></>,
  invent: <path d="M9 4 7 20M17 4l-2 16M4 9h17M3 15h17" />,
  swap: <path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4" />,
  coin: <><ellipse cx="12" cy="7" rx="7" ry="3" /><path d="M5 7v5c0 1.7 3 3 7 3s7-1.3 7-3V7M5 12v5c0 1.7 3 3 7 3s7-1.3 7-3v-5" /></>,
  discount: <><path d="M4 4h8l8 8-8 8-8-8z" /><circle cx="8.5" cy="8.5" r="1.2" /></>,
  proven: <path d="M5 12.5 10 17.5 19.5 7" />,
  open: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.5 2" /></>,
  contradicted: <path d="M6 6l12 12M18 6 6 18" />,
  escalated: <path d="M8 9a4 4 0 1 1 5.6 3.6c-1.1.5-1.6 1.2-1.6 2.4M12 19v.2" />,
} satisfies Record<string, ReactNode>;

export type Picture = keyof typeof PICTURES;

export function Icon({ name }: { name: Picture }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">{PICTURES[name]}</svg>;
}

/** A coin held inside an open shackle: the money, and whether it is really there. */
export function Mark() {
  return (
    <svg className="logo" viewBox="0 0 40 40" aria-hidden="true">
      <path d="M32 12.5A14 14 0 1 0 32 27.5" />
      <path d="M14.5 20.5 19 25 30 14.5" />
    </svg>
  );
}

/** A buyer's initials on a colour that is always the same for that buyer. */
export function Avatar({ name }: { name: string }) {
  const shade = [...name].reduce((sum, letter, at) => sum + letter.charCodeAt(0) * (at + 1), 0) % 5;
  const initials = name.split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
  return <span className={`avatar shade-${shade}`} aria-hidden="true">{initials}</span>;
}

const CENTRE: Record<Exclude<Verdict, "contradicted">, ReactNode> = {
  proven: <path className="sign" d="M22 49 29.5 56 43 42" />,
  open: <path className="sign" d="M32 45v8" />,
  escalated: <path className="sign" d="M26 44a6 6 0 1 1 8.6 5.4c-1.8.9-2.6 1.8-2.6 3.6M32 59v.2" />,
};

/** The lock between what was said and what the bank shows. It closes only on proof, and snaps on a false claim. */
export function Lock({ verdict }: { verdict: Verdict }) {
  return (
    <svg className="lock" viewBox="-12 -8 88 88" aria-hidden="true">
      <circle className="ring" cx="32" cy="42" r="34" />
      <path className="shackle" d="M18 34V20a14 14 0 0 1 28 0v14" />
      {verdict === "contradicted" ? (
        <>
          <path className="body half-left" d="M18 30h13l-5 13 8 7-5 18H18A10 10 0 0 1 8 58V40a10 10 0 0 1 10-10z" />
          <path className="body half-right" d="M31 30h15a10 10 0 0 1 10 10v18a10 10 0 0 1-10 10H29l5-18-8-7z" />
        </>
      ) : (
        <><rect className="body" x="8" y="30" width="48" height="38" rx="10" />{CENTRE[verdict]}</>
      )}
    </svg>
  );
}
