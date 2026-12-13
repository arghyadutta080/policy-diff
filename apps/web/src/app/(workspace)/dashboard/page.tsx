"use client";
import Link from "next/link";
import { useAuth } from "@/features/auth/store";
import { Button } from "@/components/ui/button";
export default function Dashboard() {
  const user = useAuth((s) => s.user);
  return (
    <>
      <span className="eyebrow">Your workspace</span>
      <h1>Welcome{user ? `, ${user.name}` : ""}.</h1>
      <p>
        A place to bring your personal policies together, one step at a time.
      </p>
      <section className="card">
        <h2>Your policy vault is ready</h2>
        <p>
          Your workspace is private and linked to your account. You can store
          policy PDFs in your vault; automated extraction and comparison arrive
          in future milestones.
        </p>
        <Button asChild className="mt-6">
          <Link href="/vault">Open policy vault</Link>
        </Button>
      </section>
    </>
  );
}
