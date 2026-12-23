package ports

import (
	"context"

	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/health/domain"
)

type HealthChecker interface {
	Check(context.Context) domain.Health
}
