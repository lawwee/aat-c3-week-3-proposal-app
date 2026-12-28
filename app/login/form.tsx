"use client";

import { useActionState } from "react";
import { login } from "./actions";

export function LoginForm() {
  const [state, action, pending] = useActionState(login, null);

  return (
    <form action={action} style={{ display: "grid", gap: "1rem", maxWidth: "20rem" }}>
      <label>
        Role{" "}
        {/* The key keeps the chosen role when React resets the form. */}
        <select key={state?.id} name="role" defaultValue={state?.role} required>
          <option value="salesperson">Salesperson</option>
          <option value="approver">Approver</option>
        </select>
      </label>
      <label>
        Password <input name="password" type="password" autoComplete="current-password" required />
      </label>
      <button type="submit" disabled={pending}>{pending ? "Signing in..." : "Sign in"}</button>
      <style>{`@keyframes shake { 25% { transform: translateX(-6px) } 75% { transform: translateX(6px) } }`}</style>
      <div role="alert" style={{ minHeight: "1.5rem", color: "#c00" }}>
        {/* Hidden while checking, then shown again with a shake on every failure. */}
        {state && !pending && (
          <div key={state.id} style={{ animation: "shake 0.15s 2" }}>{state.error}</div>
        )}
      </div>
    </form>
  );
}
