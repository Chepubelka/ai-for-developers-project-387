package calendar

import "time"

// Interval is a half-open time range: its start is inclusive and its end is exclusive.
type Interval struct {
	StartsAt time.Time
	EndsAt   time.Time
}

func (i Interval) Overlaps(other Interval) bool {
	return i.StartsAt.Before(other.EndsAt) && other.StartsAt.Before(i.EndsAt)
}
