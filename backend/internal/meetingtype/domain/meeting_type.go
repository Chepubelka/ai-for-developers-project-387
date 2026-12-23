package domain

import (
	"strings"
	"unicode/utf8"
)

type MeetingType struct {
	ID              string
	Name            string
	Description     string
	DurationMinutes int
}

type ValidationError struct {
	Fields map[string]string
}

func (e ValidationError) Error() string {
	return "meeting type is invalid"
}

func NewMeetingType(id, name, description string, durationMinutes int) (MeetingType, error) {
	fields := make(map[string]string)

	if !validID(id) {
		fields["id"] = "Используйте slug длиной 1–64 символа: строчные латинские буквы и цифры, разделённые дефисами."
	}

	name = strings.TrimSpace(name)
	if length := utf8.RuneCountInString(name); length < 1 || length > 100 {
		fields["name"] = "Введите название длиной от 1 до 100 символов."
	}

	if utf8.RuneCountInString(description) > 500 {
		fields["description"] = "Описание должно содержать не более 500 символов."
	}

	if durationMinutes < 15 || durationMinutes > 480 {
		fields["durationMinutes"] = "Длительность должна быть от 15 до 480 минут."
	}

	if len(fields) > 0 {
		return MeetingType{}, ValidationError{Fields: fields}
	}

	return MeetingType{
		ID:              id,
		Name:            name,
		Description:     description,
		DurationMinutes: durationMinutes,
	}, nil
}

func validID(id string) bool {
	if length := len(id); length < 1 || length > 64 {
		return false
	}

	previousWasHyphen := true
	for _, character := range id {
		if character == '-' {
			if previousWasHyphen {
				return false
			}
			previousWasHyphen = true
			continue
		}
		if (character < 'a' || character > 'z') && (character < '0' || character > '9') {
			return false
		}
		previousWasHyphen = false
	}

	return !previousWasHyphen
}
