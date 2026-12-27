import { Schibsted_Grotesk } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const type = Schibsted_Grotesk({ subsets: ["latin", "latin-ext"] });

export const metadata = { title: "Credora", description: "Don't trust the reply. Prove it." };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={type.className}>
      <body>{children}</body>
    </html>
  );
}
