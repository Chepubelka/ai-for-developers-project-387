import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowUpRight } from "lucide-react";

import { FieldError } from "../components/Field";
import { buttonVariants } from "../components/ui/button";
import SiteFrame from "../components/SiteFrame";
import { getAvailability } from "../availability-api";
import { createBooking } from "../bookings-api";
import { listMeetingTypes } from "../meeting-types-api";
import type {
  AvailabilityResponse,
  AvailabilitySlot,
  BookingErrorResponse,
  BookingResponse,
  MeetingTypeResponse,
} from "../client";
import { formatAvailabilityDate, formatSlotTime } from "../lib/date-time";

function formatConfirmationTime(confirmation: BookingResponse) {
  const date = formatAvailabilityDate(confirmation.startsAt.slice(0, 10));
  const start = formatSlotTime(confirmation.startsAt);
  const end = formatSlotTime(confirmation.endsAt);
  return `${date}, ${start} — ${end} · Europe/Moscow`;
}

export default function BookingPage() {
  const [meetingTypes, setMeetingTypes] = useState<MeetingTypeResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [availability, setAvailability] = useState<AvailabilityResponse | null>(null);
  const [isAvailabilityLoading, setIsAvailabilityLoading] = useState(false);
  const [availabilityError, setAvailabilityError] = useState("");
  const [hideEmptyDates, setHideEmptyDates] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<AvailabilitySlot | null>(null);
  const [isBookingFormVisible, setIsBookingFormVisible] = useState(false);
  const [guestName, setGuestName] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [isBooking, setIsBooking] = useState(false);
  const [bookingError, setBookingError] = useState("");
  const [bookingFieldErrors, setBookingFieldErrors] = useState<BookingErrorResponse["fields"]>({});
  const [confirmation, setConfirmation] = useState<BookingResponse | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<"" | "success" | "manual">("");

  useEffect(() => {
    let active = true;
    listMeetingTypes()
      .then((items) => {
        if (active) {
          setMeetingTypes(items);
        }
      })
      .catch(() => {
        if (active) {
          setLoadError("Не удалось загрузить каталог типов встреч. Попробуйте обновить страницу.");
        }
      })
      .finally(() => {
        if (active) {
          setIsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const selectedMeetingTypeId = new URLSearchParams(window.location.search).get("meetingTypeId");
  const selectedMeetingType = meetingTypes.find(
    (meetingType) => meetingType.id === selectedMeetingTypeId,
  );
  const confirmationTimeText = confirmation ? formatConfirmationTime(confirmation) : "";

  useEffect(() => {
    if (!selectedMeetingType) {
      return;
    }

    let active = true;
    setAvailability(null);
    setAvailabilityError("");
    setHideEmptyDates(false);
    setSelectedSlot(null);
    setIsBookingFormVisible(false);
    setConfirmation(null);
    setCopyFeedback("");
    setIsAvailabilityLoading(true);
    getAvailability(selectedMeetingType.id)
      .then((result) => {
        if (active) {
          setAvailability(result);
        }
      })
      .catch(() => {
        if (active) {
          setAvailabilityError(
            "Не удалось загрузить свободные слоты. Попробуйте обновить страницу.",
          );
        }
      })
      .finally(() => {
        if (active) {
          setIsAvailabilityLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [selectedMeetingType]);

  async function handleBookingSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedMeetingType || !selectedSlot) {
      return;
    }

    setIsBooking(true);
    setBookingError("");
    setBookingFieldErrors({});
    try {
      const result = await createBooking({
        meetingTypeId: selectedMeetingType.id,
        startsAt: selectedSlot.startsAt,
        name: guestName.trim(),
        email: guestEmail.trim(),
      });
      setConfirmation(result);
      setCopyFeedback("");
      setSelectedSlot(null);
      setIsBookingFormVisible(false);
    } catch (error) {
      const apiError = error as BookingErrorResponse;
      setBookingError(
        apiError.message ||
          "Не удалось создать бронирование. Проверьте данные и попробуйте ещё раз.",
      );
      setBookingFieldErrors(apiError.fields ?? {});
      if (apiError.code === "slot_unavailable") {
        setSelectedSlot(null);
        setIsAvailabilityLoading(true);
        setAvailabilityError("");
        try {
          setAvailability(await getAvailability(selectedMeetingType.id));
        } catch {
          setAvailabilityError("Не удалось обновить слоты. Попробуйте обновить страницу.");
        } finally {
          setIsAvailabilityLoading(false);
        }
      }
    } finally {
      setIsBooking(false);
    }
  }

  async function handleCopyTime() {
    if (!confirmation) {
      return;
    }

    if (typeof navigator.clipboard?.writeText !== "function") {
      setCopyFeedback("manual");
      return;
    }

    try {
      await navigator.clipboard.writeText(confirmationTimeText);
      setCopyFeedback("success");
    } catch {
      setCopyFeedback("manual");
    }
  }

  const datesWithSlots = availability?.dates.filter((date) => date.slots.length > 0) ?? [];
  const hasEmptyDates = availability !== null && datesWithSlots.length < availability.dates.length;

  return (
    <SiteFrame>
      <section className="flex-1 py-12 sm:py-16">
        <div className="mx-auto w-full max-w-4xl">
          <p className="mb-3 text-sm font-medium text-primary">Для гостя</p>
          <h1 className="text-balance text-4xl font-semibold leading-tight tracking-[-0.04em] sm:text-5xl">
            Выберите тип встречи
          </h1>
          <p className="mt-4 max-w-2xl text-lg leading-8 text-muted-foreground">
            Выберите подходящий формат звонка. В карточке указаны описание и длительность встречи.
          </p>
          <p className="mt-4 rounded-xl border border-border bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
            Демо-режим: бронирования хранятся в памяти процесса и будут потеряны после его
            перезапуска.
          </p>
          {selectedMeetingType ? (
            <p
              className="mt-6 rounded-2xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm font-medium"
              role="status"
              aria-live="polite"
            >
              Тип встречи «{selectedMeetingType.name}» выбран.
            </p>
          ) : null}

          <section aria-labelledby="guest-meeting-types-heading" className="mt-10">
            <h2 className="mb-4 text-xl font-semibold" id="guest-meeting-types-heading">
              Доступные типы встреч
            </h2>
            {isLoading ? (
              <p
                className="rounded-2xl border border-border p-5 text-sm text-muted-foreground"
                role="status"
              >
                Загружаем типы встреч…
              </p>
            ) : loadError ? (
              <p
                className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5 text-sm text-destructive"
                role="alert"
              >
                {loadError}
              </p>
            ) : meetingTypes.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground">
                Пока нет доступных типов встреч. Загляните позже.
              </p>
            ) : (
              <ul className="grid gap-4 sm:grid-cols-2">
                {meetingTypes.map((meetingType) => (
                  <li
                    className="flex flex-col rounded-2xl border border-border bg-card p-5 shadow-sm"
                    key={meetingType.id}
                  >
                    <div className="flex items-start justify-between gap-4">
                      <h3 className="font-semibold">{meetingType.name}</h3>
                      <span className="shrink-0 rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
                        {meetingType.durationMinutes} мин
                      </span>
                    </div>
                    <p className="mt-3 flex-1 text-sm leading-6 text-muted-foreground">
                      {meetingType.description || "Дополнительное описание не указано."}
                    </p>
                    <a
                      className={`${buttonVariants({ variant: "outline" })} mt-5 w-full sm:w-auto`}
                      href={`/booking?meetingTypeId=${encodeURIComponent(meetingType.id)}`}
                    >
                      Выбрать {meetingType.name}
                      <ArrowUpRight aria-hidden="true" size={16} />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {selectedMeetingType ? (
            <section aria-labelledby="availability-heading" className="mt-10">
              <div className="mb-5">
                <h2 className="text-xl font-semibold" id="availability-heading">
                  Доступные слоты
                </h2>
                <p className="mt-2 text-sm text-muted-foreground">
                  {selectedMeetingType.durationMinutes} минут · Пн–Пт, 09:00–17:00 ·{" "}
                  {availability?.timeZone ?? "Europe/Moscow"}
                </p>
              </div>
              {isAvailabilityLoading ? (
                <p
                  className="rounded-2xl border border-border p-5 text-sm text-muted-foreground"
                  role="status"
                >
                  Загружаем свободные слоты…
                </p>
              ) : availabilityError ? (
                <p
                  className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5 text-sm text-destructive"
                  role="alert"
                >
                  {availabilityError}
                </p>
              ) : availability ? (
                datesWithSlots.length > 0 ? (
                  <>
                    {hasEmptyDates ? (
                      <label className="mb-4 flex w-fit cursor-pointer items-center gap-2 text-sm font-medium">
                        <input
                          checked={hideEmptyDates}
                          className="size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                          onChange={(event) => setHideEmptyDates(event.target.checked)}
                          type="checkbox"
                        />
                        Скрывать дни без свободных слотов
                      </label>
                    ) : null}
                    <ul className="space-y-3">
                      {(hideEmptyDates ? datesWithSlots : availability.dates).map((date) => (
                        <li
                          className="rounded-2xl border border-border bg-card p-5"
                          key={date.date}
                        >
                          <h3 className="mb-3 font-medium capitalize">
                            {formatAvailabilityDate(date.date)}
                          </h3>
                          {date.slots.length > 0 ? (
                            <ul className="flex flex-wrap gap-2">
                              {date.slots.map((slot) => (
                                <li className="rounded-xl" key={slot.startsAt}>
                                  <button
                                    aria-pressed={selectedSlot?.startsAt === slot.startsAt}
                                    className={`rounded-xl px-3 py-2 text-sm font-medium transition ${
                                      selectedSlot?.startsAt === slot.startsAt
                                        ? "bg-primary text-primary-foreground"
                                        : "bg-primary/10 text-primary hover:bg-primary/20"
                                    }`}
                                    onClick={() => {
                                      setSelectedSlot(slot);
                                      setIsBookingFormVisible(true);
                                      setBookingError("");
                                      setBookingFieldErrors({});
                                    }}
                                    type="button"
                                  >
                                    {formatSlotTime(slot.startsAt)} — {formatSlotTime(slot.endsAt)}
                                  </button>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-sm text-muted-foreground">
                              Нет свободных слотов в этот день.
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground">
                    На ближайшие 14 дней свободных слотов нет.
                  </p>
                )
              ) : null}
            </section>
          ) : null}

          {isBookingFormVisible && !confirmation ? (
            <form
              className="mt-8 space-y-5 rounded-3xl border border-border bg-card p-6 shadow-sm sm:p-8"
              onSubmit={handleBookingSubmit}
            >
              <div>
                <h2 className="text-xl font-semibold">Данные для бронирования</h2>
                {selectedSlot ? (
                  <p className="mt-2 text-sm text-muted-foreground">
                    {formatAvailabilityDate(selectedSlot.startsAt.slice(0, 10))},{" "}
                    {formatSlotTime(selectedSlot.startsAt)} — {formatSlotTime(selectedSlot.endsAt)}{" "}
                    · Europe/Moscow
                  </p>
                ) : (
                  <p className="mt-2 text-sm text-muted-foreground">
                    Выберите время из обновлённого списка слотов.
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <label className="block text-sm font-medium" htmlFor="guest-name">
                  Имя
                </label>
                <input
                  aria-describedby={bookingFieldErrors?.name ? "guest-name-error" : undefined}
                  aria-invalid={Boolean(bookingFieldErrors?.name)}
                  autoComplete="name"
                  className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm font-normal outline-none transition focus-visible:ring-2 focus-visible:ring-ring"
                  id="guest-name"
                  name="name"
                  onChange={(event) => {
                    setGuestName(event.target.value);
                    setBookingFieldErrors((current) => ({ ...current, name: undefined }));
                    setBookingError("");
                  }}
                  required
                  type="text"
                  value={guestName}
                />
                <FieldError error={bookingFieldErrors?.name} id="guest-name-error" />
              </div>
              <div className="space-y-2">
                <label className="block text-sm font-medium" htmlFor="guest-email">
                  Email
                </label>
                <input
                  aria-describedby={bookingFieldErrors?.email ? "guest-email-error" : undefined}
                  aria-invalid={Boolean(bookingFieldErrors?.email)}
                  autoComplete="email"
                  className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm font-normal outline-none transition focus-visible:ring-2 focus-visible:ring-ring"
                  id="guest-email"
                  maxLength={50}
                  name="email"
                  onChange={(event) => {
                    setGuestEmail(event.target.value);
                    setBookingFieldErrors((current) => ({ ...current, email: undefined }));
                    setBookingError("");
                  }}
                  required
                  type="email"
                  value={guestEmail}
                />
                <FieldError error={bookingFieldErrors?.email} id="guest-email-error" />
              </div>
              {bookingError ? (
                <p
                  className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
                  role="alert"
                >
                  {bookingError}
                </p>
              ) : null}
              <button
                className={`${buttonVariants()} w-full`}
                disabled={isBooking || !selectedSlot}
                type="submit"
              >
                {isBooking ? "Бронируем…" : "Подтвердить запись"}
              </button>
            </form>
          ) : null}

          {confirmation ? (
            <section
              aria-labelledby="booking-confirmation-heading"
              className="mt-8 rounded-3xl border border-primary/20 bg-primary/5 p-6 sm:p-8"
              role="status"
            >
              <h2 className="text-xl font-semibold" id="booking-confirmation-heading">
                Запись подтверждена
              </h2>
              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground">Тип встречи</dt>
                  <dd className="mt-1 font-medium">{confirmation.meetingTypeName}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Время</dt>
                  <dd className="mt-1 font-medium">{confirmationTimeText}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Гость</dt>
                  <dd className="mt-1 font-medium">{confirmation.name}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Email</dt>
                  <dd className="mt-1 font-medium">{confirmation.email}</dd>
                </div>
              </dl>
              <button
                className={`${buttonVariants({ variant: "outline", size: "sm" })} mt-4`}
                onClick={handleCopyTime}
                type="button"
              >
                Скопировать время
              </button>
              {copyFeedback === "success" ? (
                <p className="mt-3 text-sm font-medium text-primary">Время скопировано.</p>
              ) : copyFeedback === "manual" ? (
                <p className="mt-3 text-sm text-muted-foreground">
                  Не удалось скопировать время автоматически. Выделите время и скопируйте его
                  вручную.
                </p>
              ) : null}
            </section>
          ) : null}

          <div className="mt-8">
            <a className={`${buttonVariants({ variant: "outline" })}`} href="/">
              <ArrowLeft aria-hidden="true" size={16} />
              На главную
            </a>
          </div>
        </div>
      </section>
    </SiteFrame>
  );
}
