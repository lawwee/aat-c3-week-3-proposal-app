import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { LoginForm } from "./form";

export default async function LoginPage() {
  if (await getSession()) redirect("/");

  return (
    <main>
      <h1>Sign in</h1>
      <LoginForm />
    </main>
  );
}
