"use client";

import { FormEvent, Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PackageCheck } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { SetupNotice } from "@/components/SetupNotice";

export default function LoginPage() {
  return (
    <Suspense fallback={<main className="grid min-h-screen place-items-center bg-surface p-4 font-semibold">Loading...</main>}>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"login" | "signup" | "recovery">("login");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const envReady = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const supabase = createSupabaseBrowserClient();
      if (mode === "recovery") {
        const { error: recoveryError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/auth/recovery`
        });
        if (recoveryError) throw recoveryError;
        setNotice("If recovery is available for this email, check your inbox and spam folder. Open the link in this same browser.");
        return;
      }
      const result =
        mode === "login"
          ? await supabase.auth.signInWithPassword({ email, password })
          : await supabase.auth.signUp({ email, password });
      if (result.error) throw result.error;
      const {
        data: { session }
      } = await supabase.auth.getSession();
      if (!session) throw new Error("Authentication did not create a browser session. Check browser cookie/storage settings.");
      const next = searchParams.get("next");
      router.replace(next && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/dashboard");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Authentication failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-surface px-4 py-8">
      <section className="w-full max-w-md rounded-2xl border border-line bg-white p-6 shadow-soft sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-brand text-white">
            <PackageCheck size={26} />
          </span>
          <div>
            <h1 className="text-xl font-extrabold sm:text-2xl">CPSI Package Manager</h1>
            <p className="text-sm text-zinc-600">Receiving and PMB inventory</p>
          </div>
        </div>
        {!envReady ? <SetupNotice /> : null}
        <form onSubmit={submit} className="mt-5 space-y-4">
          <label className="block text-sm font-semibold">
            Email
            <input
              className="mt-1 h-12 w-full rounded-lg border border-line px-3"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          {mode !== "recovery" && <label className="block text-sm font-semibold">
            Password
            <input
              className="mt-1 h-12 w-full rounded-lg border border-line px-3"
              type="password"
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </label>}
          {notice ? <p role="status" className="rounded border border-green-200 bg-green-50 p-3 text-sm">{notice}</p> : null}
          {error ? <p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-danger">{error}</p> : null}
          <button className="touch-target w-full rounded-lg bg-brand px-4 font-bold text-white" disabled={loading || !envReady}>
            {loading ? "Working..." : mode === "login" ? "Log In" : mode === "recovery" ? "Send recovery email" : "Create Account"}
          </button>
        </form>
        {mode === "login" && <button type="button" className="mt-4 w-full text-center text-sm font-semibold text-brand" onClick={() => { setMode("recovery"); setNotice(""); setError(""); }}>Forgot password?</button>}
        <button
          type="button"
          className="mt-4 w-full text-center text-sm font-semibold text-brand"
          onClick={() => { setMode(mode === "login" ? "signup" : "login"); setNotice(""); setError(""); }}
        >
          {mode === "login" ? "Create an account" : "Use existing account"}
        </button>
      </section>
    </main>
  );
}
