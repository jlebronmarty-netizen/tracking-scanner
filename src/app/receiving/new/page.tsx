"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { createReceivingSession } from "@/lib/supabase/data";

export default function NewReceivingPage() {
  const router = useRouter();

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    createReceivingSession(supabase, "PRODUCTION")
      .then((session) => router.replace(`/receiving/${session.id}/import`))
      .catch(() => router.replace("/dashboard"));
  }, [router]);

  return <main className="grid min-h-screen place-items-center bg-surface p-4 font-semibold">Creating receiving session...</main>;
}
