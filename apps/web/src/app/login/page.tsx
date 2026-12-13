import { ShieldCheck } from "lucide-react";
import { Login } from "@/features/auth/login";

export default function LoginPage() {
  return (
    <main id="main" className="narrow">
      <span className="eyebrow">Welcome to PolicyDiff</span>
      <h1>Your private workspace starts here.</h1>
      <div className="card">
        <div className="flex items-center gap-2 mb-2">
          <ShieldCheck className="h-5 w-5 text-blue-700" aria-hidden="true" />
          <h2 className="mb-0">Sign in with Google</h2>
        </div>
        <p>
          We verify your Google identity to open your private policy vault and
          keep your uploaded documents and processing history isolated to your
          account.
        </p>
        <Login />
      </div>
      <p className="mt-5 text-xs text-slate-500">
        Sessions use HttpOnly same-origin cookies. Available now: private PDF
        upload, background text extraction, and original PDF source preview. AI
        policy comparison comes in future milestones.
      </p>
    </main>
  );
}
