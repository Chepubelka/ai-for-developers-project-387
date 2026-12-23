package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"

	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/apicontract"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/httpresponse"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/application"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/domain"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/ports"
)

type meetingTypeCreatorAndLister interface {
	Create(context.Context, application.CreateMeetingTypeCommand) (domain.MeetingType, error)
	List(context.Context) ([]domain.MeetingType, error)
}

type MeetingTypeHandler struct {
	service meetingTypeCreatorAndLister
}

func NewMeetingTypeHandler(service meetingTypeCreatorAndLister) *MeetingTypeHandler {
	return &MeetingTypeHandler{service: service}
}

func (h *MeetingTypeHandler) ListGuestMeetingTypes(w http.ResponseWriter, r *http.Request) {
	meetingTypes, err := h.service.List(r.Context())
	if err != nil {
		slog.Error("list meeting types", "error", err)
		httpresponse.WriteJSON(w, http.StatusInternalServerError, apicontract.ErrorResponse{Message: "Не удалось загрузить типы встреч."})
		return
	}

	response := make([]apicontract.MeetingTypeResponse, 0, len(meetingTypes))
	for _, meetingType := range meetingTypes {
		response = append(response, toMeetingTypeResponse(meetingType))
	}
	httpresponse.WriteJSON(w, http.StatusOK, response)
}

func (h *MeetingTypeHandler) CreateAdminMeetingType(w http.ResponseWriter, r *http.Request) {
	var input struct {
		apicontract.CreateAdminMeetingTypeJSONRequestBody
		Description json.RawMessage `json:"description"`
	}
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil {
		httpresponse.WriteJSON(w, http.StatusBadRequest, apicontract.ErrorResponse{Message: "Тело запроса должно быть корректным JSON."})
		return
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		httpresponse.WriteJSON(w, http.StatusBadRequest, apicontract.ErrorResponse{Message: "В теле запроса должен быть один JSON-объект."})
		return
	}

	var description string
	if input.Description != nil {
		var value *string
		if err := json.Unmarshal(input.Description, &value); err != nil || value == nil {
			fieldError := "Описание должно быть строкой."
			httpresponse.WriteJSON(w, http.StatusBadRequest, apicontract.ErrorResponse{
				Message: "Исправьте ошибки в выделенных полях.",
				Fields:  &apicontract.MeetingTypeFieldErrors{Description: &fieldError},
			})
			return
		}
		description = *value
	}

	meetingType, err := h.service.Create(r.Context(), application.CreateMeetingTypeCommand{
		ID:              input.Id,
		Name:            input.Name,
		Description:     description,
		DurationMinutes: int(input.DurationMinutes),
	})
	if err != nil {
		var validationError domain.ValidationError
		if errors.As(err, &validationError) {
			httpresponse.WriteJSON(w, http.StatusBadRequest, apicontract.ErrorResponse{
				Message: "Исправьте ошибки в выделенных полях.",
				Fields: &apicontract.MeetingTypeFieldErrors{
					Id:              apicontract.FieldError(validationError.Fields, "id"),
					Name:            apicontract.FieldError(validationError.Fields, "name"),
					Description:     apicontract.FieldError(validationError.Fields, "description"),
					DurationMinutes: apicontract.FieldError(validationError.Fields, "durationMinutes"),
				},
			})
			return
		}
		if errors.Is(err, ports.ErrMeetingTypeAlreadyExists) {
			fieldError := "Выберите уникальный идентификатор."
			httpresponse.WriteJSON(w, http.StatusConflict, apicontract.ErrorResponse{
				Message: "Тип встречи с таким идентификатором уже существует.",
				Fields:  &apicontract.MeetingTypeFieldErrors{Id: &fieldError},
			})
			return
		}

		slog.Error("create meeting type", "error", err)
		httpresponse.WriteJSON(w, http.StatusInternalServerError, apicontract.ErrorResponse{Message: "Не удалось создать тип встречи."})
		return
	}

	httpresponse.WriteJSON(w, http.StatusCreated, toMeetingTypeResponse(meetingType))
}

func toMeetingTypeResponse(meetingType domain.MeetingType) apicontract.MeetingTypeResponse {
	return apicontract.MeetingTypeResponse{
		Id:              meetingType.ID,
		Name:            meetingType.Name,
		Description:     meetingType.Description,
		DurationMinutes: int32(meetingType.DurationMinutes),
	}
}
