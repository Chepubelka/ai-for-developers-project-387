package calendar

import (
	"testing"
	"time"
)

func TestIntervalOverlapTreatsTouchingRangesAsAdjacent(t *testing.T) {
	t.Parallel()

	start := time.Date(2026, time.December, 23, 9, 0, 0, 0, time.UTC)
	first := Interval{StartsAt: start, EndsAt: start.Add(time.Hour)}
	adjacent := Interval{StartsAt: first.EndsAt, EndsAt: first.EndsAt.Add(time.Hour)}
	overlapping := Interval{StartsAt: start.Add(30 * time.Minute), EndsAt: start.Add(90 * time.Minute)}

	if first.Overlaps(adjacent) || adjacent.Overlaps(first) {
		t.Error("intervals that only touch must not overlap")
	}
	if !first.Overlaps(overlapping) || !overlapping.Overlaps(first) {
		t.Error("intersecting intervals must overlap in either direction")
	}
}
