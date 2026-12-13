import type { Metadata } from "next";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { Providers } from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "PolicyDiff — Personal Policy Intelligence",
  description:
    "Private policy workspace for PDF storage, deterministic extraction, and source-verified inspection.",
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
              <ShieldCheck aria-hidden="true" className="h-5 w-5" />
              PolicyDiff<span>2.0</span>
            </Link>
            <nav className="flex items-center gap-4 text-sm font-medium text-slate-600">
              <Link className="hover:text-slate-950" href="/vault">
                Vault
              </Link>
              <Link
                className="rounded-lg bg-blue-700 px-3.5 py-1.5 text-white hover:bg-blue-800 transition-colors"
                href="/dashboard"
              >
                Workspace
              </Link>
            </nav>
          </header>
          {children}
          <footer>
            PolicyDiff 2.0 · Personal policy intelligence · Private workspace
          </footer>
        </Providers>
      </body>
    </html>
  );
}
