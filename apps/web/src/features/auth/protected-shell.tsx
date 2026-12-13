"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import type { UserProfile } from "@policydiff/contracts";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "./store";
import { Button } from "@/components/ui/button";

export function ProtectedShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();

  const query = useQuery({
    queryKey: ["session"],
    queryFn: () => api<{ user: UserProfile }>("/auth/me"),
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
  });

  const isUnauthorized =
    query.error instanceof ApiError && query.error.status === 401;

  useEffect(() => {
    if (query.data) {
      useAuth.getState().setUser(query.data.user);
    }
    if (isUnauthorized) {
      useAuth.getState().setUser(null);
      router.replace("/login");
    }
  }, [query.data, isUnauthorized, router]);

  if (query.isPending) {
    return (
      <main id="main">
        <p role="status">Checking your session…</p>
      </main>
    );
  }

  if (isUnauthorized) {
    return (
      <main id="main">
        <p role="status">Redirecting to sign in…</p>
      </main>
    );
  }

  if (query.error) {
    return (
      <main id="main">
        <p role="alert">{query.error.message}</p>
        <Button onClick={() => void query.refetch()}>Try again</Button>
      </main>
    );
  }

  return (
    <main id="main">
      <nav className="shell-nav" aria-label="Workspace">
        {[
          ["/dashboard", "Overview"],
          ["/vault", "Policy vault"],
          ["/settings", "Settings"],
        ].map(([href, label]) => (
          <Link
            key={href}
            href={href}
            aria-current={path === href ? "page" : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>
      {children}
    </main>
  );
}
