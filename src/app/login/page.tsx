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
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const envReady = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const supabase = createSupabaseBrowserClient();
      const result =
        mode === "login"
          ? await supabase.auth.signInWithPassword({ email, password })
          : await supabase.auth.signUp({ email, password });
      if (result.error) throw result.error;
      const {
        data: { session }
      } = await supabase.auth.getSession();
      if (!session) throw new Error("Authentication did not create a browser session. Check browser cookie/storage settings.");
      router.replace(searchParams.get("next") ?? "/dashboard");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Authentication failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-surface px-4 py-8">
      <section className="w-full max-w-sm rounded border border-line bg-white p-5 shadow-soft">
        <div className="mb-6 flex items-center gap-3">
          <span className="grid h-12 w-12 place-items-center rounded bg-brand text-white">
            <PackageCheck size={26} />
          </span>
          <div>
            <h1 className="text-2xl font-bold">Tracking Scanner</h1>
            <p className="text-sm text-zinc-600">Package receiving reconciliation</p>
          </div>
        </div>
        {!envReady ? <SetupNotice /> : null}
        <form onSubmit={submit} className="mt-5 space-y-4">
          <label className="block text-sm font-semibold">
            Email
            <input
              className="mt-1 h-12 w-full rounded border border-line px-3"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <label className="block text-sm font-semibold">
            Password
            <input
              className="mt-1 h-12 w-full rounded border border-line px-3"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </label>
          {error ? <p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-danger">{error}</p> : null}
          <button className="touch-target w-full rounded bg-brand px-4 font-bold text-white" disabled={loading || !envReady}>
            {loading ? "Working..." : mode === "login" ? "Log In" : "Create Account"}
          </button>
        </form>
        <button
          type="button"
          className="mt-4 w-full text-center text-sm font-semibold text-brand"
          onClick={() => setMode(mode === "login" ? "signup" : "login")}
        >
          {mode === "login" ? "Create an account" : "Use existing account"}
        </button>
      </section>
    </main>
  );
}
