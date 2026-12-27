import { ViewTransition, type ReactNode } from "react";

const DIRECTIONS = { ahead: "ahead", back: "back", default: "none" };

/** Slides a page's content the way the menu moved. */
export function Slide({ children }: { children: ReactNode }) {
  return <ViewTransition enter={DIRECTIONS} exit={DIRECTIONS} default="none">{children}</ViewTransition>;
}
