import { expect, test } from "@playwright/test";

const emptyDay = "Нет свободных слотов в этот день.";
const filterName = "Скрывать дни без свободных слотов";

async function createMeetingType(request) {
  const id = `filter-e2e-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const response = await request.post("/api/admin/meeting-types", {
    data: {
      id,
      name: `Фильтр ${id}`,
      description: "Браузерная проверка фильтра",
      durationMinutes: 30,
    },
  });
  expect(response.status()).toBe(201);
  return id;
}

async function firstFreeSlot(request, meetingTypeId) {
  const response = await request.get(`/api/availability?meetingTypeId=${meetingTypeId}`);
  expect(response.ok()).toBe(true);
  const { dates } = await response.json();
  return dates.find((date) => date.slots.length > 0).slots[0];
}

test("a guest hides and restores days without slots and keeps the chosen slot and details", async ({
  page,
  request,
}) => {
  const meetingTypeId = await createMeetingType(request);
  await page.goto(`/booking?meetingTypeId=${meetingTypeId}`);

  const slots = page.getByRole("region", { name: "Доступные слоты" });
  const filter = slots.getByRole("checkbox", { name: filterName });
  await expect(filter).toBeVisible();
  await expect(filter).not.toBeChecked();
  const days = slots.getByRole("heading", { level: 3 });
  const allDays = await days.count();
  await expect(slots.getByText(emptyDay).first()).toBeVisible();

  const firstSlot = slots.getByRole("button").first();
  await firstSlot.click();
  await page.getByLabel("Имя").fill("Фильтрующий гость");
  await page.getByLabel("Email").fill(`${meetingTypeId}@example.com`);

  await filter.check();
  await expect(slots.getByText(emptyDay)).toHaveCount(0);
  expect(await days.count()).toBeLessThan(allDays);
  await expect(firstSlot).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Имя")).toHaveValue("Фильтрующий гость");

  await filter.uncheck();
  await expect(days).toHaveCount(allDays);
  await expect(slots.getByText(emptyDay).first()).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue(`${meetingTypeId}@example.com`);
});

test("a slot taken by another guest keeps the filter and the entered details", async ({
  page,
  request,
}) => {
  const meetingTypeId = await createMeetingType(request);
  const slot = await firstFreeSlot(request, meetingTypeId);
  await page.goto(`/booking?meetingTypeId=${meetingTypeId}`);

  const slots = page.getByRole("region", { name: "Доступные слоты" });
  const filter = slots.getByRole("checkbox", { name: filterName });
  await filter.check();
  await slots.getByRole("button").first().click();
  await page.getByLabel("Имя").fill("Опоздавший гость");
  await page.getByLabel("Email").fill(`${meetingTypeId}-late@example.com`);

  const taken = await request.post("/api/bookings", {
    data: {
      meetingTypeId,
      startsAt: slot.startsAt,
      name: "Первый гость",
      email: `${meetingTypeId}-first@example.com`,
    },
  });
  expect(taken.status()).toBe(201);

  await page.getByRole("button", { name: "Подтвердить запись" }).click();
  await expect(page.getByRole("alert")).toContainText("Это время уже занято");
  await expect(filter).toBeChecked();
  await expect(slots.getByText(emptyDay)).toHaveCount(0);
  await expect(page.getByLabel("Имя")).toHaveValue("Опоздавший гость");
  await expect(page.getByLabel("Email")).toHaveValue(`${meetingTypeId}-late@example.com`);
  await expect(page.getByRole("button", { name: "Подтвердить запись" })).toBeDisabled();
});
