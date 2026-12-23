package application

import (
	"context"

	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/health/domain"
)

type HealthService struct{}

func NewHealthService() *HealthService {
	return &HealthService{}
}

func (s *HealthService) Check(context.Context) domain.Health {
	return domain.NewHealth()
}
