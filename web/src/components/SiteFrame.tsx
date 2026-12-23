import { CalendarDays } from "lucide-react";
import type { PropsWithChildren } from "react";

export default function SiteFrame({ children }: PropsWithChildren) {
  return (
    <main className="min-h-screen overflow-hidden bg-background text-foreground">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-32 -top-40 size-[30rem] rounded-full bg-primary/5 blur-3xl"
      />

      <div className="relative mx-auto flex min-h-screen max-w-6xl flex-col px-6 py-6 sm:px-10">
        <header className="flex items-center justify-between">
          <a
            className="inline-flex items-center gap-3 font-semibold tracking-tight"
            href="/"
            aria-label="Календарь звонков — главная"
          >
            <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
              <CalendarDays aria-hidden="true" size={20} />
            </span>
            <span className="text-base">Календарь звонков</span>
          </a>
          <a
            className="text-sm font-medium text-muted-foreground hover:text-foreground"
            href="/admin"
          >
            Для владельца
          </a>
        </header>

        {children}

        <footer className="flex flex-col gap-2 border-t border-border py-5 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span>Бронирование звонка — без лишних шагов.</span>
          <span>Демо-режим · данные исчезнут после перезапуска процесса</span>
        </footer>
      </div>
    </main>
  );
}
