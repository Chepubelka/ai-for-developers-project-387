package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"time"

	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/apicontract"
	bookingdomain "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/booking/domain"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/httpresponse"
	meetingtypeports "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/ports"
)

type bookingService interface {
	CreateBooking(context.Context, bookingdomain.CreateRequest) (bookingdomain.Appointment, error)
	ListUpcomingBookings(context.Context, time.Time) ([]bookingdomain.Appointment, error)
}

type BookingHandler struct {
	service bookingService
}

func NewBookingHandler(service bookingService) *BookingHandler {
	return &BookingHandler{service: service}
}

func (h *BookingHandler) ListAdminBookings(w http.ResponseWriter, r *http.Request) {
	bookings, err := h.service.ListUpcomingBookings(r.Context(), time.Now())
	if err != nil {
		slog.Error("list upcoming bookings", "error", err)
		httpresponse.WriteJSON(w, http.StatusInternalServerError, apicontract.BookingErrorResponse{
			Message: "Не удалось загрузить предстоящие записи.",
		})
		return
	}

	response := make([]apicontract.BookingResponse, 0, len(bookings))
	for _, appointment := range bookings {
		response = append(response, toBookingResponse(appointment))
	}
	httpresponse.WriteJSON(w, http.StatusOK, response)
}

func (h *BookingHandler) CreateGuestBooking(w http.ResponseWriter, r *http.Request) {
	var request apicontract.CreateGuestBookingJSONRequestBody
	decoder := json.NewDecoder(r.Body)
	if err := decoder.Decode(&request); err != nil {
		httpresponse.WriteJSON(w, http.StatusBadRequest, apicontract.BookingErrorResponse{
			Message: "Проверьте данные бронирования.",
		})
		return
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		httpresponse.WriteJSON(w, http.StatusBadRequest, apicontract.BookingErrorResponse{
			Message: "В теле запроса должен быть один JSON-объект.",
		})
		return
	}

	startsAt, err := time.Parse(time.RFC3339, request.StartsAt)
	if err != nil {
		fieldError := "Укажите корректные дату и время."
		httpresponse.WriteJSON(w, http.StatusBadRequest, apicontract.BookingErrorResponse{
			Message: "Укажите время встречи в формате RFC 3339.",
			Fields:  &apicontract.BookingFieldErrors{StartsAt: &fieldError},
		})
		return
	}

	booking, err := h.service.CreateBooking(r.Context(), bookingdomain.CreateRequest{
		MeetingTypeID: request.MeetingTypeId,
		StartsAt:      startsAt,
		Name:          request.Name,
		Email:         request.Email,
	})
	if err != nil {
		var validationError bookingdomain.ValidationError
		switch {
		case errors.As(err, &validationError):
			httpresponse.WriteJSON(w, http.StatusBadRequest, apicontract.BookingErrorResponse{
				Message: "Проверьте данные гостя и выбранное время.",
				Fields: &apicontract.BookingFieldErrors{
					Email:         apicontract.FieldError(validationError.Fields, "email"),
					MeetingTypeId: apicontract.FieldError(validationError.Fields, "meetingTypeId"),
					Name:          apicontract.FieldError(validationError.Fields, "name"),
					StartsAt:      apicontract.FieldError(validationError.Fields, "startsAt"),
				},
			})
		case errors.Is(err, meetingtypeports.ErrMeetingTypeNotFound):
			httpresponse.WriteJSON(w, http.StatusNotFound, apicontract.BookingErrorResponse{Message: "Тип встречи не найден."})
		case errors.Is(err, bookingdomain.ErrSlotUnavailable):
			code := "slot_unavailable"
			httpresponse.WriteJSON(w, http.StatusConflict, apicontract.BookingErrorResponse{
				Code:    &code,
				Message: "Это время уже занято. Обновите список слотов и выберите другое время.",
			})
		default:
			slog.Error("create booking", "error", err)
			httpresponse.WriteJSON(w, http.StatusInternalServerError, apicontract.BookingErrorResponse{
				Message: "Не удалось создать бронирование. Попробуйте ещё раз.",
			})
		}
		return
	}

	httpresponse.WriteJSON(w, http.StatusCreated, toBookingResponse(booking))
}

func toBookingResponse(appointment bookingdomain.Appointment) apicontract.BookingResponse {
	return apicontract.BookingResponse{
		MeetingTypeId:   appointment.MeetingTypeID,
		MeetingTypeName: appointment.MeetingTypeName,
		StartsAt:        appointment.StartsAt,
		EndsAt:          appointment.EndsAt,
		Name:            appointment.Name,
		Email:           appointment.Email,
	}
}
