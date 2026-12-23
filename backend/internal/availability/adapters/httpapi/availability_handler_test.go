package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/apicontract"
	availabilityapplication "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/availability/application"
	bookinghttpapi "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/booking/adapters/httpapi"
	bookingmemory "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/booking/adapters/memory"
	bookingapplication "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/booking/application"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/calendar"
	meetingtypememory "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/adapters/memory"
	meetingtypeapplication "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/application"
)

type bookingReaderStub struct {
	bookings []calendar.Interval
}

func (s bookingReaderStub) List(context.Context) ([]calendar.Interval, error) {
	return s.bookings, nil
}

func newAvailabilityHandler(t *testing.T, duration int, bookings []calendar.Interval) http.Handler {
	t.Helper()

	meetingTypeService := meetingtypeapplication.NewService(meetingtypememory.NewMeetingTypeRepository())
	if _, err := meetingTypeService.Create(context.Background(), meetingtypeapplication.CreateMeetingTypeCommand{
		ID:              "intro-call",
		Name:            "Intro call",
		DurationMinutes: duration,
	}); err != nil {
		t.Fatalf("create meeting type: %v", err)
	}

	service, err := availabilityapplication.NewService(
		meetingTypeService,
		bookingReaderStub{bookings: bookings},
		func() time.Time { return time.Date(2026, time.December, 22, 12, 0, 0, 0, time.UTC) },
	)
	if err != nil {
		t.Fatalf("create availability service: %v", err)
	}
	return availabilityTestHandler(service)
}

func TestGuestCanBrowseAvailabilityAcrossTheNextFourteenCalendarDates(t *testing.T) {
	t.Parallel()

	handler := newAvailabilityHandler(t, 45, []calendar.Interval{
		{
			StartsAt: time.Date(2026, time.December, 23, 10, 0, 0, 0, time.FixedZone("MSK", 3*60*60)),
			EndsAt:   time.Date(2026, time.December, 23, 11, 0, 0, 0, time.FixedZone("MSK", 3*60*60)),
		},
	})
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/availability?meetingTypeId=intro-call", nil))

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d; body = %s", response.Code, http.StatusOK, response.Body)
	}

	var body struct {
		TimeZone string `json:"timeZone"`
		Dates    []struct {
			Date  string `json:"date"`
			Slots []struct {
				StartsAt time.Time `json:"startsAt"`
				EndsAt   time.Time `json:"endsAt"`
			} `json:"slots"`
		} `json:"dates"`
	}
	if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
		t.Fatalf("decode availability: %v", err)
	}
	if body.TimeZone != "Europe/Moscow" {
		t.Errorf("timeZone = %q, want Europe/Moscow", body.TimeZone)
	}
	if len(body.Dates) != 14 || body.Dates[0].Date != "2026-12-23" || body.Dates[13].Date != "2027-01-05" {
		t.Fatalf("date window = %v dates, want 2026-12-23 through 2027-01-05 inclusive", len(body.Dates))
	}

	wednesday := body.Dates[0]
	if len(wednesday.Slots) != 12 {
		t.Fatalf("Wednesday has %d slots, want 12 after excluding overlaps", len(wednesday.Slots))
	}
	if got := wednesday.Slots[0].StartsAt.Format("15:04"); got != "09:00" {
		t.Errorf("first slot starts at %s, want 09:00", got)
	}
	if got := wednesday.Slots[0].StartsAt.Format("-07:00"); got != "+03:00" {
		t.Errorf("first slot offset = %s, want +03:00", got)
	}
	for _, slot := range wednesday.Slots {
		if slot.StartsAt.Format("15:04") == "09:30" ||
			slot.StartsAt.Format("15:04") == "10:00" ||
			slot.StartsAt.Format("15:04") == "10:30" {
			t.Errorf("slot %s overlaps the existing booking", slot.StartsAt)
		}
	}
	if got := wednesday.Slots[1].StartsAt.Format("15:04"); got != "11:00" {
		t.Errorf("slot after booking ends at 11:00, got %s", got)
	}
	lastSlot := wednesday.Slots[len(wednesday.Slots)-1]
	if lastSlot.StartsAt.Format("15:04") != "16:00" || lastSlot.EndsAt.Format("15:04") != "16:45" {
		t.Errorf("last 45-minute slot = %s–%s, want 16:00–16:45", lastSlot.StartsAt, lastSlot.EndsAt)
	}
	if body.Dates[4].Date != "2026-12-27" || len(body.Dates[4].Slots) != 0 {
		t.Errorf("Sunday availability = %+v, want no slots", body.Dates[4])
	}
}

func TestGuestAvailabilityOmitsOverlappingStartAfterAnotherTypeIsBooked(t *testing.T) {
	meetingTypes := meetingtypeapplication.NewService(meetingtypememory.NewMeetingTypeRepository())
	if _, err := meetingTypes.Create(context.Background(), meetingtypeapplication.CreateMeetingTypeCommand{
		ID:              "intro-call",
		Name:            "Intro call",
		DurationMinutes: 30,
	}); err != nil {
		t.Fatalf("create short meeting type: %v", err)
	}
	if _, err := meetingTypes.Create(context.Background(), meetingtypeapplication.CreateMeetingTypeCommand{
		ID:              "long-call",
		Name:            "Long call",
		DurationMinutes: 60,
	}); err != nil {
		t.Fatalf("create long meeting type: %v", err)
	}

	store := bookingmemory.NewBookingRepository()
	availability, err := availabilityapplication.NewService(
		meetingTypes,
		store,
		func() time.Time { return time.Date(2026, time.December, 22, 12, 0, 0, 0, time.UTC) },
	)
	if err != nil {
		t.Fatalf("create availability service: %v", err)
	}
	bookings := bookinghttpapi.NewBookingHandler(bookingapplication.NewService(meetingTypes, availability, store))
	booking := httptest.NewRecorder()
	bookings.CreateGuestBooking(booking, httptest.NewRequest(
		http.MethodPost,
		"/api/bookings",
		strings.NewReader(`{"meetingTypeId":"long-call","startsAt":"2026-12-23T10:00:00+03:00","name":"Гость","email":"guest@example.com"}`),
	))
	if booking.Code != http.StatusCreated {
		t.Fatalf("booking status = %d, want %d; body = %s", booking.Code, http.StatusCreated, booking.Body)
	}

	handler := availabilityTestHandler(availability)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/availability?meetingTypeId=intro-call", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("availability status = %d, want %d; body = %s", response.Code, http.StatusOK, response.Body)
	}

	var body struct {
		Dates []struct {
			Date  string `json:"date"`
			Slots []struct {
				StartsAt time.Time `json:"startsAt"`
			} `json:"slots"`
		} `json:"dates"`
	}
	if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
		t.Fatalf("decode availability: %v", err)
	}
	for _, slot := range body.Dates[0].Slots {
		if slot.StartsAt.Format("15:04") == "10:30" {
			t.Errorf("availability still offers 10:30 after the 10:00–11:00 booking")
		}
	}
}

func TestGuestAvailabilityAllowsMeetingToEndExactlyAtSeventeen(t *testing.T) {
	t.Parallel()

	handler := newAvailabilityHandler(t, 480, nil)
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/availability?meetingTypeId=intro-call", nil))

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d; body = %s", response.Code, http.StatusOK, response.Body)
	}
	var body struct {
		Dates []struct {
			Slots []struct {
				StartsAt time.Time `json:"startsAt"`
				EndsAt   time.Time `json:"endsAt"`
			} `json:"slots"`
		} `json:"dates"`
	}
	if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
		t.Fatalf("decode availability: %v", err)
	}
	if len(body.Dates[0].Slots) != 1 {
		t.Fatalf("09:00–17:00 meeting has %d slots, want one", len(body.Dates[0].Slots))
	}
	slot := body.Dates[0].Slots[0]
	if slot.StartsAt.Format("15:04") != "09:00" || slot.EndsAt.Format("15:04") != "17:00" {
		t.Errorf("slot = %s–%s, want 09:00–17:00", slot.StartsAt, slot.EndsAt)
	}
}

func TestGuestAvailabilityRejectsMissingAndUnknownMeetingType(t *testing.T) {
	t.Parallel()

	handler := newAvailabilityHandler(t, 30, nil)
	for _, test := range []struct {
		name       string
		url        string
		wantStatus int
	}{
		{name: "missing meeting type", url: "/api/availability", wantStatus: http.StatusBadRequest},
		{name: "unknown meeting type", url: "/api/availability?meetingTypeId=unknown", wantStatus: http.StatusNotFound},
	} {
		t.Run(test.name, func(t *testing.T) {
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, test.url, nil))
			if response.Code != test.wantStatus {
				t.Errorf("status = %d, want %d; body = %s", response.Code, test.wantStatus, response.Body)
			}
		})
	}
}

type availabilityTestServer struct {
	apicontract.ServerInterface
	handler *AvailabilityHandler
}

func (s availabilityTestServer) GetAvailability(w http.ResponseWriter, r *http.Request, params apicontract.GetAvailabilityParams) {
	s.handler.GetAvailability(w, r, params)
}

func availabilityTestHandler(service availabilityProvider) http.Handler {
	return apicontract.NewHandler(availabilityTestServer{handler: NewAvailabilityHandler(service)})
}
