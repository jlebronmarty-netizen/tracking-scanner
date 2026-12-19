"use client";

import { FormEvent, Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export default function ResetPassword() {
  return <Suspense fallback={<main className="grid min-h-screen place-items-center">Loading...</main>}><ResetForm /></Suspense>;
}

function ResetForm() {
  const search = useSearchParams();
  const router = useRouter();
  const [state, setState] = useState<"loading" | "ready" | "invalid">("loading");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (search.has("invalid")) { setState("invalid"); return; }
    async function check() {
      const { data, error } = await createSupabaseBrowserClient().auth.getUser();
      setState(!error && data.user ? "ready" : "invalid");
    }
    void check().catch(() => setState("invalid"));
  }, [search]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state !== "ready" || busy) return;
    if (password.length < 8) { setError("Use at least 8 characters."); return; }
    if (password !== confirmation) { setError("Passwords do not match."); return; }
    setBusy(true);
    setError("");
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
      if (signOutError) {
        setError("Your password was updated. Please sign out and sign in again.");
        return;
      }
      router.replace("/login");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Password could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="grid min-h-screen place-items-center bg-surface px-4 py-8">
    <section className="w-full max-w-md rounded-2xl border border-line bg-white p-6 shadow-soft sm:p-8">
      <h1 className="text-2xl font-bold">Reset your password</h1>
      {state === "loading" && <p className="mt-3">Checking recovery session...</p>}
      {state === "invalid" && <p role="alert" className="mt-3">Recovery link expired or opened in another browser. Return to login and request a new link.</p>}
      {state === "ready" && <form onSubmit={submit} className="mt-5 space-y-4">
        <label className="block text-sm font-semibold">New password
          <input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={event=>setPassword(event.target.value)} className="mt-1 h-12 w-full rounded-lg border border-line px-3"/>
        </label>
        <label className="block text-sm font-semibold">Confirm password
          <input type="password" autoComplete="new-password" minLength={8} required value={confirmation} onChange={event=>setConfirmation(event.target.value)} className="mt-1 h-12 w-full rounded-lg border border-line px-3"/>
        </label>
        {error && <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-danger">{error}</p>}
        <button disabled={busy} className="touch-target w-full rounded-lg bg-brand px-4 font-bold text-white">{busy ? "Updating..." : "Update password"}</button>
      </form>}
      <Link href="/login" className="mt-4 block text-center text-sm font-semibold text-brand">Return to login</Link>
    </section>
  </main>;
}
