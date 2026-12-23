import { createGuestBooking as createGuestBookingRequest, listAdminBookings } from "./client";
import type { BookingErrorResponse, BookingResponse, CreateBookingRequest } from "./client";
import { apiClient } from "./api-client";

export async function createBooking(request: CreateBookingRequest): Promise<BookingResponse> {
  try {
    const result = await createGuestBookingRequest({
      body: request,
      client: apiClient,
      throwOnError: true,
    });
    return result.data as BookingResponse;
  } catch (error) {
    throw error as BookingErrorResponse;
  }
}

export async function listUpcomingBookings(): Promise<BookingResponse[]> {
  const result = await listAdminBookings({
    client: apiClient,
    throwOnError: true,
  });
  return result.data;
}
