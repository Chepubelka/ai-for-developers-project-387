import { expect, test } from "@playwright/test";

test("owner sees the guest booking and a second guest cannot book the same slot", async ({
  browser,
  baseURL,
}) => {
  const ownerContext = await browser.newContext();
  const guestContext = await browser.newContext();
  const meetingTypeId = `booking-e2e-${Date.now()}`;
  const meetingTypeName = `Браузерная встреча ${meetingTypeId}`;
  const email = `${meetingTypeId}@example.com`;
  const conflictingEmail = `${meetingTypeId}-conflict@example.com`;

  try {
    const ownerPage = await ownerContext.newPage();
    const guestPage = await guestContext.newPage();
    const conflictingGuestPage = await guestContext.newPage();

    await ownerPage.goto(`${baseURL}/admin`);

    await ownerPage.getByLabel("Идентификатор").fill(meetingTypeId);
    await ownerPage.getByLabel("Название").fill(meetingTypeName);
    await ownerPage.getByLabel("Описание").fill("Создано настоящим браузерным сценарием");
    await ownerPage.getByLabel("Длительность, минут").fill("30");
    await ownerPage.getByRole("button", { name: "Создать тип встречи" }).click();
    await expect(ownerPage.getByRole("status")).toContainText("Тип встречи создан");
    await expect(ownerPage.getByRole("heading", { name: meetingTypeName })).toBeVisible();

    await guestPage.goto(`${baseURL}/booking`);
    await guestPage.getByRole("link", { name: `Выбрать ${meetingTypeName}`, exact: true }).click();
    await expect(guestPage).toHaveURL(`${baseURL}/booking?meetingTypeId=${meetingTypeId}`);
    await conflictingGuestPage.goto(guestPage.url());

    const availableSlots = guestPage
      .getByRole("region", { name: "Доступные слоты" })
      .getByRole("button");
    const firstAvailableSlot = availableSlots.first();
    await expect(firstAvailableSlot).toBeVisible();
    await firstAvailableSlot.click();
    await conflictingGuestPage
      .getByRole("region", { name: "Доступные слоты" })
      .getByRole("button")
      .first()
      .click();

    await guestPage.getByLabel("Имя").fill("Тестовый гость");
    await guestPage.getByLabel("Email").fill(email);
    await guestPage.getByRole("button", { name: "Подтвердить запись" }).click();

    const confirmation = guestPage.getByRole("status", { name: "Запись подтверждена" });
    await expect(confirmation).toContainText(meetingTypeName);
    await expect(confirmation).toContainText("Тестовый гость");
    await expect(confirmation).toContainText(email);

    await conflictingGuestPage.getByLabel("Имя").fill("Второй гость");
    await conflictingGuestPage.getByLabel("Email").fill(conflictingEmail);
    const conflictResponse = conflictingGuestPage.waitForResponse(
      (response) =>
        response.url() === `${baseURL}/api/bookings` && response.request().method() === "POST",
    );
    await conflictingGuestPage.getByRole("button", { name: "Подтвердить запись" }).click();
    expect((await conflictResponse).status()).toBe(409);
    await expect(conflictingGuestPage.getByRole("alert")).toContainText("Это время уже занято");

    await ownerPage.reload();
    const upcomingBookings = ownerPage.getByRole("region", { name: "Предстоящие записи" });
    const booking = upcomingBookings.getByRole("listitem").filter({ hasText: email });
    await expect(booking).toHaveCount(1);
    await expect(booking).toContainText(meetingTypeName);
    await expect(booking).toContainText("Тестовый гость");
    await expect(upcomingBookings.getByText(conflictingEmail, { exact: true })).toHaveCount(0);
  } finally {
    await Promise.all([ownerContext.close(), guestContext.close()]);
  }
});
