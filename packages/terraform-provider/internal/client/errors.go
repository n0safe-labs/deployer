package client

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
)

// APIError is a normalized non-2xx response from the Deployer BFF.
//
// Its message never contains the provider token: the response body is redacted
// before it is stored, and request headers are never copied into the error.
type APIError struct {
	Method    string
	Path      string
	Status    int
	Code      string
	Message   string
	Details   string
	Retryable bool
}

func (e *APIError) Error() string {
	status := http.StatusText(e.Status)
	if status == "" {
		status = "HTTP error"
	}
	prefix := fmt.Sprintf("Deployer API %s %s returned %d %s", e.Method, e.Path, e.Status, status)
	if e.Code != "" {
		prefix += " (" + e.Code + ")"
	}
	switch {
	case e.Message != "" && e.Details != "":
		return prefix + ": " + e.Message + " — " + e.Details
	case e.Message != "":
		return prefix + ": " + e.Message
	case e.Details != "":
		return prefix + ": " + e.Details
	default:
		return prefix
	}
}

// IsNotFound reports whether err is a 404-shaped response.
func IsNotFound(err error) bool {
	var apiErr *APIError
	if !errors.As(err, &apiErr) {
		return false
	}
	return apiErr.Status == http.StatusNotFound || strings.EqualFold(apiErr.Code, "NOT_FOUND")
}

// IsConflict reports whether err is a conflict, which is how the API refuses a
// state transition (for example cancelling a release that already finished).
func IsConflict(err error) bool {
	var apiErr *APIError
	if !errors.As(err, &apiErr) {
		return false
	}
	return apiErr.Status == http.StatusConflict || strings.EqualFold(apiErr.Code, "CONFLICT")
}

// InvalidResponseError means a 2xx response did not match the published shape.
type InvalidResponseError struct {
	Message string
	Body    string
}

func (e *InvalidResponseError) Error() string {
	if e.Body == "" {
		return e.Message
	}
	return e.Message + " — " + e.Body
}

// TimeoutError is the provider's own request deadline.
type TimeoutError struct {
	Timeout time.Duration
}

func (e *TimeoutError) Error() string {
	if e.Timeout > 0 {
		return fmt.Sprintf("Deployer API request timed out after %s", e.Timeout)
	}
	return "Deployer API request timed out"
}

// CanceledError means the Terraform operation was cancelled.
type CanceledError struct{}

func (e *CanceledError) Error() string {
	return "Deployer API request was cancelled"
}

// NetworkError is a transport failure that is not a deadline or cancellation.
type NetworkError struct {
	Message string
}

func (e *NetworkError) Error() string {
	return "Deployer API request failed: " + e.Message
}

func newAPIError(method, path string, status int, body []byte, token string) *APIError {
	apiErr := &APIError{
		Method:    method,
		Path:      path,
		Status:    status,
		Retryable: status == http.StatusTooManyRequests || (status >= 500 && status != http.StatusNotImplemented),
	}

	var payload struct {
		Defined bool   `json:"defined"`
		Code    string `json:"code"`
		Message string `json:"message"`
		Data    struct {
			StatusCode int    `json:"statusCode"`
			Code       string `json:"code"`
			Message    string `json:"message"`
			ORPCCode   string `json:"orpcCode"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &payload); err == nil {
		apiErr.Code = firstNonEmpty(payload.Data.Code, payload.Code, payload.Data.ORPCCode)
		apiErr.Message = redact(firstNonEmpty(payload.Data.Message, payload.Message), token)
	}

	detail := redact(string(body), token)
	if apiErr.Message == "" {
		apiErr.Message = truncateDetail(detail)
	} else if strings.TrimSpace(detail) != "" && !strings.Contains(detail, apiErr.Message) {
		apiErr.Details = truncateDetail(detail)
	}

	// A plain-text 401 from a Nest guard carries no JSON shape. The status is
	// still the useful fact; the body is kept only when it adds something.
	if apiErr.Message == "" {
		apiErr.Message = http.StatusText(status)
	}
	return apiErr
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}
