"use client";
import { GoogleLogin } from "@react-oauth/google";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { UserProfile } from "@policydiff/contracts";
import { api } from "@/lib/api";
import { useAuth } from "./store";
export function Login() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function exchange(credential?: string) {
    if (!credential) {
      setError("Google did not return a sign-in credential.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api<{ user: UserProfile }>("/auth/google", {
        method: "POST",
        body: JSON.stringify({ credential }),
      });
      useAuth.getState().setUser(result.user);
      router.replace("/dashboard");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {busy ? (
        <p role="status">Signing you in…</p>
      ) : process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ? (
        <GoogleLogin
          onSuccess={(r) => void exchange(r.credential)}
          onError={() => setError("Google sign-in failed. Please try again.")}
        />
      ) : (
        <p role="status">
          Google sign-in is not configured yet. Set the public Google client ID
          to enable it.
        </p>
      )}
    </>
  );
}
