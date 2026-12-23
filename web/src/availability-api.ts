import { getAvailability as getAvailabilityRequest } from "./client";
import type { AvailabilityResponse, ErrorResponse } from "./client";
import { apiClient } from "./api-client";

export async function getAvailability(meetingTypeId: string): Promise<AvailabilityResponse> {
  try {
    const result = await getAvailabilityRequest({
      query: { meetingTypeId },
      client: apiClient,
      throwOnError: true,
    });
    return result.data;
  } catch (error) {
    throw error as ErrorResponse;
  }
}
