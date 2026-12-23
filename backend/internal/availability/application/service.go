package application

import (
	"context"
	"errors"
	"time"

	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/availability/domain"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/availability/ports"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/calendar"
	meetingtypedomain "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/domain"
)

var ErrInvalidMeetingType = errors.New("meeting type is invalid")

type meetingTypeReader interface {
	Get(context.Context, string) (meetingtypedomain.MeetingType, error)
}

type Service struct {
	meetingTypes meetingTypeReader
	bookings     ports.BookingReader
	now          func() time.Time
	location     *time.Location
}

func NewService(
	meetingTypes meetingTypeReader,
	bookings ports.BookingReader,
	now func() time.Time,
) (*Service, error) {
	location, err := time.LoadLocation(domain.TimeZone)
	if err != nil {
		return nil, err
	}
	if now == nil {
		now = time.Now
	}
	return &Service{
		meetingTypes: meetingTypes,
		bookings:     bookings,
		now:          now,
		location:     location,
	}, nil
}

func (s *Service) GetAvailability(ctx context.Context, meetingTypeID string) (domain.Availability, error) {
	meetingType, err := s.meetingTypes.Get(ctx, meetingTypeID)
	if err != nil {
		return domain.Availability{}, err
	}
	if meetingType.DurationMinutes <= 0 {
		return domain.Availability{}, ErrInvalidMeetingType
	}

	bookings, err := s.bookings.List(ctx)
	if err != nil {
		return domain.Availability{}, err
	}

	now := s.now().In(s.location)
	tomorrow := time.Date(now.Year(), now.Month(), now.Day()+1, 0, 0, 0, 0, s.location)
	availability := domain.Availability{
		TimeZone: domain.TimeZone,
		Dates:    make([]domain.DateAvailability, 0, 14),
	}

	for dayOffset := 0; dayOffset < 14; dayOffset++ {
		date := tomorrow.AddDate(0, 0, dayOffset)
		day := domain.DateAvailability{
			Date:  date,
			Slots: []domain.Slot{},
		}
		if date.Weekday() >= time.Monday && date.Weekday() <= time.Friday {
			for minuteOfDay := 9 * 60; minuteOfDay+meetingType.DurationMinutes <= 17*60; minuteOfDay += 30 {
				startsAt := time.Date(
					date.Year(),
					date.Month(),
					date.Day(),
					minuteOfDay/60,
					minuteOfDay%60,
					0,
					0,
					s.location,
				)
				endsAt := startsAt.Add(time.Duration(meetingType.DurationMinutes) * time.Minute)
				slot := domain.Slot{Interval: calendar.Interval{StartsAt: startsAt, EndsAt: endsAt}}
				if overlapsBooking(slot, bookings) {
					continue
				}
				day.Slots = append(day.Slots, slot)
			}
		}
		availability.Dates = append(availability.Dates, day)
	}
	return availability, nil
}

func overlapsBooking(slot domain.Slot, bookings []calendar.Interval) bool {
	for _, booking := range bookings {
		if slot.Overlaps(booking) {
			return true
		}
	}
	return false
}
