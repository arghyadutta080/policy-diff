"use client";

import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { Activity, FolderLock, LayoutDashboard, Settings } from "lucide-react";
import type { UserProfile } from "@policydiff/contracts";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "./store";
import { Button } from "@/components/ui/button";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/vault", label: "Policy vault", icon: FolderLock },
  { href: "/activity", label: "Activity", icon: Activity },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

function PrivateWorkspace({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  useEffect(() => () => client.clear(), [client]);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

export function ProtectedShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const user = useAuth((s) => s.user);
  const epoch = useAuth(s => s.epoch);

  const query = useQuery({
    queryKey: ["session", epoch],
    queryFn: () => api<{ user: UserProfile }>("/auth/me"),
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
    gcTime: 0,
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
        <div className="card narrow">
          <p role="status" className="mb-0">
            Checking your session…
          </p>
        </div>
      </main>
    );
  }

  if (isUnauthorized) {
    return (
      <main id="main">
        <div className="card narrow">
          <p role="status" className="mb-0">
            Redirecting to sign in…
          </p>
        </div>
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
  if (!query.isFetchedAfterMount || !user || query.data?.user.id !== user.id) {
    return <main id="main"><p role="status">Checking your session…</p></main>;
  }

  return (
    <main id="main">
      <div className="shell-nav justify-between">
        <nav className="flex flex-wrap gap-1.5" aria-label="Workspace">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active =
              path === href || (href === "/vault" && path.startsWith("/documents/"));
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label}
              </Link>
            );
          })}
        </nav>
        {user && (
          <div className="text-xs text-slate-500">
            Signed in as <span className="font-semibold text-slate-700">{user.name}</span>
          </div>
        )}
      </div>
      <PrivateWorkspace key={epoch}>{children}</PrivateWorkspace>
    </main>
  );
}
