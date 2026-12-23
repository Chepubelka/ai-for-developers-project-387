import { ArrowUpRight, CalendarDays, Check, Clock3, Sparkles } from "lucide-react";

import { buttonVariants } from "../components/ui/button";
import SiteFrame from "../components/SiteFrame";

const weekdays = ["ПН", "ВТ", "СР", "ЧТ", "ПТ"];

export default function HomePage() {
  return (
    <SiteFrame>
      <section className="grid flex-1 items-center gap-14 py-16 lg:grid-cols-[1.05fr_0.95fr] lg:gap-20">
        <div className="max-w-2xl">
          <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-sm text-muted-foreground shadow-sm">
            <Sparkles aria-hidden="true" className="text-primary" size={15} />
            Просто договориться о встрече
          </div>

          <h1 className="text-balance text-5xl font-semibold leading-[1.08] tracking-[-0.045em] sm:text-6xl">
            Хороший разговор начинается с <span className="text-primary">удобного времени.</span>
          </h1>

          <p className="mt-6 max-w-xl text-lg leading-8 text-muted-foreground">
            Сервис бронирования звонков поможет выбрать тип встречи и подходящее время — без долгой
            переписки.
          </p>

          <div className="mt-9 flex flex-wrap items-center gap-3">
            <a className={buttonVariants()} href="/booking">
              Выбрать тип встречи
              <ArrowUpRight aria-hidden="true" size={16} />
            </a>
            <p
              className="inline-flex items-center gap-2 text-sm text-muted-foreground"
              role="status"
              aria-live="polite"
            >
              <Clock3 aria-hidden="true" size={16} />
              Бронирование доступно в демо-режиме
            </p>
          </div>

          <div className="mt-12 flex flex-wrap gap-x-7 gap-y-3 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-2">
              <Check aria-hidden="true" className="text-primary" size={16} />
              Без долгой переписки
            </span>
            <span className="inline-flex items-center gap-2">
              <Check aria-hidden="true" className="text-primary" size={16} />
              Часовой пояс Москвы
            </span>
            <span className="inline-flex items-center gap-2">
              <Check aria-hidden="true" className="text-primary" size={16} />
              Только свободное время
            </span>
          </div>
        </div>

        <SchedulePreview />
      </section>
    </SiteFrame>
  );
}

function SchedulePreview() {
  return (
    <section
      aria-labelledby="schedule-preview-title"
      className="mx-auto w-full max-w-md rounded-3xl border border-border bg-card p-5 shadow-[0_24px_80px_-36px_hsl(var(--foreground)/0.28)] sm:p-7"
    >
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm font-medium text-muted-foreground">Календарь звонков</p>
          <h2 id="schedule-preview-title" className="mt-1 text-2xl font-semibold tracking-tight">
            Пример расписания
          </h2>
        </div>
        <span className="flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <CalendarDays aria-hidden="true" size={21} />
        </span>
      </div>

      <div className="mt-7 rounded-2xl bg-muted/60 p-4">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">Будни</span>
          <span className="text-xs text-muted-foreground">Europe/Moscow</span>
        </div>
        <div aria-label="Дни недели" className="mt-4 grid grid-cols-5 gap-2">
          {weekdays.map((day) => (
            <div className="rounded-xl bg-card px-1 py-3 text-center" key={day}>
              <p className="text-[10px] font-medium text-muted-foreground">{day}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-5 space-y-3">
        <div className="flex items-center gap-3 rounded-2xl border border-border p-4">
          <span className="flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <Clock3 aria-hidden="true" size={18} />
          </span>
          <div>
            <p className="text-sm font-medium">Удобный график</p>
            <p className="mt-0.5 text-xs text-muted-foreground">Пн–Пт · 09:00–17:00</p>
          </div>
        </div>
        <p className="rounded-2xl border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">
          Иллюстрация: реальные свободные слоты пока не отображаются.
        </p>
      </div>
    </section>
  );
}
