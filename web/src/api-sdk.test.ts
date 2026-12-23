// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";

import { apiClient } from "./api-client";
import { getAvailability } from "./availability-api";
import { createBooking, listUpcomingBookings } from "./bookings-api";
import * as sdk from "./client";
import { createMeetingType, listMeetingTypes } from "./meeting-types-api";

const clientConfig = apiClient.getConfig();
const meetingType = {
  id: "intro-call",
  name: "Вводная встреча",
  description: "",
  durationMinutes: 30,
};
const bookingInput = {
  meetingTypeId: meetingType.id,
  startsAt: "2026-12-24T10:00:00+03:00",
  name: "Тестовый гость",
  email: "guest@example.com",
};
const booking = {
  ...bookingInput,
  meetingTypeName: meetingType.name,
  endsAt: "2026-12-24T10:30:00+03:00",
};

afterEach(() => {
  apiClient.setConfig({ ...clientConfig, fetch: clientConfig.fetch });
  vi.unstubAllGlobals();
});

it.each([
  {
    operation: "listGuestMeetingTypes",
    call: listMeetingTypes,
    method: "GET",
    path: "/api/meeting-types",
    response: [meetingType],
  },
  {
    operation: "createAdminMeetingType",
    call: () => createMeetingType(meetingType),
    method: "POST",
    path: "/api/admin/meeting-types",
    body: meetingType,
    response: meetingType,
  },
  {
    operation: "getAvailability",
    call: () => getAvailability(meetingType.id),
    method: "GET",
    path: "/api/availability?meetingTypeId=intro-call",
    response: { timeZone: "Europe/Moscow", dates: [] },
  },
  {
    operation: "createGuestBooking",
    call: () => createBooking(bookingInput),
    method: "POST",
    path: "/api/bookings",
    body: bookingInput,
    response: booking,
  },
  {
    operation: "listAdminBookings",
    call: listUpcomingBookings,
    method: "GET",
    path: "/api/admin/bookings",
    response: [booking],
  },
] as const)("uses the generated $operation SDK operation", async (testCase) => {
  const operation = vi.spyOn(sdk, testCase.operation);
  const fetchOutsideSDK = vi.fn().mockRejectedValue(new Error("Use the generated SDK operation"));
  vi.stubGlobal("fetch", fetchOutsideSDK);
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    expect(request.method).toBe(testCase.method);
    expect(url.pathname + url.search).toBe(testCase.path);
    if ("body" in testCase) {
      expect(await request.json()).toEqual(testCase.body);
    }
    return Response.json(testCase.response);
  });
  apiClient.setConfig({ fetch: transport });

  await expect(testCase.call()).resolves.toEqual(testCase.response);
  expect(operation).toHaveBeenCalledOnce();
  expect(transport).toHaveBeenCalledOnce();
  expect(fetchOutsideSDK).not.toHaveBeenCalled();
});
