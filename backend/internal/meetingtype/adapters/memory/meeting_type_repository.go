package memory

import (
	"context"
	"sort"
	"sync"

	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/domain"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/ports"
)

type MeetingTypeRepository struct {
	mu           sync.RWMutex
	meetingTypes map[string]domain.MeetingType
}

func NewMeetingTypeRepository() *MeetingTypeRepository {
	return &MeetingTypeRepository{meetingTypes: make(map[string]domain.MeetingType)}
}

func (r *MeetingTypeRepository) Create(ctx context.Context, meetingType domain.MeetingType) error {
	if err := ctx.Err(); err != nil {
		return err
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	if _, exists := r.meetingTypes[meetingType.ID]; exists {
		return ports.ErrMeetingTypeAlreadyExists
	}

	r.meetingTypes[meetingType.ID] = meetingType
	return nil
}

func (r *MeetingTypeRepository) Get(ctx context.Context, id string) (domain.MeetingType, error) {
	if err := ctx.Err(); err != nil {
		return domain.MeetingType{}, err
	}

	r.mu.RLock()
	defer r.mu.RUnlock()

	meetingType, exists := r.meetingTypes[id]
	if !exists {
		return domain.MeetingType{}, ports.ErrMeetingTypeNotFound
	}
	return meetingType, nil
}

func (r *MeetingTypeRepository) List(ctx context.Context) ([]domain.MeetingType, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	r.mu.RLock()
	defer r.mu.RUnlock()

	meetingTypes := make([]domain.MeetingType, 0, len(r.meetingTypes))
	for _, meetingType := range r.meetingTypes {
		meetingTypes = append(meetingTypes, meetingType)
	}
	sort.Slice(meetingTypes, func(i, j int) bool {
		return meetingTypes[i].ID < meetingTypes[j].ID
	})
	return meetingTypes, nil
}
