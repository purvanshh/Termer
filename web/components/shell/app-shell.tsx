"use client";
import { Activity, Briefcase, Gauge, Inbox, LayoutDashboard, Settings, ShieldAlert, Users } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { useSessions, useInjections } from "@/lib/api/queries";
import { usingMocks } from "@/lib/api/client";
import { isAdmin, useUser } from "@/lib/user";
import { cn } from "@/lib/utils";

type Item = { href: string; label: string; icon: typeof Gauge; count?: number; exact?: boolean };

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "";
  const user = useUser();
  const sessions = useSessions();
  const injections = useInjections();
  const queue = sessions.data?.filter((s) => s.humanReview.required).length;
  const openInjections = injections.data?.filter((i) => !i.reviewed).length;

  const main: Item[] = [
    { href: "/app/", label: "Dashboard", icon: LayoutDashboard, exact: true },
    { href: "/app/roles/", label: "Roles", icon: Briefcase },
    { href: "/app/candidates/", label: "Candidates", icon: Users },
    { href: "/app/calibration/", label: "Calibration", icon: Activity },
    { href: "/app/settings/", label: "Settings", icon: Settings },
  ];
  const admin: Item[] = [
    { href: "/admin/queue/", label: "Review queue", icon: Inbox, count: queue },
    { href: "/admin/injections/", label: "Injections", icon: ShieldAlert, count: openInjections },
  ];
  const active = (i: Item) => (i.exact ? pathname === i.href || pathname === i.href.slice(0, -1) : pathname.startsWith(i.href.slice(0, -1)));

  const link = (i: Item) => (
    <Link
      key={i.href}
      href={i.href}
      aria-current={active(i) ? "page" : undefined}
      className={cn(
        "flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:bg-subtle hover:text-foreground",
        active(i) && "bg-subtle font-medium text-foreground",
      )}
    >
      <i.icon className="size-4 shrink-0" aria-hidden />
      <span className="flex-1">{i.label}</span>
      {i.count ? <span className="rounded-sm bg-hint-soft px-1.5 font-mono text-[12px] text-hint">{i.count}</span> : null}
    </Link>
  );

  return (
    <div className="flex min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2">Skip to content</a>
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r bg-card/40 lg:flex">
        <div className="flex h-14 items-center gap-2 border-b px-4">
          <a href="/" className="font-mono text-[15px] font-medium tracking-tight">termer<span className="text-primary">_</span></a>
          <span className="text-[13px] text-muted-foreground">recruiter</span>
        </div>
        <nav aria-label="App" className="flex flex-1 flex-col gap-0.5 p-3">
          {main.map(link)}
          {isAdmin(user) ? (
            <>
              <p className="mt-5 mb-1 px-2.5 text-[13px] text-muted-foreground">Admin</p>
              {admin.map(link)}
            </>
          ) : null}
        </nav>
        <div className="border-t p-3 text-[13px] text-muted-foreground">
          {usingMocks ? <p className="mb-2 rounded-sm bg-subtle px-2 py-1 font-mono text-[12px]">Mock data · set NEXT_PUBLIC_API_BASE</p> : null}
          <div className="flex items-center justify-between">
            <div className="min-w-0">
              <p className="truncate text-foreground">{user.name}</p>
              <p className="truncate">{user.role === "admin" ? "Admin" : "Recruiter"}</p>
            </div>
            <ThemeToggle />
          </div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b px-4 lg:hidden">
          <a href="/" className="font-mono text-[15px] font-medium">termer<span className="text-primary">_</span></a>
          <nav aria-label="App" className="flex gap-1 overflow-x-auto">
            {[...main, ...(isAdmin(user) ? admin : [])].map((i) => (
              <Link key={i.href} href={i.href} aria-label={i.label} aria-current={active(i) ? "page" : undefined}
                className={cn("inline-flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-subtle", active(i) && "bg-subtle text-foreground")}>
                <i.icon className="size-4" aria-hidden />
              </Link>
            ))}
            <ThemeToggle />
          </nav>
        </header>
        <main id="main" className="mx-auto w-full max-w-[1400px] flex-1 px-5 py-6 lg:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}
