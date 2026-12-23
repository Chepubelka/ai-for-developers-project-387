import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "./App";
import { getAvailability } from "./availability-api";
import { createBooking, listUpcomingBookings } from "./bookings-api";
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
    fireEvent.change(screen.getByLabelText("Имя"), { target: { value: "Елена" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "elena@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Подтвердить запись" }));

    expect((await screen.findByRole("alert")).textContent).toMatch(/это время уже занято/i);
    await waitFor(() => expect(getAvailability).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: "09:30 — 10:00" })).toBeTruthy();
    expect((screen.getByLabelText("Имя") as HTMLInputElement).value).toBe("Елена");
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("elena@example.com");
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
