"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { History, Home, LogOut, Package, Search, Settings } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

const destinations = [
  { href: "/dashboard", label: "Home", desktop: "Home", Icon: Home },
  { href: "/inventory", label: "Inventory", desktop: "PMB Inventory", Icon: Package },
  { href: "/history", label: "History", desktop: "Receiving History", Icon: History },
  { href: "/tracking-search", label: "Search", desktop: "Tracking Search", Icon: Search },
  { href: "/settings", label: "Settings", desktop: "Settings", Icon: Settings },
];

export function AppShell({ title, children }: { title: string; children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();

  async function logout() {
    const supabase = createSupabaseBrowserClient();
    await supabase.auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="min-h-screen min-w-0 bg-surface pb-24 md:pb-8">
      <header className="sticky top-0 z-20 shadow-sm">
        <div className="bg-brand text-white">
          <div className="mx-auto flex max-w-7xl min-w-0 items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <Link href="/dashboard" className="flex min-w-0 items-center gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/15 text-xs font-extrabold tracking-wide">PMB</span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-bold sm:text-base">CPSI Package Manager</span>
                <span className="block truncate text-xs text-white/85">{title}</span>
              </span>
            </Link>
            <button type="button" onClick={logout} className="flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg border border-white/35 px-3 hover:bg-white/10" aria-label="Log out">
              <LogOut size={19} /><span className="hidden text-sm font-semibold sm:inline">Log out</span>
            </button>
          </div>
        </div>
        <nav aria-label="Main navigation" className="hidden border-b border-line bg-white md:block">
          <div className="mx-auto flex max-w-7xl items-stretch gap-1 px-6">
            {destinations.map(({ href, desktop, Icon }) => {
              const current = pathname === href || pathname.startsWith(href + "/") || (href === "/dashboard" && pathname.startsWith("/receiving/"));
              return <Link key={href} href={href} aria-current={current ? "page" : undefined} className={`flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold ${current ? "border-brand bg-brand/5 text-brand" : "border-transparent text-ink hover:bg-surface"}`}><Icon size={17}/>{desktop}</Link>;
            })}
          </div>
        </nav>
      </header>
      <main className="mx-auto w-full min-w-0 max-w-7xl px-4 py-5 sm:px-6 md:py-7">{children}</main>
      <nav aria-label="Mobile navigation" className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white px-2 pt-1 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:hidden">
        <div className="mx-auto grid max-w-lg grid-cols-5 gap-1">
          {destinations.map(({ href, label, Icon }) => {
            const current = pathname === href || pathname.startsWith(href + "/") || (href === "/dashboard" && pathname.startsWith("/receiving/"));
            return <Link key={href} href={href} aria-current={current ? "page" : undefined} className={`flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-lg text-[11px] font-semibold ${current ? "bg-brand/10 text-brand" : "text-ink"}`}><Icon size={20}/><span>{label}</span></Link>;
          })}
        </div>
      </nav>
    </div>
  );
}
