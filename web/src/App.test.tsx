import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "./App";
import { getAvailability } from "./availability-api";
import { createBooking, listUpcomingBookings } from "./bookings-api";
import type { AvailabilityResponse } from "./client";
import { createMeetingType, listMeetingTypes } from "./meeting-types-api";

vi.mock("./meeting-types-api", () => ({
  createMeetingType: vi.fn(),
  listMeetingTypes: vi.fn(),
}));

vi.mock("./availability-api", () => ({
  getAvailability: vi.fn(),
}));

vi.mock("./bookings-api", () => ({
  createBooking: vi.fn(),
  listUpcomingBookings: vi.fn(),
}));

const guestDetails = { name: "Елена", email: "elena@example.com" };

function enterGuestDetails() {
  fireEvent.change(screen.getByLabelText("Имя"), { target: { value: guestDetails.name } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: guestDetails.email } });
}

function expectGuestDetailsPreserved() {
  expect(screen.getByLabelText<HTMLInputElement>("Имя").value).toBe(guestDetails.name);
  expect(screen.getByLabelText<HTMLInputElement>("Email").value).toBe(guestDetails.email);
}

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getAvailability).mockResolvedValue({ timeZone: "Europe/Moscow", dates: [] });
  vi.mocked(listUpcomingBookings).mockResolvedValue([]);
});

describe("App", () => {
  it("explains the service and links to the booking page", () => {
    render(<App />);

    expect(
      screen.getByRole("heading", {
        name: /хороший разговор начинается с удобного времени/i,
      }),
    ).toBeTruthy();

    expect(screen.getByRole("link", { name: /Выбрать тип встречи/i }).getAttribute("href")).toBe(
      "/booking",
    );
    expect(
      screen.getByText(/Сервис бронирования звонков поможет выбрать тип встречи/i),
    ).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Бронирование доступно в демо-режиме");
    expect(screen.getByText("Бронирование звонка — без лишних шагов.")).toBeTruthy();
    expect(screen.getByText("Без долгой переписки")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Пример расписания" })).toBeTruthy();
    expect(screen.queryByText("Без аккаунта")).toBeNull();
    expect(screen.queryByText(/регистрац/i)).toBeNull();
    expect(screen.queryByText("API доступен")).toBeNull();
  });

  it("explains when the guest catalog is empty", async () => {
    vi.mocked(listMeetingTypes).mockResolvedValue([]);
    window.history.replaceState({}, "", "/booking");

    render(<App />);

    expect(await screen.findByText(/пока нет доступных типов встреч/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: /На главную/i }).getAttribute("href")).toBe("/");
    expect(screen.queryByRole("link", { name: /выбрать/i })).toBeNull();
  });

  it("announces while the guest catalog is loading", async () => {
    let resolveCatalog: (items: Awaited<ReturnType<typeof listMeetingTypes>>) => void = () => {};
    vi.mocked(listMeetingTypes).mockReturnValue(
      new Promise((resolve) => {
        resolveCatalog = resolve;
      }),
    );
    window.history.replaceState({}, "", "/booking");

    render(<App />);

    expect(screen.getByRole("status").textContent).toContain("Загружаем типы встреч");
    resolveCatalog([]);
    expect(await screen.findByText(/пока нет доступных типов встреч/i)).toBeTruthy();
  });

  it("shows a clear error when the guest catalog cannot be loaded", async () => {
    vi.mocked(listMeetingTypes).mockRejectedValue(new Error("network unavailable"));
    window.history.replaceState({}, "", "/booking");

    render(<App />);

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Не удалось загрузить каталог типов встреч. Попробуйте обновить страницу.",
    );
  });

  it("keeps the selected meeting type in the booking URL", async () => {
    vi.mocked(listMeetingTypes).mockResolvedValue([
      {
        id: "intro-call",
        name: "Знакомство",
        description: "Короткий вводный разговор",
        durationMinutes: 30,
      },
    ]);
    window.history.replaceState({}, "", "/booking?meetingTypeId=intro-call");

    render(<App />);

    expect(await screen.findByText(/тип встречи «знакомство» выбран/i)).toBeTruthy();
  });

  it("shows Moscow availability slots for the selected meeting type", async () => {
    vi.mocked(listMeetingTypes).mockResolvedValue([
      {
        id: "intro-call",
        name: "Знакомство",
        description: "Короткий вводный разговор",
        durationMinutes: 45,
      },
    ]);
    vi.mocked(getAvailability).mockResolvedValue({
      timeZone: "Europe/Moscow",
      dates: [
        {
          date: "2026-12-23",
          slots: [
            {
              startsAt: "2026-12-23T09:00:00+03:00",
              endsAt: "2026-12-23T09:45:00+03:00",
            },
          ],
        },
      ],
    });
    window.history.replaceState({}, "", "/booking?meetingTypeId=intro-call");

    render(<App />);

    expect(await screen.findByRole("heading", { name: /доступные слоты/i })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "09:00 — 09:45" })).toBeTruthy();
    expect(
      screen.queryByRole("checkbox", { name: "Скрывать дни без свободных слотов" }),
    ).toBeNull();
    expect(screen.getByText(/Europe\/Moscow/)).toBeTruthy();
    expect(getAvailability).toHaveBeenCalledWith("intro-call");
    expect(screen.queryByRole("button", { name: /подтвердить запись/i })).toBeNull();
  });

  it("lets a guest book a slot and shows confirmation", async () => {
    vi.mocked(listMeetingTypes).mockResolvedValue([
      {
        id: "intro-call",
        name: "Знакомство",
        description: "Короткий вводный разговор",
        durationMinutes: 30,
      },
    ]);
    vi.mocked(getAvailability).mockResolvedValue({
      timeZone: "Europe/Moscow",
      dates: [
        {
          date: "2026-12-23",
          slots: [{ startsAt: "2026-12-23T09:00:00+03:00", endsAt: "2026-12-23T09:30:00+03:00" }],
        },
      ],
    });
    vi.mocked(createBooking).mockResolvedValue({
      meetingTypeId: "intro-call",
      meetingTypeName: "Знакомство",
      startsAt: "2026-12-23T09:00:00+03:00",
      endsAt: "2026-12-23T09:30:00+03:00",
      name: "Иван Петров",
      email: "ivan@example.com",
    });
    window.history.replaceState({}, "", "/booking?meetingTypeId=intro-call");

    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "09:00 — 09:30" }));
    fireEvent.change(screen.getByLabelText("Имя"), { target: { value: "Иван Петров" } });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "  ivan@example.com  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Подтвердить запись" }));

    await waitFor(() => {
      expect(createBooking).toHaveBeenCalledWith({
        meetingTypeId: "intro-call",
        startsAt: "2026-12-23T09:00:00+03:00",
        name: "Иван Петров",
        email: "ivan@example.com",
      });
    });
    expect(await screen.findByRole("heading", { name: /запись подтверждена/i })).toBeTruthy();
    expect(screen.getAllByText("Знакомство").length).toBeGreaterThan(1);
    expect(screen.getByText("Иван Петров")).toBeTruthy();
    expect(screen.getByText("ivan@example.com")).toBeTruthy();
    expect(screen.getByText(/потеряны.*перезапуска/i)).toBeTruthy();
  });

  it("allows surrounding whitespace around a 30-character guest name", async () => {
    const guestName = `Ё${"я".repeat(29)}`;
    vi.mocked(listMeetingTypes).mockResolvedValue([
      {
        id: "intro-call",
        name: "Знакомство",
        description: "",
        durationMinutes: 30,
      },
    ]);
    vi.mocked(getAvailability).mockResolvedValue({
      timeZone: "Europe/Moscow",
      dates: [
        {
          date: "2026-12-23",
          slots: [{ startsAt: "2026-12-23T09:00:00+03:00", endsAt: "2026-12-23T09:30:00+03:00" }],
        },
      ],
    });
    vi.mocked(createBooking).mockResolvedValue({
      meetingTypeId: "intro-call",
      meetingTypeName: "Знакомство",
      startsAt: "2026-12-23T09:00:00+03:00",
      endsAt: "2026-12-23T09:30:00+03:00",
      name: guestName,
      email: "guest@example.com",
    });
    window.history.replaceState({}, "", "/booking?meetingTypeId=intro-call");

    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "09:00 — 09:30" }));
    const nameInput = screen.getByLabelText("Имя") as HTMLInputElement;
    expect(nameInput.maxLength).toBe(-1);
    fireEvent.change(nameInput, { target: { value: `  ${guestName}  ` } });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "guest@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Подтвердить запись" }));

    await waitFor(() => {
      expect(createBooking).toHaveBeenCalledWith({
        meetingTypeId: "intro-call",
        startsAt: "2026-12-23T09:00:00+03:00",
        name: guestName,
        email: "guest@example.com",
      });
    });
  });

  it("refreshes slots after a stale-slot conflict and preserves guest details", async () => {
    vi.mocked(listMeetingTypes).mockResolvedValue([
      {
        id: "intro-call",
        name: "Знакомство",
        description: "Короткий вводный разговор",
        durationMinutes: 30,
      },
    ]);
    vi.mocked(getAvailability)
      .mockResolvedValueOnce({
        timeZone: "Europe/Moscow",
        dates: [
          {
            date: "2026-12-23",
            slots: [{ startsAt: "2026-12-23T09:00:00+03:00", endsAt: "2026-12-23T09:30:00+03:00" }],
          },
        ],
      })
      .mockResolvedValueOnce({
        timeZone: "Europe/Moscow",
        dates: [
          {
            date: "2026-12-23",
            slots: [{ startsAt: "2026-12-23T09:30:00+03:00", endsAt: "2026-12-23T10:00:00+03:00" }],
          },
        ],
      });
    vi.mocked(createBooking).mockRejectedValue({
      code: "slot_unavailable",
      message: "Это время уже занято. Обновите список слотов и выберите другое время.",
    });
    window.history.replaceState({}, "", "/booking?meetingTypeId=intro-call");

    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "09:00 — 09:30" }));
    enterGuestDetails();
    fireEvent.click(screen.getByRole("button", { name: "Подтвердить запись" }));

    expect((await screen.findByRole("alert")).textContent).toMatch(/это время уже занято/i);
    await waitFor(() => expect(getAvailability).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: "09:30 — 10:00" })).toBeTruthy();
    expectGuestDetailsPreserved();
    expect(screen.getByText(/потеряны.*перезапуска/i)).toBeTruthy();
  });

  it("shows field validation errors returned by the booking API", async () => {
    vi.mocked(listMeetingTypes).mockResolvedValue([
      {
        id: "intro-call",
        name: "Знакомство",
        description: "",
        durationMinutes: 30,
      },
    ]);
    vi.mocked(getAvailability).mockResolvedValue({
      timeZone: "Europe/Moscow",
      dates: [
        {
          date: "2026-12-23",
          slots: [{ startsAt: "2026-12-23T09:00:00+03:00", endsAt: "2026-12-23T09:30:00+03:00" }],
        },
      ],
    });
    vi.mocked(createBooking).mockRejectedValue({
      message: "Проверьте данные гостя.",
      fields: { name: "Укажите имя буквами (до 30 символов)." },
    });
    window.history.replaceState({}, "", "/booking?meetingTypeId=intro-call");

    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "09:00 — 09:30" }));
    fireEvent.change(screen.getByLabelText("Имя"), { target: { value: "123" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "guest@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Подтвердить запись" }));

    expect(await screen.findByText(/укажите имя буквами/i)).toBeTruthy();
    expect(screen.getByLabelText("Имя").getAttribute("aria-invalid")).toBe("true");
  });

  it("shows the guest catalog and links each meeting type to its availability", async () => {
    vi.mocked(listMeetingTypes).mockResolvedValue([
      {
        id: "intro-call",
        name: "Знакомство",
        description: "Короткий вводный разговор",
        durationMinutes: 30,
      },
    ]);
    window.history.replaceState({}, "", "/booking");

    render(<App />);

    expect(await screen.findByRole("heading", { name: "Знакомство" })).toBeTruthy();
    expect(screen.getByText("Короткий вводный разговор")).toBeTruthy();
    expect(screen.getByText("30 мин")).toBeTruthy();
    expect(screen.getByRole("link", { name: /выбрать знакомство/i }).getAttribute("href")).toBe(
      "/booking?meetingTypeId=intro-call",
    );
    expect(listMeetingTypes).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: /выбрать время|подтвердить запись/i })).toBeNull();
  });

  it("lets the owner create and view a meeting type", async () => {
    vi.mocked(listMeetingTypes).mockResolvedValue([
      {
        id: "existing",
        name: "Existing type",
        description: "",
        durationMinutes: 45,
      },
    ]);
    vi.mocked(createMeetingType).mockResolvedValue({
      id: "intro-call",
      name: "Intro call",
      description: "A short introduction",
      durationMinutes: 30,
    });
    window.history.replaceState({}, "", "/admin");

    render(<App />);

    expect(await screen.findByRole("heading", { name: /управление типами встреч/i })).toBeTruthy();
    expect(await screen.findByText("Existing type")).toBeTruthy();
    expect(listMeetingTypes).toHaveBeenCalledOnce();
    fireEvent.change(screen.getByLabelText("Идентификатор"), { target: { value: "intro-call" } });
    fireEvent.change(screen.getByLabelText("Название"), {
      target: { value: "  Intro call  " },
    });
    fireEvent.change(screen.getByLabelText("Описание"), {
      target: { value: "A short introduction" },
    });
    fireEvent.change(screen.getByLabelText("Длительность, минут"), {
      target: { value: "30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Создать тип встречи" }));

    await waitFor(() => {
      expect(createMeetingType).toHaveBeenCalledWith({
        id: "intro-call",
        name: "Intro call",
        description: "A short introduction",
        durationMinutes: 30,
      });
    });
    expect(await screen.findByText("Intro call")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Тип встречи создан");
  });

  it("shows upcoming bookings with guest details and Moscow-localized times", async () => {
    vi.mocked(listMeetingTypes).mockResolvedValue([]);
    vi.mocked(listUpcomingBookings).mockResolvedValue([
      {
        meetingTypeId: "intro-call",
        meetingTypeName: "Знакомство",
        startsAt: "2026-12-24T06:00:00Z",
        endsAt: "2026-12-24T06:30:00Z",
        name: "Иван Петров",
        email: "ivan@example.com",
      },
    ]);
    window.history.replaceState({}, "", "/admin");

    render(<App />);

    expect(await screen.findByRole("heading", { name: /предстоящие записи/i })).toBeTruthy();
    expect(screen.getByText("Знакомство")).toBeTruthy();
    expect(screen.getByText("Иван Петров")).toBeTruthy();
    expect(screen.getByText("ivan@example.com")).toBeTruthy();
    expect(screen.getByText(/24 декабря 2026 г\. в 09:00/i)).toBeTruthy();
    expect(screen.getByText(/24 декабря 2026 г\. в 09:30/i)).toBeTruthy();
    expect(screen.getByText(/Europe\/Moscow/)).toBeTruthy();
    expect(listUpcomingBookings).toHaveBeenCalledOnce();
  });

  it("explains when there are no upcoming bookings", async () => {
    vi.mocked(listMeetingTypes).mockResolvedValue([]);
    vi.mocked(listUpcomingBookings).mockResolvedValue([]);
    window.history.replaceState({}, "", "/admin");

    render(<App />);

    expect(await screen.findByText(/пока нет предстоящих записей/i)).toBeTruthy();
  });

  it("shows field errors when the API rejects a duplicate identifier", async () => {
    vi.mocked(listMeetingTypes).mockResolvedValue([]);
    vi.mocked(createMeetingType).mockRejectedValue({
      message: "Тип встречи с таким идентификатором уже существует.",
      fields: { id: "Выберите уникальный идентификатор." },
    });
    window.history.replaceState({}, "", "/admin");

    render(<App />);

    await screen.findByText("Пока нет созданных типов встреч.");
    fireEvent.change(screen.getByLabelText("Идентификатор"), { target: { value: "intro-call" } });
    fireEvent.change(screen.getByLabelText("Название"), { target: { value: "Intro call" } });
    fireEvent.change(screen.getByLabelText("Длительность, минут"), {
      target: { value: "30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Создать тип встречи" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Тип встречи с таким идентификатором уже существует.",
    );
    expect(screen.getByText("Выберите уникальный идентификатор.")).toBeTruthy();
  });
});

describe("Booking availability filter", () => {
  const filterLabel = "Скрывать дни без свободных слотов";
  const emptyAvailabilityMessage = "На ближайшие 14 дней свободных слотов нет.";
  const datesWithoutSlots = [
    { date: "2026-12-23", slots: [] },
    { date: "2026-12-24", slots: [] },
  ];
  const mixedAvailability = {
    timeZone: "Europe/Moscow",
    dates: [
      {
        date: "2026-12-23",
        slots: [
          { startsAt: "2026-12-23T09:00:00+03:00", endsAt: "2026-12-23T09:30:00+03:00" },
          { startsAt: "2026-12-23T09:30:00+03:00", endsAt: "2026-12-23T10:00:00+03:00" },
        ],
      },
      { date: "2026-12-24", slots: [] },
      {
        date: "2026-12-25",
        slots: [{ startsAt: "2026-12-25T11:00:00+03:00", endsAt: "2026-12-25T11:30:00+03:00" }],
      },
      { date: "2026-12-26", slots: [] },
    ],
  };

  beforeEach(() => {
    vi.mocked(listMeetingTypes).mockResolvedValue([
      { id: "intro-call", name: "Знакомство", description: "", durationMinutes: 30 },
      { id: "follow-up", name: "Продолжение", description: "", durationMinutes: 30 },
    ]);
    vi.mocked(getAvailability).mockResolvedValue(mixedAvailability);
    window.history.replaceState({}, "", "/booking?meetingTypeId=intro-call");
  });

  it.each([
    { label: "there are no dates", dates: [] },
    { label: "every date has no slots", dates: datesWithoutSlots },
  ])("shows the same 14-day empty state when $label", async ({ dates }) => {
    vi.mocked(getAvailability).mockResolvedValue({ timeZone: "Europe/Moscow", dates });

    render(<App />);

    expect(await screen.findByText(emptyAvailabilityMessage)).toBeTruthy();
    const availability = within(screen.getByRole("region", { name: "Доступные слоты" }));
    expect(availability.queryByRole("heading", { level: 3 })).toBeNull();
    expect(availability.queryByRole("checkbox")).toBeNull();
  });

  it("shows an error when availability cannot be loaded", async () => {
    vi.mocked(getAvailability).mockRejectedValueOnce(new Error("network unavailable"));

    render(<App />);

    const availability = within(await screen.findByRole("region", { name: "Доступные слоты" }));
    expect((await availability.findByRole("alert")).textContent).toBe(
      "Не удалось загрузить свободные слоты. Попробуйте обновить страницу.",
    );
    expect(availability.queryByText(emptyAvailabilityMessage)).toBeNull();
  });

  async function submitUnavailableSlot(refreshedDates: AvailabilityResponse["dates"]) {
    vi.mocked(getAvailability)
      .mockResolvedValueOnce(mixedAvailability)
      .mockResolvedValueOnce({ timeZone: "Europe/Moscow", dates: refreshedDates });
    vi.mocked(createBooking).mockRejectedValue({
      code: "slot_unavailable",
      message: "Это время уже занято. Обновите список слотов и выберите другое время.",
    });

    render(<App />);

    fireEvent.click(await screen.findByRole("checkbox", { name: filterLabel }));
    fireEvent.click(screen.getByRole("button", { name: "09:00 — 09:30" }));
    enterGuestDetails();
    fireEvent.click(screen.getByRole("button", { name: "Подтвердить запись" }));
  }

  function expectBookingFormPreserved() {
    expect(screen.getByRole("alert").textContent).toContain("Это время уже занято.");
    expect(screen.getByText("Выберите время из обновлённого списка слотов.")).toBeTruthy();
    const submit = screen.getByRole<HTMLButtonElement>("button", { name: "Подтвердить запись" });
    expect(submit.disabled).toBe(true);
    expectGuestDetailsPreserved();
  }

  it("keeps the filter and guest details when a slot conflict refreshes mixed availability", async () => {
    await submitUnavailableSlot([
      { date: "2026-12-23", slots: [] },
      {
        date: "2026-12-24",
        slots: [{ startsAt: "2026-12-24T10:00:00+03:00", endsAt: "2026-12-24T10:30:00+03:00" }],
      },
    ]);

    const availability = within(screen.getByRole("region", { name: "Доступные слоты" }));
    expect(await availability.findByRole("button", { name: "10:00 — 10:30" })).toBeTruthy();
    expect(availability.getByRole("checkbox", { name: filterLabel, checked: true })).toBeTruthy();
    const visibleDates = availability.getAllByRole("heading", { level: 3 });
    expect(visibleDates.map((heading) => heading.textContent)).toEqual(["четверг, 24 декабря"]);
    expect(screen.getByText("Тип встречи «Знакомство» выбран.")).toBeTruthy();
    expect(vi.mocked(getAvailability).mock.calls).toEqual([["intro-call"], ["intro-call"]]);
    expectBookingFormPreserved();
  });

  it("shows the 14-day empty state when a slot conflict leaves no free slots", async () => {
    await submitUnavailableSlot(datesWithoutSlots);

    const availability = within(screen.getByRole("region", { name: "Доступные слоты" }));
    expect(await availability.findByText(emptyAvailabilityMessage)).toBeTruthy();
    expect(availability.queryByRole("list")).toBeNull();
    expect(availability.queryByRole("checkbox")).toBeNull();
    expect(vi.mocked(getAvailability).mock.calls).toEqual([["intro-call"], ["intro-call"]]);
    expectBookingFormPreserved();
  });

  it("does not offer the filter when every date has slots", async () => {
    vi.mocked(getAvailability).mockResolvedValue({
      timeZone: "Europe/Moscow",
      dates: mixedAvailability.dates.map((date, index) => ({
        ...date,
        slots: date.slots.length
          ? date.slots
          : [
              {
                startsAt: `2026-12-2${3 + index}T14:00:00+03:00`,
                endsAt: `2026-12-2${3 + index}T14:30:00+03:00`,
              },
            ],
      })),
    });

    render(<App />);

    const availability = within(await screen.findByRole("region", { name: "Доступные слоты" }));
    expect(await availability.findAllByRole("heading", { level: 3 })).toHaveLength(4);
    expect(availability.queryByRole("checkbox")).toBeNull();
    expect(availability.queryByText("Нет свободных слотов в этот день.")).toBeNull();
  });

  it("hides every empty date and restores the original order without reloading slots", async () => {
    render(<App />);

    const filter = await screen.findByRole<HTMLInputElement>("checkbox", { name: filterLabel });
    const availability = within(screen.getByRole("region", { name: "Доступные слоты" }));
    const dateNames = () =>
      availability.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);
    const slotNames = () => availability.getAllByRole("button").map((button) => button.textContent);
    const allDates = [
      "среда, 23 декабря",
      "четверг, 24 декабря",
      "пятница, 25 декабря",
      "суббота, 26 декабря",
    ];
    const allSlots = ["09:00 — 09:30", "09:30 — 10:00", "11:00 — 11:30"];

    expect(filter.checked).toBe(false);
    filter.focus();
    expect(document.activeElement).toBe(filter);
    expect(dateNames()).toEqual(allDates);
    expect(availability.getAllByText("Нет свободных слотов в этот день.")).toHaveLength(2);
    expect(slotNames()).toEqual(allSlots);

    fireEvent.click(filter);

    expect(filter.checked).toBe(true);
    expect(dateNames()).toEqual(["среда, 23 декабря", "пятница, 25 декабря"]);
    expect(slotNames()).toEqual(allSlots);

    fireEvent.click(filter);

    expect(filter.checked).toBe(false);
    expect(dateNames()).toEqual(allDates);
    expect(slotNames()).toEqual(allSlots);
    expect(getAvailability).toHaveBeenCalledOnce();
  });

  it("keeps the booking form intact while filtering and lets the guest choose another slot", async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "09:00 — 09:30" }));
    enterGuestDetails();

    const filter = screen.getByRole("checkbox", { name: filterLabel });
    fireEvent.click(filter);
    expect(screen.queryByRole("heading", { name: "четверг, 24 декабря" })).toBeNull();
    expect(screen.getByRole("button", { name: "09:00 — 09:30", pressed: true })).toBeTruthy();
    expectGuestDetailsPreserved();

    fireEvent.click(screen.getByRole("button", { name: "11:00 — 11:30" }));
    expect(screen.getByRole("button", { name: "11:00 — 11:30", pressed: true })).toBeTruthy();

    fireEvent.click(filter);
    expect(screen.getByRole("heading", { name: "четверг, 24 декабря" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "11:00 — 11:30", pressed: true })).toBeTruthy();
    expectGuestDetailsPreserved();
  });

  it("shows all dates again when the guest changes the meeting type", async () => {
    const { rerender } = render(<App />);
    fireEvent.click(await screen.findByRole("checkbox", { name: filterLabel }));

    const nextMeeting = screen.getByRole<HTMLAnchorElement>("link", {
      name: "Выбрать Продолжение",
    });
    window.history.pushState({}, "", nextMeeting.href);
    rerender(<App />);

    const filter = await screen.findByRole<HTMLInputElement>("checkbox", { name: filterLabel });
    expect(filter.checked).toBe(false);
    expect(screen.getByRole("heading", { name: "четверг, 24 декабря" })).toBeTruthy();
    expect(getAvailability).toHaveBeenLastCalledWith("follow-up");
  });

  it("starts with all dates visible when the booking page is loaded again", async () => {
    const { unmount } = render(<App />);
    fireEvent.click(await screen.findByRole("checkbox", { name: filterLabel }));
    expect(screen.queryByRole("heading", { name: "четверг, 24 декабря" })).toBeNull();
    unmount();

    render(<App />);

    const filter = await screen.findByRole<HTMLInputElement>("checkbox", { name: filterLabel });
    expect(filter.checked).toBe(false);
    expect(screen.getByRole("heading", { name: "четверг, 24 декабря" })).toBeTruthy();
  });
});

describe("Booking confirmation time copying", () => {
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const expectedTime = "среда, 23 декабря, 09:00 — 09:30 · Europe/Moscow";

  const bookingResponse = {
    meetingTypeId: "intro-call",
    meetingTypeName: "Знакомство",
    startsAt: "2026-12-23T09:00:00+03:00",
    endsAt: "2026-12-23T09:30:00+03:00",
    name: guestDetails.name,
    email: guestDetails.email,
  };

  function setClipboard(writeText?: () => Promise<void>) {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: writeText ? { writeText } : undefined,
    });
  }

  function mockBookingFlow() {
    vi.mocked(listMeetingTypes).mockResolvedValue([
      {
        id: "intro-call",
        name: "Знакомство",
        description: "Короткий вводный разговор",
        durationMinutes: 30,
      },
    ]);
    vi.mocked(getAvailability).mockResolvedValue({
      timeZone: "Europe/Moscow",
      dates: [
        {
          date: "2026-12-23",
          slots: [
            {
              startsAt: "2026-12-23T09:00:00+03:00",
              endsAt: "2026-12-23T09:30:00+03:00",
            },
          ],
        },
      ],
    });
    vi.mocked(createBooking).mockResolvedValue(bookingResponse);
    window.history.replaceState({}, "", "/booking?meetingTypeId=intro-call");
  }

  async function renderConfirmedBooking() {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "09:00 — 09:30" }));
    enterGuestDetails();
    fireEvent.click(screen.getByRole("button", { name: "Подтвердить запись" }));
    await screen.findByRole("heading", { name: /запись подтверждена/i });
  }

  afterEach(() => {
    if (clipboardDescriptor) {
      Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
    } else {
      delete (navigator as { clipboard?: Clipboard }).clipboard;
    }
  });

  it("copies the confirmed date, time range and time zone and shows success", async () => {
    const writeText = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    setClipboard(writeText);
    mockBookingFlow();

    await renderConfirmedBooking();

    expect(screen.getByText(expectedTime)).toBeTruthy();
    const copyButton = screen.getByRole("button", { name: "Скопировать время" });
    fireEvent.click(copyButton);

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expectedTime));
    expect(await screen.findByText(/время скопировано/i)).toBeTruthy();
    expect(screen.getByText(expectedTime)).toBeTruthy();
    expect(screen.queryByText(/выделите время и скопируйте его вручную/i)).toBeNull();
  });

  it("offers manual copying when the Clipboard API rejects the request", async () => {
    const writeText = vi.fn<() => Promise<void>>().mockRejectedValue(new Error("denied"));
    setClipboard(writeText);
    mockBookingFlow();

    await renderConfirmedBooking();
    fireEvent.click(screen.getByRole("button", { name: "Скопировать время" }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expectedTime));
    expect(await screen.findByText(/выделите время и скопируйте его вручную/i)).toBeTruthy();
    expect(screen.queryByText(/время скопировано/i)).toBeNull();
    expect(screen.getByText(expectedTime)).toBeTruthy();
    expect(screen.getByText(guestDetails.name)).toBeTruthy();
    expect(screen.getByText(guestDetails.email)).toBeTruthy();
  });

  it("offers manual copying when the Clipboard API is unavailable", async () => {
    setClipboard();
    mockBookingFlow();

    await renderConfirmedBooking();
    fireEvent.click(screen.getByRole("button", { name: "Скопировать время" }));

    expect(await screen.findByText(/выделите время и скопируйте его вручную/i)).toBeTruthy();
    expect(screen.queryByText(/время скопировано/i)).toBeNull();
    expect(screen.getByText(expectedTime)).toBeTruthy();
  });

  it("does not offer the copy action before the booking is confirmed", async () => {
    mockBookingFlow();

    render(<App />);

    expect(await screen.findByRole("button", { name: "09:00 — 09:30" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Скопировать время" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "09:00 — 09:30" }));
    expect(screen.getByRole("button", { name: "Подтвердить запись" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Скопировать время" })).toBeNull();
  });
});
