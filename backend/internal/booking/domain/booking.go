package domain

import (
	"errors"
	"fmt"
	"time"

	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/calendar"
)

var (
	ErrSlotUnavailable = errors.New("slot is unavailable")
	ErrInvalidBooking  = errors.New("booking is invalid")
)

type Appointment struct {
	calendar.Interval
	MeetingTypeID   string
	MeetingTypeName string
	Name            string
	Email           string
}

type CreateRequest struct {
	MeetingTypeID string
	StartsAt      time.Time
	Name          string
	Email         string
}

type ValidationError struct {
	Fields map[string]string
}

func (e ValidationError) Error() string {
	return fmt.Sprintf("%s: %v", ErrInvalidBooking, e.Fields)
}

func (e ValidationError) Is(target error) bool {
	return target == ErrInvalidBooking
}
