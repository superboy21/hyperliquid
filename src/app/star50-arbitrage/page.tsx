import Link from "next/link";
import type { Metadata } from "next";
import Dashboard from "./star50-dashboard";

export const metadata: Metadata = {
  title: "科创50套利观察",
};

export default function Star50ArbitragePage() {
  return (
    <main className="min-h-[100dvh] bg-[#080e1b] text-slate-100">
      <header className="border-b border-white/[0.07] bg-[#0b1425]/80">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-4 sm:px-6 lg:px-8">
          <Link href="/" className="flex items-center gap-2.5 rounded-md text-sm font-bold tracking-wide text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-violet-600 text-lg">ϟ</span>
            HyperTools
          </Link>
          <Link href="/" className="rounded-md text-sm text-slate-400 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400">← 返回工具首页</Link>
        </div>
      </header>
      <Dashboard />
    </main>
  );
}
