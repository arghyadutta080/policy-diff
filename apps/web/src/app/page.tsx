import Link from "next/link";
import { ArrowRight, CheckCircle2, FileSearch, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";

const questions = [
  ["What changed?", "Find meaningful differences between policy versions."],
  [
    "Why does it matter?",
    "Understand the practical implications in plain language.",
  ],
  [
    "Who is affected?",
    "Identify which people and situations a change applies to.",
  ],
  ["How much?", "Calculate consequences when the policy supports it."],
  [
    "What happens next?",
    "Find actions, deadlines and questions that need an answer.",
  ],
];

export default function Landing() {
  return (
    <main id="main">
      <section className="hero">
        <span className="eyebrow">Personal Policy Intelligence</span>
        <h1>
          Make sense of the
          <br />
          fine print.
        </h1>
        <p>
          A private workspace for the policies, handbooks, and agreements that
          shape your everyday life—built to preserve original evidence and
          explain what changes mean for you.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button asChild>
            <Link href="/login">
              Open your private workspace <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/vault">Go to policy vault</Link>
          </Button>
        </div>
        <div className="notice">
          <strong>Available now:</strong> Google sign-in, private PDF storage up
          to 25 MiB, deterministic background PDF extraction, private original
          preview, and source-coordinate highlighting. AI policy segmentation
          and comparison arrive in upcoming milestones.
        </div>
      </section>

      <section className="mb-12 grid gap-4 md:grid-cols-3">
        <article className="card">
          <Lock className="mb-3 h-5 w-5 text-blue-700" aria-hidden="true" />
          <h2>Private by workspace</h2>
          <p>
            Every account receives an isolated policy vault with signed uploads
            and short-lived private PDF previews.
          </p>
        </article>
        <article className="card">
          <FileSearch className="mb-3 h-5 w-5 text-blue-700" aria-hidden="true" />
          <h2>Deterministic extraction</h2>
          <p>
            Background workers extract pages, text geometry, and structural
            candidates without altering your original PDF.
          </p>
        </article>
        <article className="card">
          <CheckCircle2 className="mb-3 h-5 w-5 text-blue-700" aria-hidden="true" />
          <h2>Verifiable source links</h2>
          <p>
            Click extracted headings or blocks to jump to the exact PDF page
            and inspect highlighted source text runs.
          </p>
        </article>
      </section>

      <section aria-labelledby="questions">
        <span className="eyebrow">Product roadmap</span>
        <h2 id="questions" className="text-2xl font-bold mb-4">
          Five questions PolicyDiff is built to answer
        </h2>
        <div className="grid-cards">
          {questions.map(([title, copy], i) => (
            <article className="card" key={title}>
              <span className="number">0{i + 1} / Planned</span>
              <h2>{title}</h2>
              <p>{copy}</p>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
