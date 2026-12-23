package domain

const StatusOK = "ok"

type Health struct {
	Status string
}

func NewHealth() Health {
	return Health{Status: StatusOK}
}
