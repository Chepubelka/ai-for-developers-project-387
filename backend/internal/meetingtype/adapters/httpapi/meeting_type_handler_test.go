package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/adapters/memory"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/application"
)

func newMeetingTypeTestHandler() http.Handler {
	handler := NewMeetingTypeHandler(application.NewService(memory.NewMeetingTypeRepository()))
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/admin/meeting-types", handler.CreateAdminMeetingType)
	mux.HandleFunc("GET /api/meeting-types", handler.ListGuestMeetingTypes)
	return mux
}

func TestOwnerCanCreateMeetingType(t *testing.T) {
	t.Parallel()

	handler := newMeetingTypeTestHandler()
	request := httptest.NewRequest(http.MethodPost, "/api/admin/meeting-types", strings.NewReader(
		`{"id":"intro-call","name":"  Intro call  ","description":"A short introduction","durationMinutes":30}`,
	))
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusCreated {
		t.Fatalf("status = %d, want %d; body = %s", response.Code, http.StatusCreated, response.Body)
	}
	if got := response.Header().Get("Content-Type"); got != "application/json" {
		t.Errorf("Content-Type = %q, want application/json", got)
	}

	var body struct {
		ID              string `json:"id"`
		Name            string `json:"name"`
		Description     string `json:"description"`
		DurationMinutes int    `json:"durationMinutes"`
	}
	if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
		t.Fatalf("decode meeting type: %v", err)
	}

	if body.ID != "intro-call" || body.Name != "Intro call" ||
		body.Description != "A short introduction" || body.DurationMinutes != 30 {
		t.Errorf("created meeting type = %+v, want the submitted meeting type", body)
	}
}

func TestOwnerCanOmitMeetingTypeDescription(t *testing.T) {
	t.Parallel()

	handler := newMeetingTypeTestHandler()
	request := httptest.NewRequest(http.MethodPost, "/api/admin/meeting-types", strings.NewReader(
		`{"id":"intro-call","name":"Intro call","durationMinutes":30}`,
	))
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusCreated {
		t.Fatalf("status = %d, want %d; body = %s", response.Code, http.StatusCreated, response.Body)
	}
	var body struct {
		Description string `json:"description"`
	}
	if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
		t.Fatalf("decode meeting type: %v", err)
	}
	if body.Description != "" {
		t.Errorf("description = %q, want empty string for omitted description", body.Description)
	}
}

func TestOwnerCanViewCreatedMeetingTypes(t *testing.T) {
	t.Parallel()

	handler := newMeetingTypeTestHandler()
	createRequest := httptest.NewRequest(http.MethodPost, "/api/admin/meeting-types", strings.NewReader(
		`{"id":"intro-call","name":"Intro call","description":"A short introduction","durationMinutes":30}`,
	))
	createRequest.Header.Set("Content-Type", "application/json")
	createResponse := httptest.NewRecorder()
	handler.ServeHTTP(createResponse, createRequest)
	if createResponse.Code != http.StatusCreated {
		t.Fatalf("create status = %d, want %d", createResponse.Code, http.StatusCreated)
	}

	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/meeting-types", nil))

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d; body = %s", response.Code, http.StatusOK, response.Body)
	}
	var body []struct {
		ID              string `json:"id"`
		Name            string `json:"name"`
		Description     string `json:"description"`
		DurationMinutes int    `json:"durationMinutes"`
	}
	if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
		t.Fatalf("decode meeting types: %v", err)
	}
	if len(body) != 1 || body[0].ID != "intro-call" || body[0].Name != "Intro call" ||
		body[0].Description != "A short introduction" || body[0].DurationMinutes != 30 {
		t.Errorf("meeting types = %+v, want the created meeting type", body)
	}
}

func TestGuestCanViewMeetingTypeCatalog(t *testing.T) {
	t.Parallel()

	handler := newMeetingTypeTestHandler()
	createRequest := httptest.NewRequest(http.MethodPost, "/api/admin/meeting-types", strings.NewReader(
		`{"id":"intro-call","name":"Intro call","description":"A short introduction","durationMinutes":30}`,
	))
	createRequest.Header.Set("Content-Type", "application/json")
	createResponse := httptest.NewRecorder()
	handler.ServeHTTP(createResponse, createRequest)
	if createResponse.Code != http.StatusCreated {
		t.Fatalf("create status = %d, want %d", createResponse.Code, http.StatusCreated)
	}

	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/meeting-types", nil))

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d; body = %s", response.Code, http.StatusOK, response.Body)
	}
	var body []struct {
		ID              string `json:"id"`
		Name            string `json:"name"`
		Description     string `json:"description"`
		DurationMinutes int    `json:"durationMinutes"`
	}
	if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
		t.Fatalf("decode meeting types: %v", err)
	}
	if len(body) != 1 || body[0].ID != "intro-call" || body[0].Name != "Intro call" ||
		body[0].Description != "A short introduction" || body[0].DurationMinutes != 30 {
		t.Errorf("guest catalog = %+v, want the created meeting type", body)
	}
}

func TestGuestMeetingTypeCatalogIsAnEmptyArrayBeforeTypesAreCreated(t *testing.T) {
	t.Parallel()

	handler := newMeetingTypeTestHandler()
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/meeting-types", nil))

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d; body = %s", response.Code, http.StatusOK, response.Body)
	}
	var body []json.RawMessage
	if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
		t.Fatalf("decode meeting types: %v", err)
	}
	if body == nil || len(body) != 0 {
		t.Errorf("guest catalog = %v, want an empty array", body)
	}
}

func TestAdminMeetingTypeListRouteIsNotExposed(t *testing.T) {
	t.Parallel()

	handler := newMeetingTypeTestHandler()
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/admin/meeting-types", nil))

	if response.Code != http.StatusMethodNotAllowed {
		t.Errorf("status = %d, want %d; body = %s", response.Code, http.StatusMethodNotAllowed, response.Body)
	}
}

func TestMeetingTypeFieldAndDurationLimitsAreInclusive(t *testing.T) {
	t.Parallel()

	requestBodies := []string{
		`{"id":"a","name":"N","description":"","durationMinutes":15}`,
		`{"id":"a","name":" ` + strings.Repeat("N", 100) + ` ","description":"","durationMinutes":15}`,
		`{"id":"` + strings.Repeat("a", 64) + `","name":"` + strings.Repeat("N", 100) +
			`","description":"` + strings.Repeat("D", 500) + `","durationMinutes":480}`,
	}

	for _, body := range requestBodies {
		handler := newMeetingTypeTestHandler()
		request := httptest.NewRequest(http.MethodPost, "/api/admin/meeting-types", strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)

		if response.Code != http.StatusCreated {
			t.Errorf("status = %d, want %d; body = %s", response.Code, http.StatusCreated, response.Body)
		}
	}
}

func TestDuplicateMeetingTypeIDReturnsConflict(t *testing.T) {
	t.Parallel()

	handler := newMeetingTypeTestHandler()
	for attempt := 0; attempt < 2; attempt++ {
		name := "Intro call"
		if attempt == 1 {
			name = "Replacement"
		}
		body := `{"id":"intro-call","name":"` + name + `","description":"","durationMinutes":30}`
		request := httptest.NewRequest(http.MethodPost, "/api/admin/meeting-types", strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)

		wantStatus := http.StatusCreated
		if attempt == 1 {
			wantStatus = http.StatusConflict
		}
		if response.Code != wantStatus {
			t.Errorf("attempt %d status = %d, want %d; body = %s", attempt+1, response.Code, wantStatus, response.Body)
		}
	}

	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/meeting-types", nil))
	var meetingTypes []struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(response.Body).Decode(&meetingTypes); err != nil {
		t.Fatalf("decode meeting types after duplicate: %v", err)
	}
	if len(meetingTypes) != 1 || meetingTypes[0].Name != "Intro call" {
		t.Errorf("meeting types after duplicate = %+v, want the original entry only", meetingTypes)
	}
}

func TestInvalidMeetingTypeReturnsFieldErrors(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name      string
		body      string
		wantField string
	}{
		{
			name:      "identifier must use lowercase URL-safe characters",
			body:      `{"id":"Intro Call","name":"Intro call","description":"","durationMinutes":30}`,
			wantField: "id",
		},
		{
			name:      "identifier must use slug separators",
			body:      `{"id":"intro--call","name":"Intro call","description":"","durationMinutes":30}`,
			wantField: "id",
		},
		{
			name:      "identifier is limited to 64 characters",
			body:      `{"id":"` + strings.Repeat("a", 65) + `","name":"Intro call","description":"","durationMinutes":30}`,
			wantField: "id",
		},
		{
			name:      "name must not be blank",
			body:      `{"id":"intro-call","name":"   ","description":"","durationMinutes":30}`,
			wantField: "name",
		},
		{
			name:      "name must not be blank when it contains only NEL whitespace",
			body:      `{"id":"intro-call","name":"\u0085","description":"","durationMinutes":30}`,
			wantField: "name",
		},
		{
			name:      "name is limited to 100 characters",
			body:      `{"id":"intro-call","name":"` + strings.Repeat("N", 101) + `","description":"","durationMinutes":30}`,
			wantField: "name",
		},
		{
			name:      "description is limited to 500 characters",
			body:      `{"id":"intro-call","name":"Intro call","description":"` + strings.Repeat("x", 501) + `","durationMinutes":30}`,
			wantField: "description",
		},
		{
			name:      "duration must be at least 15 minutes",
			body:      `{"id":"intro-call","name":"Intro call","description":"","durationMinutes":14}`,
			wantField: "durationMinutes",
		},
		{
			name:      "duration must fit within a workday",
			body:      `{"id":"intro-call","name":"Intro call","description":"","durationMinutes":481}`,
			wantField: "durationMinutes",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			handler := newMeetingTypeTestHandler()
			request := httptest.NewRequest(http.MethodPost, "/api/admin/meeting-types", strings.NewReader(test.body))
			request.Header.Set("Content-Type", "application/json")
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, request)

			if response.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want %d; body = %s", response.Code, http.StatusBadRequest, response.Body)
			}
			var body struct {
				Message string            `json:"message"`
				Fields  map[string]string `json:"fields"`
			}
			if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
				t.Fatalf("decode validation response: %v", err)
			}
			if body.Message == "" || body.Fields[test.wantField] == "" {
				t.Errorf("validation error = %+v, want a message for %q", body, test.wantField)
			}
		})
	}
}
