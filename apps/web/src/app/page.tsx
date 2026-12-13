import Link from "next/link";
import { ArrowRight } from "lucide-react";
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
        <span className="eyebrow">Your policies. Your perspective.</span>
        <h1>
          Make sense of the
          <br />
          fine print.
        </h1>
        <p>
          A private home for the policies that shape your everyday life. We’re
          building a clearer way to understand what changes—and what it means
          for you.
        </p>
        <Button asChild>
          <Link href="/login">
            Create your private workspace <ArrowRight size={18} />
          </Link>
        </Button>
        <div className="notice">
          Available now: Google sign-in, your private workspace, and private PDF
          storage in the vault. Automated extraction and policy intelligence are
          coming in future milestones.
        </div>
      </section>
      <section aria-labelledby="questions">
        <span className="eyebrow">Where we’re headed</span>
        <h2 id="questions">Five questions. A clearer picture.</h2>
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
