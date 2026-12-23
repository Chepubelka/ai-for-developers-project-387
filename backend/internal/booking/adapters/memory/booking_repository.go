package memory

import (
	"context"
	"sync"

	bookingdomain "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/booking/domain"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/calendar"
)

type BookingRepository struct {
	mu           sync.RWMutex
	appointments []bookingdomain.Appointment
}

func NewBookingRepository() *BookingRepository {
	return &BookingRepository{appointments: []bookingdomain.Appointment{}}
}

func (r *BookingRepository) List(ctx context.Context) ([]calendar.Interval, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	r.mu.RLock()
	defer r.mu.RUnlock()
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	bookings := make([]calendar.Interval, 0, len(r.appointments))
	for _, appointment := range r.appointments {
		bookings = append(bookings, calendar.Interval{
			StartsAt: appointment.StartsAt,
			EndsAt:   appointment.EndsAt,
		})
	}
	return bookings, nil
}

func (r *BookingRepository) CreateIfAvailable(ctx context.Context, appointment bookingdomain.Appointment) error {
	if err := ctx.Err(); err != nil {
		return err
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}

	for _, existing := range r.appointments {
		if appointment.Overlaps(existing.Interval) {
			return bookingdomain.ErrSlotUnavailable
		}
	}
	r.appointments = append(r.appointments, appointment)
	return nil
}

func (r *BookingRepository) ListBookings(ctx context.Context) ([]bookingdomain.Appointment, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	r.mu.RLock()
	defer r.mu.RUnlock()
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	appointments := make([]bookingdomain.Appointment, len(r.appointments))
	copy(appointments, r.appointments)
	return appointments, nil
}
