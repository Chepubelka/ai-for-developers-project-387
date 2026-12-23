package apicontract

import (
	"net/http"

	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/httpresponse"
)

func NewHandler(server ServerInterface) http.Handler {
	return HandlerWithOptions(server, StdHTTPServerOptions{
		ErrorHandlerFunc: func(w http.ResponseWriter, _ *http.Request, _ error) {
			httpresponse.WriteJSON(w, http.StatusBadRequest, ErrorResponse{Message: "Укажите тип встречи."})
		},
	})
}

func FieldError(fields map[string]string, name string) *string {
	if message, ok := fields[name]; ok {
		return &message
	}
	return nil
}
