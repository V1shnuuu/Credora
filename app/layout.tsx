import { Hanken_Grotesk } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const type = Hanken_Grotesk({ subsets: ["latin", "latin-ext"], fallback: ["Helvetica Neue", "Arial", "sans-serif"] });

export const metadata = { title: "Credora", description: "Don't trust the reply. Prove it." };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={type.className}>
      <body>{children}</body>
    </html>
  );
}
