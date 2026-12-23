package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	openapitypes "github.com/oapi-codegen/runtime/types"

	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/apicontract"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/availability/domain"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/httpresponse"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/ports"
)

type availabilityProvider interface {
	GetAvailability(context.Context, string) (domain.Availability, error)
}

type AvailabilityHandler struct {
	service availabilityProvider
}

func NewAvailabilityHandler(service availabilityProvider) *AvailabilityHandler {
	return &AvailabilityHandler{service: service}
}

func (h *AvailabilityHandler) GetAvailability(w http.ResponseWriter, r *http.Request, params apicontract.GetAvailabilityParams) {
	meetingTypeID := params.MeetingTypeId
	if meetingTypeID == "" {
		httpresponse.WriteJSON(w, http.StatusBadRequest, apicontract.ErrorResponse{Message: "Укажите тип встречи."})
		return
	}

	availability, err := h.service.GetAvailability(r.Context(), meetingTypeID)
	if err != nil {
		if errors.Is(err, ports.ErrMeetingTypeNotFound) {
			httpresponse.WriteJSON(w, http.StatusNotFound, apicontract.ErrorResponse{Message: "Тип встречи не найден."})
			return
		}
		slog.Error("get availability", "error", err)
		httpresponse.WriteJSON(w, http.StatusInternalServerError, apicontract.ErrorResponse{Message: "Не удалось загрузить доступные слоты."})
		return
	}

	response := apicontract.AvailabilityResponse{
		TimeZone: availability.TimeZone,
		Dates:    make([]apicontract.AvailabilityDate, 0, len(availability.Dates)),
	}
	for _, date := range availability.Dates {
		dateItem := apicontract.AvailabilityDate{
			Date:  openapitypes.Date{Time: date.Date},
			Slots: make([]apicontract.AvailabilitySlot, 0, len(date.Slots)),
		}
		for _, slot := range date.Slots {
			dateItem.Slots = append(dateItem.Slots, apicontract.AvailabilitySlot{
				StartsAt: slot.StartsAt,
				EndsAt:   slot.EndsAt,
			})
		}
		response.Dates = append(response.Dates, dateItem)
	}
	httpresponse.WriteJSON(w, http.StatusOK, response)
}
