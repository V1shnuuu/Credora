import type { ReactNode } from "react";
import "./globals.css";

export const metadata = { title: "Credora", description: "Don't trust the reply. Prove it." };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
