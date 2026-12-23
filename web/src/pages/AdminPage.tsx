import { useEffect, useState, type FormEvent } from "react";

import Field, { FieldError } from "../components/Field";
import { buttonVariants } from "../components/ui/button";
import SiteFrame from "../components/SiteFrame";
import { createMeetingType, listMeetingTypes } from "../meeting-types-api";
import { listUpcomingBookings } from "../bookings-api";
import type {
  BookingResponse,
  CreateMeetingTypeRequest,
  ErrorResponse,
  MeetingTypeResponse,
} from "../client";
import { formatMoscowDateTime } from "../lib/date-time";

export default function AdminPage() {
  const [meetingTypes, setMeetingTypes] = useState<MeetingTypeResponse[]>([]);
  const [upcomingBookings, setUpcomingBookings] = useState<BookingResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [areBookingsLoading, setAreBookingsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [bookingsLoadError, setBookingsLoadError] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [fieldErrors, setFieldErrors] = useState<ErrorResponse["fields"]>({});
  const [successMessage, setSuccessMessage] = useState("");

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
          setLoadError("Не удалось загрузить типы встреч. Попробуйте обновить страницу.");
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

  useEffect(() => {
    let active = true;
    listUpcomingBookings()
      .then((items) => {
        if (active) {
          setUpcomingBookings(items);
        }
      })
      .catch(() => {
        if (active) {
          setBookingsLoadError(
            "Не удалось загрузить предстоящие записи. Попробуйте обновить страницу.",
          );
        }
      })
      .finally(() => {
        if (active) {
          setAreBookingsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const request: CreateMeetingTypeRequest = {
      id: String(formData.get("id")),
      name: String(formData.get("name")).trim(),
      description: String(formData.get("description")),
      durationMinutes: Number(formData.get("durationMinutes")),
    };

    setIsSaving(true);
    setErrorMessage("");
    setFieldErrors({});
    setSuccessMessage("");
    try {
      const createdMeetingType = await createMeetingType(request);
      setMeetingTypes((existing) => [createdMeetingType, ...existing]);
      setSuccessMessage("Тип встречи создан.");
      form.reset();
    } catch (error) {
      const apiError = error as ErrorResponse;
      setErrorMessage(apiError.message || "Не удалось создать тип встречи. Попробуйте ещё раз.");
      setFieldErrors(apiError.fields ?? {});
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <SiteFrame>
      <section className="flex-1 py-12 sm:py-16">
        <div className="mx-auto max-w-4xl">
          <p className="mb-3 text-sm font-medium text-primary">Административная часть</p>
          <h1 className="text-balance text-4xl font-semibold leading-tight tracking-[-0.04em] sm:text-5xl">
            Управление типами встреч
          </h1>
          <p className="mt-4 max-w-2xl text-lg leading-8 text-muted-foreground">
            Создайте формат звонка — он сохранится в памяти процесса и будет доступен для
            дальнейшего использования.
          </p>
          <p className="mt-4 rounded-xl border border-border bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
            Демо-режим: административная часть не защищена входом и подходит только для доверенной
            среды.
          </p>

          <section aria-labelledby="upcoming-bookings-heading" className="mt-10">
            <div className="mb-4 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-semibold" id="upcoming-bookings-heading">
                  Предстоящие записи
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Время указано для Europe/Moscow
                </p>
              </div>
              <span className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">
                {upcomingBookings.length}
              </span>
            </div>
            {areBookingsLoading ? (
              <p
                className="rounded-2xl border border-border p-5 text-sm text-muted-foreground"
                role="status"
              >
                Загружаем предстоящие записи…
              </p>
            ) : bookingsLoadError ? (
              <p
                className="rounded-2xl border border-destructive/30 p-5 text-sm text-destructive"
                role="alert"
              >
                {bookingsLoadError}
              </p>
            ) : upcomingBookings.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground">
                Пока нет предстоящих записей.
              </p>
            ) : (
              <ul className="grid gap-3 md:grid-cols-2">
                {upcomingBookings.map((booking) => (
                  <li
                    className="rounded-2xl border border-border bg-card p-5 shadow-sm"
                    key={`${booking.meetingTypeId}-${booking.startsAt}-${booking.email}`}
                  >
                    <h3 className="font-semibold">{booking.meetingTypeName}</h3>
                    <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                      <div>
                        <dt className="text-muted-foreground">Гость</dt>
                        <dd className="mt-1 font-medium">{booking.name}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Email</dt>
                        <dd className="mt-1 font-medium">{booking.email}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Начало</dt>
                        <dd className="mt-1 font-medium">
                          {formatMoscowDateTime(booking.startsAt)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Окончание</dt>
                        <dd className="mt-1 font-medium">{formatMoscowDateTime(booking.endsAt)}</dd>
                      </div>
                    </dl>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="mt-10 grid gap-8 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
            <form
              className="h-fit space-y-5 rounded-3xl border border-border bg-card p-6 shadow-sm sm:p-8"
              onSubmit={handleSubmit}
            >
              <h2 className="text-xl font-semibold">Новый тип встречи</h2>
              <Field
                error={fieldErrors?.id}
                id="meeting-type-id"
                label="Идентификатор"
                maxLength={64}
                name="id"
                pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                placeholder="intro-call"
                required
              />
              <Field
                error={fieldErrors?.name}
                id="meeting-type-name"
                label="Название"
                name="name"
                placeholder="Знакомство"
                required
              />
              <label
                className="block space-y-2 text-sm font-medium"
                htmlFor="meeting-type-description"
              >
                Описание
                <textarea
                  aria-describedby={
                    fieldErrors?.description ? "meeting-type-description-error" : undefined
                  }
                  aria-invalid={Boolean(fieldErrors?.description)}
                  className="min-h-28 w-full resize-y rounded-xl border border-input bg-background px-3 py-2.5 text-sm font-normal outline-none transition focus-visible:ring-2 focus-visible:ring-ring"
                  id="meeting-type-description"
                  maxLength={500}
                  name="description"
                  placeholder="Кратко опишите формат встречи"
                />
                <FieldError error={fieldErrors?.description} id="meeting-type-description-error" />
              </label>
              <Field
                error={fieldErrors?.durationMinutes}
                id="meeting-type-duration"
                label="Длительность, минут"
                max={480}
                min={15}
                name="durationMinutes"
                required
                step={1}
                type="number"
              />

              {errorMessage ? (
                <p
                  className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
                  role="alert"
                >
                  {errorMessage}
                </p>
              ) : null}
              {successMessage ? (
                <p className="text-sm font-medium text-primary" role="status">
                  {successMessage}
                </p>
              ) : null}
              <button className={`${buttonVariants()} w-full`} disabled={isSaving} type="submit">
                {isSaving ? "Сохраняем…" : "Создать тип встречи"}
              </button>
            </form>

            <section aria-labelledby="meeting-types-heading">
              <div className="mb-4 flex items-center justify-between gap-4">
                <h2 className="text-xl font-semibold" id="meeting-types-heading">
                  Созданные типы встреч
                </h2>
                <span className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">
                  {meetingTypes.length}
                </span>
              </div>
              {isLoading ? (
                <p
                  className="rounded-2xl border border-border p-5 text-sm text-muted-foreground"
                  role="status"
                >
                  Загружаем типы встреч…
                </p>
              ) : loadError ? (
                <p
                  className="rounded-2xl border border-destructive/30 p-5 text-sm text-destructive"
                  role="alert"
                >
                  {loadError}
                </p>
              ) : meetingTypes.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground">
                  Пока нет созданных типов встреч.
                </p>
              ) : (
                <ul className="space-y-3">
                  {meetingTypes.map((meetingType) => (
                    <li
                      className="rounded-2xl border border-border bg-card p-5 shadow-sm"
                      key={meetingType.id}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <h3 className="font-semibold">{meetingType.name}</h3>
                          <code className="mt-1 block text-xs text-muted-foreground">
                            {meetingType.id}
                          </code>
                        </div>
                        <span className="shrink-0 rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
                          {meetingType.durationMinutes} мин
                        </span>
                      </div>
                      {meetingType.description ? (
                        <p className="mt-3 text-sm leading-6 text-muted-foreground">
                          {meetingType.description}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      </section>
    </SiteFrame>
  );
}
