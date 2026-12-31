"use client";

import { useActionState } from "react";
import { NAME_MAX } from "@/lib/limits";
import { login } from "./actions";

export function LoginForm() {
  const [state, action, pending] = useActionState(login, null);

  return (
    <form action={action}>
      {/* The keys keep the name and role when React resets the form. */}
      <label>
        Name
        <input key={state?.id} name="name" defaultValue={state?.name} maxLength={NAME_MAX} autoComplete="username" required />
      </label>
      <label>
        Role
        <select key={state?.id} name="role" defaultValue={state?.role} required>
          <option value="salesperson">Salesperson</option>
          <option value="approver">Approver</option>
        </select>
      </label>
      <label>
        Password
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      <button type="submit" disabled={pending}>{pending ? "Signing in..." : "Sign in"}</button>
      <div role="alert" className="error">
        {/* Hidden while checking, then shown again with a shake on every failure. */}
        {state && !pending && (
          <div key={state.id} className="shake">{state.error}</div>
        )}
      </div>
    </form>
  );
}
