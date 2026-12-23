package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	availabilityapplication "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/availability/application"
	availabilitydomain "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/availability/domain"
	bookingmemory "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/booking/adapters/memory"
	bookingapplication "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/booking/application"
	bookingdomain "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/booking/domain"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/calendar"
	meetingtypememory "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/adapters/memory"
	meetingtypeapplication "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/application"
)

func TestGuestCanCreateBookingAndReceiveConfirmation(t *testing.T) {
	handler := newBookingHandler(t)
	response := httptest.NewRecorder()
	body := `{"meetingTypeId":"intro-call","startsAt":"2026-12-23T09:00:00+03:00","name":"Иван Петров","email":"ivan@example.com"}`

	handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/bookings", strings.NewReader(body)))

	if response.Code != http.StatusCreated {
		t.Fatalf("status = %d, want %d; body = %s", response.Code, http.StatusCreated, response.Body)
	}
	var confirmation struct {
		MeetingTypeID   string    `json:"meetingTypeId"`
		MeetingTypeName string    `json:"meetingTypeName"`
		StartsAt        time.Time `json:"startsAt"`
		EndsAt          time.Time `json:"endsAt"`
		Name            string    `json:"name"`
		Email           string    `json:"email"`
	}
	if err := json.NewDecoder(response.Body).Decode(&confirmation); err != nil {
		t.Fatalf("decode confirmation: %v", err)
	}
	if confirmation.MeetingTypeID != "intro-call" || confirmation.MeetingTypeName != "Знакомство" {
		t.Errorf("meeting type = %q (%q), want intro-call (Знакомство)", confirmation.MeetingTypeID, confirmation.MeetingTypeName)
	}
	if confirmation.StartsAt.Format(time.RFC3339) != "2026-12-23T09:00:00+03:00" ||
		confirmation.EndsAt.Format(time.RFC3339) != "2026-12-23T09:30:00+03:00" {
		t.Errorf("confirmation interval = %s–%s, want 09:00–09:30 Moscow time", confirmation.StartsAt, confirmation.EndsAt)
	}
	if confirmation.Name != "Иван Петров" || confirmation.Email != "ivan@example.com" {
		t.Errorf("guest = %q <%s>, want Иван Петров <ivan@example.com>", confirmation.Name, confirmation.Email)
	}
}

func TestOwnerCanListUpcomingBookings(t *testing.T) {
	now := time.Now()
	store := bookingmemory.NewBookingRepository()
	bookings := []struct {
		meetingTypeID   string
		meetingTypeName string
		startsAt        time.Time
		endsAt          time.Time
		name            string
		email           string
	}{
		{
			meetingTypeID:   "past-call",
			meetingTypeName: "Завершённый звонок",
			startsAt:        now.Add(-2 * time.Hour),
			endsAt:          now.Add(-time.Hour),
			name:            "Не показывать",
			email:           "past@example.com",
		},
		{
			meetingTypeID:   "intro-call",
			meetingTypeName: "Звонок в процессе",
			startsAt:        now.Add(-30 * time.Minute),
			endsAt:          now.Add(15 * time.Minute),
			name:            "Иван Петров",
			email:           "ivan@example.com",
		},
		{
			meetingTypeID:   "long-call",
			meetingTypeName: "Будущий звонок",
			startsAt:        now.Add(90 * time.Minute),
			endsAt:          now.Add(120 * time.Minute),
			name:            "Елена",
			email:           "elena@example.com",
		},
		{
			meetingTypeID:   "another-call",
			meetingTypeName: "Более ранний будущий звонок",
			startsAt:        now.Add(45 * time.Minute),
			endsAt:          now.Add(75 * time.Minute),
			name:            "Анна",
			email:           "anna@example.com",
		},
	}
	for _, booking := range bookings {
		err := store.CreateIfAvailable(context.Background(), bookingdomain.Appointment{
			Interval:        calendar.Interval{StartsAt: booking.startsAt, EndsAt: booking.endsAt},
			MeetingTypeID:   booking.meetingTypeID,
			MeetingTypeName: booking.meetingTypeName,
			Name:            booking.name,
			Email:           booking.email,
		})
		if err != nil {
			t.Fatalf("seed booking %q: %v", booking.meetingTypeName, err)
		}
	}

	handler := newBookingTestMux(bookingapplication.NewService(nil, nil, store))
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/admin/bookings", nil))

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d; body = %s", response.Code, http.StatusOK, response.Body)
	}
	var result []struct {
		MeetingTypeID   string    `json:"meetingTypeId"`
		MeetingTypeName string    `json:"meetingTypeName"`
		StartsAt        time.Time `json:"startsAt"`
		EndsAt          time.Time `json:"endsAt"`
		Name            string    `json:"name"`
		Email           string    `json:"email"`
	}
	if err := json.NewDecoder(response.Body).Decode(&result); err != nil {
		t.Fatalf("decode bookings: %v", err)
	}
	if len(result) != 3 {
		t.Fatalf("got %d bookings, want in-progress and two future bookings; result = %+v", len(result), result)
	}
	wantOrder := []string{"Звонок в процессе", "Более ранний будущий звонок", "Будущий звонок"}
	wantMeetingTypes := []string{"intro-call", "another-call", "long-call"}
	for index, want := range wantOrder {
		if result[index].MeetingTypeName != want {
			t.Errorf("booking %d type = %q, want %q", index, result[index].MeetingTypeName, want)
		}
		if result[index].MeetingTypeID != wantMeetingTypes[index] {
			t.Errorf("booking %d meetingTypeId = %q, want %q", index, result[index].MeetingTypeID, wantMeetingTypes[index])
		}
	}
	if result[0].Name != "Иван Петров" || result[0].Email != "ivan@example.com" {
		t.Errorf("guest = %q <%s>, want Иван Петров <ivan@example.com>", result[0].Name, result[0].Email)
	}
	if !result[0].StartsAt.Equal(now.Add(-30*time.Minute)) || !result[0].EndsAt.Equal(now.Add(15*time.Minute)) {
		t.Errorf("in-progress interval = %s–%s, want %s–%s", result[0].StartsAt, result[0].EndsAt, now.Add(-30*time.Minute), now.Add(15*time.Minute))
	}
}

func TestOwnerBookingsListIsEmptyArrayWhenThereAreNoBookings(t *testing.T) {
	store := bookingmemory.NewBookingRepository()
	handler := newBookingTestMux(bookingapplication.NewService(nil, nil, store))
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/admin/bookings", nil))

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d; body = %s", response.Code, http.StatusOK, response.Body)
	}
	if strings.TrimSpace(response.Body.String()) != "[]" {
		t.Errorf("body = %q, want []", response.Body.String())
	}
}

func TestBookingRejectsInvalidGuestDetails(t *testing.T) {
	tests := []struct {
		name       string
		guestName  string
		guestEmail string
		wantField  string
	}{
		{name: "missing name", guestName: "", guestEmail: "guest@example.com", wantField: "name"},
		{name: "whitespace-only name", guestName: " \t ", guestEmail: "guest@example.com", wantField: "name"},
		{name: "name exceeds thirty characters", guestName: strings.Repeat("А", 31), guestEmail: "guest@example.com", wantField: "name"},
		{name: "name contains nonletters", guestName: "Гость 123", guestEmail: "guest@example.com", wantField: "name"},
		{name: "name contains repeated spaces", guestName: "Иван  Петров", guestEmail: "guest@example.com", wantField: "name"},
		{name: "name contains repeated hyphens", guestName: "Jean--Luc", guestEmail: "guest@example.com", wantField: "name"},
		{name: "name contains an underscore", guestName: "Гость_Иван", guestEmail: "guest@example.com", wantField: "name"},
		{name: "name contains untrimmed BOM", guestName: "\uFEFFИван\uFEFF", guestEmail: "guest@example.com", wantField: "name"},
		{name: "missing email", guestName: "Гость", guestEmail: "", wantField: "email"},
		{name: "invalid email", guestName: "Гость", guestEmail: "not-an-email", wantField: "email"},
		{name: "email with surrounding whitespace", guestName: "Гость", guestEmail: " guest@example.com ", wantField: "email"},
		{name: "email exceeds fifty characters", guestName: "Гость", guestEmail: strings.Repeat("a", 39) + "@example.com", wantField: "email"},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			handler := newBookingHandler(t)
			body, err := json.Marshal(map[string]string{
				"meetingTypeId": "intro-call",
				"startsAt":      "2026-12-23T09:00:00+03:00",
				"name":          test.guestName,
				"email":         test.guestEmail,
			})
			if err != nil {
				t.Fatalf("encode request: %v", err)
			}
			response := httptest.NewRecorder()

			handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/bookings", strings.NewReader(string(body))))

			if response.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want %d; body = %s", response.Code, http.StatusBadRequest, response.Body)
			}
			var result struct {
				Fields map[string]string `json:"fields"`
			}
			if err := json.NewDecoder(response.Body).Decode(&result); err != nil {
				t.Fatalf("decode validation error: %v", err)
			}
			if result.Fields[test.wantField] == "" {
				t.Errorf("missing field error for %q: %+v", test.wantField, result.Fields)
			}
		})
	}
}

func TestBookingAcceptsGuestNamesWithAllowedSeparators(t *testing.T) {
	tests := []struct {
		name      string
		guestName string
	}{
		{name: "space", guestName: "Иван Петров"},
		{name: "hyphen", guestName: "Jean-Luc"},
		{name: "apostrophe", guestName: "O'Connor"},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			handler := newBookingHandler(t)
			body, err := json.Marshal(map[string]string{
				"meetingTypeId": "intro-call",
				"startsAt":      "2026-12-23T09:00:00+03:00",
				"name":          test.guestName,
				"email":         "guest@example.com",
			})
			if err != nil {
				t.Fatalf("encode request: %v", err)
			}
			response := httptest.NewRecorder()

			handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/bookings", strings.NewReader(string(body))))

			if response.Code != http.StatusCreated {
				t.Errorf("status = %d, want %d; body = %s", response.Code, http.StatusCreated, response.Body)
			}
		})
	}
}

func TestBookingAcceptsGuestFieldsAtMaximumLengths(t *testing.T) {
	handler := newBookingHandler(t)
	name := "Ё" + strings.Repeat("я", 29)
	email := strings.Repeat("a", 38) + "@example.com"
	body, err := json.Marshal(map[string]string{
		"meetingTypeId": "intro-call",
		"startsAt":      "2026-12-23T09:00:00+03:00",
		"name":          "\u0085" + name + "\u0085",
		"email":         email,
	})
	if err != nil {
		t.Fatalf("encode request: %v", err)
	}
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/bookings", strings.NewReader(string(body))))

	if response.Code != http.StatusCreated {
		t.Fatalf("status = %d, want %d; body = %s", response.Code, http.StatusCreated, response.Body)
	}
	var confirmation struct {
		Name  string `json:"name"`
		Email string `json:"email"`
	}
	if err := json.NewDecoder(response.Body).Decode(&confirmation); err != nil {
		t.Fatalf("decode booking: %v", err)
	}
	if confirmation.Name != name || confirmation.Email != email {
		t.Errorf("guest data = %d name chars, %d email chars; want trimmed name with 30 chars and email with 50", utf8.RuneCountInString(confirmation.Name), utf8.RuneCountInString(confirmation.Email))
	}
}

func TestStaleSlotReturnsConflictAndAdjacentBookingIsAllowed(t *testing.T) {
	handler := newBookingHandler(t)

	first := postBooking(t, handler, "intro-call", "2026-12-23T09:00:00+03:00")
	if first.Code != http.StatusCreated {
		t.Fatalf("first booking status = %d, want %d; body = %s", first.Code, http.StatusCreated, first.Body)
	}

	stale := postBooking(t, handler, "intro-call", "2026-12-23T09:00:00+03:00")
	if stale.Code != http.StatusConflict {
		t.Fatalf("stale booking status = %d, want %d; body = %s", stale.Code, http.StatusConflict, stale.Body)
	}
	var conflict struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	}
	if err := json.NewDecoder(stale.Body).Decode(&conflict); err != nil {
		t.Fatalf("decode conflict: %v", err)
	}
	if conflict.Code != "slot_unavailable" || !strings.Contains(conflict.Message, "Обновите список слотов") {
		t.Errorf("conflict = %+v, want slot_unavailable with refresh guidance", conflict)
	}

	adjacent := postBooking(t, handler, "intro-call", "2026-12-23T09:30:00+03:00")
	if adjacent.Code != http.StatusCreated {
		t.Errorf("adjacent booking status = %d, want %d; body = %s", adjacent.Code, http.StatusCreated, adjacent.Body)
	}
}

func TestBookingReturnsBadRequestForInvalidTimeAndNotFoundForUnknownType(t *testing.T) {
	handler := newBookingHandler(t)
	tests := []struct {
		name       string
		body       string
		wantStatus int
	}{
		{
			name:       "invalid date-time",
			body:       `{"meetingTypeId":"intro-call","startsAt":"tomorrow","name":"Гость","email":"guest@example.com"}`,
			wantStatus: http.StatusBadRequest,
		},
		{
			name:       "unknown meeting type",
			body:       `{"meetingTypeId":"missing","startsAt":"2026-12-23T09:00:00+03:00","name":"Гость","email":"guest@example.com"}`,
			wantStatus: http.StatusNotFound,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/bookings", strings.NewReader(test.body)))
			if response.Code != test.wantStatus {
				t.Errorf("status = %d, want %d; body = %s", response.Code, test.wantStatus, response.Body)
			}
		})
	}
}

func TestOverlappingBookingAcrossMeetingTypesIsRejected(t *testing.T) {
	handler := newBookingHandler(t)
	first := postBooking(t, handler, "intro-call", "2026-12-23T09:00:00+03:00")
	if first.Code != http.StatusCreated {
		t.Fatalf("first booking status = %d, want %d; body = %s", first.Code, http.StatusCreated, first.Body)
	}

	overlap := postBooking(t, handler, "long-call", "2026-12-23T09:00:00+03:00")
	if overlap.Code != http.StatusConflict {
		t.Errorf("overlapping booking status = %d, want %d; body = %s", overlap.Code, http.StatusConflict, overlap.Body)
	}
}

func TestPartialOverlapAcrossMeetingTypesReturnsConflictAndAllowsAdjacentBooking(t *testing.T) {
	handler := newBookingHandler(t)

	first := postBooking(t, handler, "long-call", "2026-12-23T10:00:00+03:00")
	if first.Code != http.StatusCreated {
		t.Fatalf("first booking status = %d, want %d; body = %s", first.Code, http.StatusCreated, first.Body)
	}

	overlap := postBooking(t, handler, "intro-call", "2026-12-23T10:30:00+03:00")
	if overlap.Code != http.StatusConflict {
		t.Fatalf("overlapping booking status = %d, want %d; body = %s", overlap.Code, http.StatusConflict, overlap.Body)
	}
	var conflict struct {
		Code string `json:"code"`
	}
	if err := json.NewDecoder(overlap.Body).Decode(&conflict); err != nil {
		t.Fatalf("decode conflict: %v", err)
	}
	if conflict.Code != "slot_unavailable" {
		t.Errorf("conflict code = %q, want slot_unavailable", conflict.Code)
	}

	adjacent := postBooking(t, handler, "intro-call", "2026-12-23T11:00:00+03:00")
	if adjacent.Code != http.StatusCreated {
		t.Errorf("adjacent booking status = %d, want %d; body = %s", adjacent.Code, http.StatusCreated, adjacent.Body)
	}
}

func TestConcurrentRequestsCannotCreateOverlappingBookings(t *testing.T) {
	handler := newBookingHandlerWithBarrier(t, true)
	responses := make(chan int, 2)
	var requests sync.WaitGroup
	requests.Add(2)
	for range 2 {
		go func() {
			defer requests.Done()
			responses <- postBooking(t, handler, "intro-call", "2026-12-23T09:00:00+03:00").Code
		}()
	}
	requests.Wait()
	close(responses)

	created, conflicts := 0, 0
	for status := range responses {
		switch status {
		case http.StatusCreated:
			created++
		case http.StatusConflict:
			conflicts++
		default:
			t.Errorf("concurrent status = %d, want %d or %d", status, http.StatusCreated, http.StatusConflict)
		}
	}
	if created != 1 || conflicts != 1 {
		t.Errorf("concurrent results = %d created, %d conflicts; want exactly one of each", created, conflicts)
	}
}

func newBookingHandler(t *testing.T) http.Handler {
	return newBookingHandlerWithBarrier(t, false)
}

func newBookingHandlerWithBarrier(t *testing.T, synchronize bool) http.Handler {
	t.Helper()

	meetingTypes := meetingtypeapplication.NewService(meetingtypememory.NewMeetingTypeRepository())
	if _, err := meetingTypes.Create(context.Background(), meetingtypeapplication.CreateMeetingTypeCommand{
		ID:              "intro-call",
		Name:            "Знакомство",
		Description:     "Короткий разговор",
		DurationMinutes: 30,
	}); err != nil {
		t.Fatalf("create meeting type: %v", err)
	}
	if _, err := meetingTypes.Create(context.Background(), meetingtypeapplication.CreateMeetingTypeCommand{
		ID:              "long-call",
		Name:            "Длинный звонок",
		DurationMinutes: 60,
	}); err != nil {
		t.Fatalf("create second meeting type: %v", err)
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
	var provider bookingAvailabilityProvider = availability
	if synchronize {
		barrier := &synchronizedAvailability{availabilityProvider: provider}
		barrier.waitGroup.Add(2)
		provider = barrier
	}
	bookings := bookingapplication.NewService(meetingTypes, provider, store)
	return newBookingTestMux(bookings)
}

type bookingAvailabilityProvider interface {
	GetAvailability(context.Context, string) (availabilitydomain.Availability, error)
}

type synchronizedAvailability struct {
	availabilityProvider bookingAvailabilityProvider
	waitGroup            sync.WaitGroup
}

func (s *synchronizedAvailability) GetAvailability(ctx context.Context, meetingTypeID string) (availabilitydomain.Availability, error) {
	availability, err := s.availabilityProvider.GetAvailability(ctx, meetingTypeID)
	s.waitGroup.Done()
	s.waitGroup.Wait()
	return availability, err
}

func postBooking(t *testing.T, handler http.Handler, meetingTypeID, startsAt string) *httptest.ResponseRecorder {
	t.Helper()
	body, err := json.Marshal(map[string]string{
		"meetingTypeId": meetingTypeID,
		"startsAt":      startsAt,
		"name":          "Гость",
		"email":         "guest@example.com",
	})
	if err != nil {
		t.Fatalf("encode request: %v", err)
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/bookings", strings.NewReader(string(body))))
	return response
}

func newBookingTestMux(service bookingService) http.Handler {
	handler := NewBookingHandler(service)
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/bookings", handler.CreateGuestBooking)
	mux.HandleFunc("GET /api/admin/bookings", handler.ListAdminBookings)
	return mux
}
