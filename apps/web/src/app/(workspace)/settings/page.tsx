"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { UserProfile, Workspace } from "@policydiff/contracts";
import { useAuth } from "@/features/auth/store";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";

export default function Settings() {
  const user = useAuth((s) => s.user);
  const [name, setName] = useState(user?.name ?? "");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const query = useQueryClient();

  useEffect(() => {
    if (user?.name !== undefined) {
      setName(user.name);
    }
  }, [user?.name]);

  const workspace = useQuery({
    queryKey: ["workspace"],
    queryFn: () => api<{ workspace: Workspace }>("/workspaces/me"),
  });

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api<{ user: UserProfile }>("/auth/me", {
        method: "PATCH",
        body: JSON.stringify({ name }),
      });
      useAuth.getState().setUser(result.user);
      query.setQueryData(["session"], result);
      setName(result.user.name);
      setNotice("Profile saved.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    setBusy(true);
    setError("");
    try {
      await api("/auth/logout", { method: "POST", body: "{}" });
      useAuth.getState().setUser(null);
      query.clear();
      router.replace("/login");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Logout failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="narrow">
      <span className="eyebrow">Account</span>
      <h1>Settings</h1>
      {error && <p role="alert">{error}</p>}
      {notice && (
        <p role="status" className="text-blue-800 font-medium">
          {notice}
        </p>
      )}
      <form onSubmit={(e) => void save(e)} className="card">
        <label htmlFor="name">Display name</label>
        <input
          id="name"
          name="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          maxLength={100}
        />
        <label>Email</label>
        <p className="mb-4 text-slate-800">{user?.email}</p>
        <label>Private workspace</label>
        <p className="mb-5 text-slate-800">
          {workspace.isPending
            ? "Loading workspace…"
            : workspace.error
              ? "Unavailable"
              : workspace.data.workspace.name}
        </p>
        <Button disabled={busy} type="submit">
          {busy ? "Please wait…" : "Save profile"}
        </Button>
      </form>
      <Button
        disabled={busy}
        variant="outline"
        className="mt-6"
        onClick={() => void logout()}
      >
        Sign out
      </Button>
    </div>
  );
}
