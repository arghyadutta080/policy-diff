import type { Metadata } from "next";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { Providers } from "./providers";
import "./globals.css";
export const metadata: Metadata = {
  title: "PolicyDiff — Your policies, understood",
  description:
    "A private home for your personal policies. Policy intelligence is coming in future milestones.",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <a href="#main" className="skip">
            Skip to content
          </a>
          <header className="site-header">
            <Link className="brand" href="/">
              <ShieldCheck aria-hidden="true" />
              PolicyDiff<span>2.0</span>
            </Link>
            <Link href="/dashboard">My workspace</Link>
          </header>
          {children}
          <footer>
            PolicyDiff · Personal policy intelligence · Foundation preview
          </footer>
        </Providers>
      </body>
    </html>
  );
}
