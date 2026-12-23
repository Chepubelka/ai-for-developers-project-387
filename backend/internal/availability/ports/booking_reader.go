package ports

import (
	"context"

	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/calendar"
)

type BookingReader interface {
	List(context.Context) ([]calendar.Interval, error)
}
