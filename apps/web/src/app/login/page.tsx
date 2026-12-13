import { Login } from "@/features/auth/login";
export default function LoginPage() {
  return (
    <main id="main" className="narrow">
      <span className="eyebrow">Welcome to PolicyDiff</span>
      <h1>Your private workspace starts here.</h1>
      <div className="card">
        <h2>Sign in with Google</h2>
        <p>
          We use your Google profile to create your account and private policy
          workspace.
        </p>
        <Login />
      </div>
      <p className="mt-6 text-sm">
        This foundation preview supports private PDF storage in your vault; AI
        policy analysis is coming in future milestones.
      </p>
    </main>
  );
}
