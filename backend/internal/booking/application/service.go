package application

import (
	"context"
	"net/mail"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	availabilitydomain "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/availability/domain"
	bookingdomain "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/booking/domain"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/booking/ports"
	meetingtypedomain "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/domain"
)

type meetingTypeReader interface {
	Get(context.Context, string) (meetingtypedomain.MeetingType, error)
}

type availabilityProvider interface {
	GetAvailability(context.Context, string) (availabilitydomain.Availability, error)
}

type Service struct {
	meetingTypes meetingTypeReader
	availability availabilityProvider
	bookings     ports.BookingRepository
}

func NewService(
	meetingTypes meetingTypeReader,
	availability availabilityProvider,
	bookings ports.BookingRepository,
) *Service {
	return &Service{
		meetingTypes: meetingTypes,
		availability: availability,
		bookings:     bookings,
	}
}

func (s *Service) CreateBooking(ctx context.Context, request bookingdomain.CreateRequest) (bookingdomain.Appointment, error) {
	request.Name = strings.TrimSpace(request.Name)
	fields := map[string]string{}

	if strings.TrimSpace(request.MeetingTypeID) == "" {
		fields["meetingTypeId"] = "Выберите тип встречи."
	}
	if !validName(request.Name) {
		fields["name"] = "Укажите имя буквами (до 30 символов)."
	}
	if !validEmail(request.Email) {
		fields["email"] = "Укажите корректный email (до 50 символов)."
	}
	if request.StartsAt.IsZero() {
		fields["startsAt"] = "Выберите время встречи."
	}
	if len(fields) > 0 {
		return bookingdomain.Appointment{}, bookingdomain.ValidationError{Fields: fields}
	}

	meetingType, err := s.meetingTypes.Get(ctx, request.MeetingTypeID)
	if err != nil {
		return bookingdomain.Appointment{}, err
	}
	if meetingType.DurationMinutes <= 0 {
		return bookingdomain.Appointment{}, bookingdomain.ErrSlotUnavailable
	}

	availability, err := s.availability.GetAvailability(ctx, meetingType.ID)
	if err != nil {
		return bookingdomain.Appointment{}, err
	}
	var selectedSlot *availabilitydomain.Slot
	for _, date := range availability.Dates {
		for _, slot := range date.Slots {
			if slot.StartsAt.Equal(request.StartsAt) {
				selected := slot
				selectedSlot = &selected
				break
			}
		}
	}
	if selectedSlot == nil {
		return bookingdomain.Appointment{}, bookingdomain.ErrSlotUnavailable
	}

	appointment := bookingdomain.Appointment{
		Interval:        selectedSlot.Interval,
		MeetingTypeID:   meetingType.ID,
		MeetingTypeName: meetingType.Name,
		Name:            request.Name,
		Email:           request.Email,
	}
	if err := s.bookings.CreateIfAvailable(ctx, appointment); err != nil {
		return bookingdomain.Appointment{}, err
	}
	return appointment, nil
}

func (s *Service) ListUpcomingBookings(ctx context.Context, now time.Time) ([]bookingdomain.Appointment, error) {
	bookings, err := s.bookings.ListBookings(ctx)
	if err != nil {
		return nil, err
	}

	upcoming := make([]bookingdomain.Appointment, 0, len(bookings))
	for _, appointment := range bookings {
		if appointment.EndsAt.After(now) {
			upcoming = append(upcoming, appointment)
		}
	}
	sort.SliceStable(upcoming, func(left, right int) bool {
		return upcoming[left].StartsAt.Before(upcoming[right].StartsAt)
	})
	return upcoming, nil
}

func validName(name string) bool {
	if name == "" || utf8.RuneCountInString(name) > 30 {
		return false
	}
	previousWasSeparator := true
	for _, char := range name {
		if unicode.IsLetter(char) {
			previousWasSeparator = false
			continue
		}
		if (char == ' ' || char == '-' || char == '\'' || char == '’') && !previousWasSeparator {
			previousWasSeparator = true
			continue
		}
		return false
	}
	return !previousWasSeparator
}

func validEmail(email string) bool {
	if email == "" || utf8.RuneCountInString(email) > 50 {
		return false
	}
	address, err := mail.ParseAddress(email)
	return err == nil && address.Address == email
}
