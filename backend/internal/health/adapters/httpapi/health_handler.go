package httpapi

import (
	"net/http"

	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/apicontract"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/health/ports"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/httpresponse"
)

type HealthHandler struct {
	checker ports.HealthChecker
}

func NewHealthHandler(checker ports.HealthChecker) *HealthHandler {
	return &HealthHandler{checker: checker}
}

func (h *HealthHandler) GetHealth(w http.ResponseWriter, r *http.Request) {
	health := h.checker.Check(r.Context())
	httpresponse.WriteJSON(w, http.StatusOK, apicontract.HealthResponse{Status: apicontract.HealthResponseStatus(health.Status)})
}
