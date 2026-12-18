"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { History, Home, LogOut, Package, Search, Settings } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function AppShell({ title, children }: { title: string; children: React.ReactNode }) {
  const router = useRouter();

  async function logout() {
    const supabase = createSupabaseBrowserClient();
    await supabase.auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="min-h-screen bg-surface pb-24">
      <header className="sticky top-0 z-20 border-b border-line bg-white/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between">
          <Link href="/dashboard" className="flex items-center gap-2 font-semibold text-ink">
            <span className="grid h-9 w-9 place-items-center rounded bg-brand text-white">PMB</span>
            <span>{title}</span>
          </Link>
          <button
            type="button"
            onClick={logout}
            className="grid h-11 w-11 place-items-center rounded border border-line bg-white"
            aria-label="Log out"
          >
            <LogOut size={20} />
          </button>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl px-4 py-5">{children}</main>
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white px-2 py-2">
        <div className="mx-auto grid max-w-md grid-cols-5 gap-1">
          <NavItem href="/dashboard" label="Home" icon={<Home size={20} />} />
          <NavItem href="/inventory" label="Inventory" icon={<Package size={20} />} />
          <NavItem href="/history" label="History" icon={<History size={20} />} />
          <NavItem href="/tracking-search" label="Search" icon={<Search size={20} />} />
          <NavItem href="/settings" label="Settings" icon={<Settings size={20} />} />
        </div>
      </nav>
    </div>
  );
}

function NavItem({ href, label, icon }: { href: string; label: string; icon: React.ReactNode }) {
  return (
    <Link href={href} className="flex min-h-14 flex-col items-center justify-center gap-1 rounded text-xs font-medium text-ink">
      {icon}
      <span>{label}</span>
    </Link>
  );
}
