import "@typespec/http";
import "@typespec/openapi";

using Http;
using OpenAPI;

@service(#{ title: "Call Booking API" })
@server("http://127.0.0.1:8080", "Local development server")
namespace CallBooking;

model HealthResponse {
  status: "ok";
}

model CreateMeetingTypeRequest {
  @minLength(1)
  @maxLength(64)
  @pattern("^[a-z0-9]+(?:-[a-z0-9]+)*$")
  id: string;

  @pattern("^\\p{White_Space}*(?=[\\s\\S]{1,100}\\p{White_Space}*$)[^\\p{White_Space}](?:[\\s\\S]{0,98}[^\\p{White_Space}])?\\p{White_Space}*$")
  name: string;

  @maxLength(500)
  description?: string;

  @minValue(15)
  @maxValue(480)
  durationMinutes: int32;
}

model MeetingTypeResponse {
  id: string;
  name: string;
  description: string;
  durationMinutes: int32;
}

model MeetingTypeFieldErrors {
  id?: string;
  name?: string;
  description?: string;
  durationMinutes?: string;
}

model ErrorResponse {
  message: string;
  fields?: MeetingTypeFieldErrors;
}

model AvailabilitySlot {
  @format("date-time")
  startsAt: string;

  @format("date-time")
  endsAt: string;
}

model AvailabilityDate {
  @format("date")
  date: string;

  slots: AvailabilitySlot[];
}

model AvailabilityResponse {
  timeZone: string;
  dates: AvailabilityDate[];
}

model CreateBookingRequest {
  @minLength(1)
  meetingTypeId: string;

  @format("date-time")
  @extension("x-go-type", "string")
  startsAt: string;

  @pattern("^\\p{White_Space}*(?=[\\s\\S]{1,30}\\p{White_Space}*$)\\p{L}(?:\\p{L}|[ '’-]\\p{L})*\\p{White_Space}*$")
  name: string;

  @format("email")
  @extension("x-go-type", "string")
  @minLength(1)
  @maxLength(50)
  email: string;
}

model BookingResponse {
  meetingTypeId: string;
  meetingTypeName: string;

  @format("date-time")
  startsAt: string;

  @format("date-time")
  endsAt: string;

  name: string;
  email: string;
}

model BookingFieldErrors {
  meetingTypeId?: string;
  startsAt?: string;
  name?: string;
  email?: string;
}

model BookingErrorResponse {
  message: string;
  code?: string;
  fields?: BookingFieldErrors;
}

@route("/health")
@get
@summary("Check that the API is ready.")
@operationId("getHealth")
op getHealth(): HealthResponse;

@route("/api/availability")
@get
@summary("List available meeting slots for a guest.")
@operationId("getAvailability")
op getAvailability(
  @query meetingTypeId: string,
):
  | {
      @statusCode statusCode: 200;
      @body body: AvailabilityResponse;
    }
  | {
      @statusCode statusCode: 400;
      @body body: ErrorResponse;
    }
  | {
      @statusCode statusCode: 404;
      @body body: ErrorResponse;
    }
  | {
      @statusCode statusCode: 500;
      @body body: ErrorResponse;
    };

@route("/api/meeting-types")
@get
@summary("List meeting types available to guests.")
@operationId("listGuestMeetingTypes")
op listGuestMeetingTypes():
  | {
      @statusCode statusCode: 200;
      @body body: MeetingTypeResponse[];
    }
  | {
      @statusCode statusCode: 500;
      @body body: ErrorResponse;
    };

@route("/api/bookings")
@post
@summary("Create a booking as a guest.")
@operationId("createGuestBooking")
op createGuestBooking(@body body: CreateBookingRequest):
  | {
      @statusCode statusCode: 201;
      @body body: BookingResponse;
    }
  | {
      @statusCode statusCode: 400;
      @body body: BookingErrorResponse;
    }
  | {
      @statusCode statusCode: 404;
      @body body: BookingErrorResponse;
    }
  | {
      @statusCode statusCode: 409;
      @body body: BookingErrorResponse;
    }
  | {
      @statusCode statusCode: 500;
      @body body: BookingErrorResponse;
    };

@route("/api/admin/bookings")
@get
@summary("List upcoming bookings for the calendar owner.")
@operationId("listAdminBookings")
op listAdminBookings():
  | {
      @statusCode statusCode: 200;
      @body body: BookingResponse[];
    }
  | {
      @statusCode statusCode: 500;
      @body body: BookingErrorResponse;
    };

@route("/api/admin/meeting-types")
@post
@summary("Create a meeting type for the calendar owner.")
@operationId("createAdminMeetingType")
op createAdminMeetingType(@body body: CreateMeetingTypeRequest):
  | {
      @statusCode statusCode: 201;
      @body body: MeetingTypeResponse;
    }
  | {
      @statusCode statusCode: 400;
      @body body: ErrorResponse;
    }
  | {
      @statusCode statusCode: 409;
      @body body: ErrorResponse;
    }
  | {
      @statusCode statusCode: 500;
      @body body: ErrorResponse;
    };
