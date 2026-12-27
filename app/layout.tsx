import { Bricolage_Grotesque, Hanken_Grotesk, JetBrains_Mono } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const text = Hanken_Grotesk({ subsets: ["latin", "latin-ext"], variable: "--text", fallback: ["Helvetica Neue", "Arial", "sans-serif"] });
const display = Bricolage_Grotesque({ subsets: ["latin", "latin-ext"], variable: "--display", fallback: ["Trebuchet MS", "sans-serif"] });
const printer = JetBrains_Mono({ subsets: ["latin", "latin-ext"], variable: "--printer", fallback: ["Consolas", "monospace"] });

export const metadata = { title: "Credora", description: "Don't trust the reply. Prove it." };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${text.variable} ${display.variable} ${printer.variable}`}>
      <body>{children}</body>
    </html>
  );
}
