package main

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/apicontract"
	availabilityhttpapi "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/availability/adapters/httpapi"
	availabilityapplication "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/availability/application"
	bookinghttpapi "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/booking/adapters/httpapi"
	bookingmemory "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/booking/adapters/memory"
	bookingapplication "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/booking/application"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/health/adapters/httpapi"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/health/application"
	meetingtypehttpapi "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/adapters/httpapi"
	"github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/adapters/memory"
	meetingtypeapplication "github.com/Chepubelka/ai-for-developers-project-386/backend/internal/meetingtype/application"
)

type apiServer struct {
	*availabilityhttpapi.AvailabilityHandler
	*bookinghttpapi.BookingHandler
	*httpapi.HealthHandler
	*meetingtypehttpapi.MeetingTypeHandler
}

func main() {
	if err := run(); err != nil {
		slog.Error("API server stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	address := os.Getenv("API_ADDR")
	if address == "" {
		address = "127.0.0.1:8080"
	}
	if port := os.Getenv("PORT"); port != "" {
		address = net.JoinHostPort("0.0.0.0", port)
	}

	meetingTypeService := meetingtypeapplication.NewService(memory.NewMeetingTypeRepository())
	bookingRepository := bookingmemory.NewBookingRepository()
	availabilityService, err := availabilityapplication.NewService(
		meetingTypeService,
		bookingRepository,
		time.Now,
	)
	if err != nil {
		return err
	}
	bookingService := bookingapplication.NewService(meetingTypeService, availabilityService, bookingRepository)

	api := apicontract.NewHandler(apiServer{
		AvailabilityHandler: availabilityhttpapi.NewAvailabilityHandler(availabilityService),
		BookingHandler:      bookinghttpapi.NewBookingHandler(bookingService),
		HealthHandler:       httpapi.NewHealthHandler(application.NewHealthService()),
		MeetingTypeHandler:  meetingtypehttpapi.NewMeetingTypeHandler(meetingTypeService),
	})
	mux := http.NewServeMux()
	mux.Handle("/api/", api)
	mux.Handle("/health", api)
	if webDir := os.Getenv("WEB_DIST_DIR"); webDir != "" {
		mux.Handle("/", http.FileServer(http.Dir(webDir)))

		serveIndex := func(w http.ResponseWriter, r *http.Request) {
			http.ServeFile(w, r, filepath.Join(webDir, "index.html"))
		}
		mux.HandleFunc("GET /admin", serveIndex)
		mux.HandleFunc("GET /admin/{$}", serveIndex)
		mux.HandleFunc("GET /booking", serveIndex)
		mux.HandleFunc("GET /booking/{$}", serveIndex)
	}

	server := &http.Server{
		Addr:              address,
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}

	serverErrors := make(chan error, 1)
	go func() {
		serverErrors <- server.ListenAndServe()
	}()

	shutdownContext, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	select {
	case err := <-serverErrors:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}

		return err
	case <-shutdownContext.Done():
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()

		if err := server.Shutdown(ctx); err != nil {
			return err
		}

		err := <-serverErrors
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}

		return err
	}
}
