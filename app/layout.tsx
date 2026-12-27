import { Anek_Latin } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const type = Anek_Latin({ subsets: ["latin", "latin-ext"], axes: ["wdth"], fallback: ["Trebuchet MS", "sans-serif"] });

export const metadata = { title: "Credora", description: "Don't trust the reply. Prove it." };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={type.className}>
      <body>{children}</body>
    </html>
  );
}
