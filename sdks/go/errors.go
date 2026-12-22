// Package runtimesdk is the standard-library Go client for the Deployer
// Runtime API v1 served by the local node agent over a Unix socket.
package runtimesdk

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
)

const (
	// ProtocolVersion is the runtime protocol major this SDK speaks.
	ProtocolVersion = 1
	// DefaultSocketPath is the node agent's mounted Unix socket.
	DefaultSocketPath = "/run/deployer-runtime/runtime.sock"
	// DefaultTokenFile is the token file fallback when neither Options.TokenFile nor DEPLOYER_RUNTIME_TOKEN_FILE is set.
	DefaultTokenFile = "/run/deployer-runtime-token/token"
)

// StatusByCode maps every canonical runtime error code to its default status.
var StatusByCode = map[string]int{
	"INVALID_ARGUMENT":     400,
	"UNAUTHENTICATED":      401,
	"PERMISSION_DENIED":    403,
	"NOT_FOUND":            404,
	"CONFLICT":             409,
	"FAILED_PRECONDITION":  412,
	"RESOURCE_EXHAUSTED":   429,
	"UNAVAILABLE":          503,
	"DEADLINE_EXCEEDED":    504,
	"INTERNAL":             500,
	"ABORTED":              408,
}

var canonicalCodeAliases = map[string]string{
	"FORBIDDEN":             "PERMISSION_DENIED",
	"UNAUTHORIZED":          "UNAUTHENTICATED",
	"BAD_REQUEST":           "INVALID_ARGUMENT",
	"PAYLOAD_TOO_LARGE":     "RESOURCE_EXHAUSTED",
	"INTERNAL_SERVER_ERROR": "INTERNAL",
}

func canonicalCode(code string) string {
	if canonical, ok := canonicalCodeAliases[code]; ok {
		return canonical
	}
	return code
}

// Error is the canonical SDK failure. HTTP refusals populate Code, Status,
// Reason, Details and Message from the wire; transport failures name Errno and
// SocketPath; absent platform configuration uses Code "UNAVAILABLE" with
// Reason "missing-socket" or "missing-token".
type Error struct {
	Message    string
	Code       string
	Status     int
	Reason     string
	Details    any
	RequestID  string
	Retryable  bool
	Errno      string
	SocketPath string
	Body       []byte
}

func (e *Error) Error() string {
	if e == nil {
		return ""
	}
	return e.Message
}

// ParseHTTPError builds a canonical error from a non-2xx HTTP answer. The
// workload token, when supplied, is redacted from messages and details.
func ParseHTTPError(status int, header http.Header, body []byte, token string) *Error {
	parsed := parseMaybeJSON(body)
	records := make([]map[string]any, 0, 2)
	var current any = parsed
	for depth := 0; depth < 4; depth++ {
		record, ok := current.(map[string]any)
		if !ok {
			break
		}
		records = append(records, record)
		if nested, ok := record["json"].(map[string]any); ok && record["code"] == nil {
			records = append([]map[string]any{nested}, records...)
			current = nested
			continue
		}
		if nested, ok := record["data"].(map[string]any); ok {
			current = nested
			continue
		}
		break
	}
	firstString := func(key string) string {
		for _, record := range records {
			if value, ok := record[key].(string); ok && value != "" {
				return value
			}
		}
		return ""
	}
	firstValue := func(key string) any {
		for _, record := range records {
			if value, ok := record[key]; ok && value != nil {
				return value
			}
		}
		return nil
	}
	rawCode := firstString("code")
	code := ""
	if rawCode != "" {
		code = canonicalCode(rawCode)
	}
	message := firstString("message")
	if message == "" {
		message = fmt.Sprintf("Runtime API answered %d", status)
	}
	reason := firstString("reason")
	details := redactValue(firstValue("details"), token)
	requestID := firstString("requestId")
	if requestID == "" {
		requestID = header.Get("x-request-id")
	}
	retryable := status == http.StatusTooManyRequests || (status >= 500 && status != 501 && status != 505)
	if override, ok := firstValue("retryable").(bool); ok {
		retryable = override
	}
	label := ""
	if code != "" {
		label = " (" + code + ")"
	}
	redactedMessage := redactString(fmt.Sprintf("Runtime API answered %d%s: %s", status, label, message), token)
	return &Error{
		Message:    redactedMessage,
		Code:       code,
		Status:     status,
		Reason:     reason,
		Details:    details,
		RequestID:  requestID,
		Retryable:  retryable,
		Body:       redactBytes(body, token),
	}
}

func parseMaybeJSON(body []byte) any {
	if len(body) == 0 {
		return nil
	}
	var parsed any
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil
	}
	return parsed
}

func redactString(value, token string) string {
	if token == "" {
		return value
	}
	return strings.ReplaceAll(value, token, "[REDACTED]")
}

func redactValue(value any, token string) any {
	if token == "" || value == nil {
		return value
	}
	switch typed := value.(type) {
	case string:
		return redactString(typed, token)
	case []any:
		result := make([]any, len(typed))
		for index, item := range typed {
			result[index] = redactValue(item, token)
		}
		return result
	case map[string]any:
		result := make(map[string]any, len(typed))
		for key, item := range typed {
			result[key] = redactValue(item, token)
		}
		return result
	default:
		return value
	}
}

func redactBytes(body []byte, token string) []byte {
	if token == "" || len(body) == 0 {
		return body
	}
	parsed := parseMaybeJSON(body)
	if parsed == nil {
		return []byte(redactString(string(body), token))
	}
	encoded, err := json.Marshal(redactValue(parsed, token))
	if err != nil {
		return body
	}
	return encoded
}
