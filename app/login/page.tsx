import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { LoginForm } from "./form";

export default async function LoginPage() {
  if (await getSession()) redirect("/");

  return (
    <main className="login">
      <div className="login-card">
        <div className="login-brand">Koya Talent</div>
        <h1>Sign in</h1>
        <p>Create, approve and send client proposals.</p>
        <LoginForm />
      </div>
    </main>
  );
}
