package ports

import (
	"context"
	"errors"

	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/domain"
)

var ErrMeetingTypeAlreadyExists = errors.New("meeting type already exists")
var ErrMeetingTypeNotFound = errors.New("meeting type not found")

type MeetingTypeRepository interface {
	Create(context.Context, domain.MeetingType) error
	Get(context.Context, string) (domain.MeetingType, error)
	List(context.Context) ([]domain.MeetingType, error)
}
