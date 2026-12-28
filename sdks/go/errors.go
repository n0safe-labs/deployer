package runtime

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
)

// ErrorKind classifies a RuntimeError.
type ErrorKind string

const (
	// KindHTTP is an HTTP refusal, malformed response, or mid-stream SSE error.
	KindHTTP ErrorKind = "http"
	// KindNetwork is a Unix socket, dial, or stream-read failure.
	KindNetwork ErrorKind = "network"
	// KindTimeout is an SDK header deadline or caller context deadline failure.
	KindTimeout ErrorKind = "timeout"
	// KindAborted is a closed client or a canceled caller context.
	KindAborted ErrorKind = "aborted"
	// KindProtocol is a protocol version mismatch or invalid request setup.
	KindProtocol ErrorKind = "protocol"
	// KindPlatformAbsent means the app is not running on Deployer or has no token.
	KindPlatformAbsent ErrorKind = "platform-absent"
)

// RuntimeError is the single error type returned by the SDK. Message is always
// redacted; the SDK retains no raw upstream cause.
type RuntimeError struct {
	// Kind classifies the failure.
	Kind ErrorKind
	// Message is the redacted, human-readable error text.
	Message string
	// Status is the HTTP status when known, and 200 for mid-stream SSE errors
	// because response headers were already sent.
	Status int
	// Code is the runtime error code when the server supplied one.
	Code string
	// Details is the redacted decoded "data" member of an error body, if any.
	Details any
	// ORPCCode is data.orpcCode when present.
	ORPCCode string
	// RequestID is the request correlation id from the body or response header.
	RequestID string
	// Retryable advises whether the same call may reasonably be attempted again.
	Retryable bool
	// Errno is the platform errno name for network errors, when known.
	Errno string
	// SocketPath is the Unix socket path involved in a network or timeout error.
	SocketPath string
	// Timeout is the configured header deadline for SDK timeout errors.
	Timeout time.Duration
	// ExpectedVersion is the protocol major the SDK requires.
	ExpectedVersion string
	// ActualVersion is the declared protocol version, or "" when missing.
	ActualVersion string
	// EnvVar is the missing environment variable for platform-absent errors.
	EnvVar string
}

// Error returns the redacted error message.
func (e *RuntimeError) Error() string {
	return e.Message
}

func defaultRetryable(kind ErrorKind, status int) bool {
	if kind == KindNetwork {
		return true
	}
	if kind == KindTimeout || kind == KindAborted || kind == KindProtocol || kind == KindPlatformAbsent {
		return false
	}
	return status == 429 || (status >= 500 && status != 501)
}

var (
	bearerPattern       = regexp.MustCompile(`(?i)\b(Bearer|Basic)\s+[^\s,;]+`)
	headerSecretPattern = regexp.MustCompile(`(?i)\b(x-api-key|authorization)(["']?\s*[:=]\s*["']?)[^\s"',;}]+`)
)

func redactString(value, token string) string {
	if value == "" {
		return value
	}
	if token != "" {
		value = strings.ReplaceAll(value, token, "[REDACTED]")
	}
	value = bearerPattern.ReplaceAllString(value, "${1} [REDACTED]")
	value = headerSecretPattern.ReplaceAllString(value, "${1}${2}[REDACTED]")
	return value
}

func redactValue(value any, token string) any {
	switch typed := value.(type) {
	case string:
		return redactString(typed, token)
	case []any:
		out := make([]any, len(typed))
		for index, item := range typed {
			out[index] = redactValue(item, token)
		}
		return out
	case map[string]any:
		out := make(map[string]any, len(typed))
		for key, item := range typed {
			out[key] = redactValue(item, token)
		}
		return out
	default:
		return value
	}
}

func stringField(object map[string]any, key string) string {
	if object == nil {
		return ""
	}
	if value, ok := object[key].(string); ok {
		return value
	}
	return ""
}

func bodySnippet(body []byte, token string) string {
	text := strings.TrimSpace(string(body))
	if text == "" {
		return ""
	}
	text = strings.Join(strings.Fields(redactString(text, token)), " ")
	const maxRunes = 200
	runes := []rune(text)
	if len(runes) > maxRunes {
		return string(runes[:maxRunes]) + "..."
	}
	return text
}

func newHTTPError(status int, body []byte, headerRequestID, token string) *RuntimeError {
	var raw map[string]any
	decoded := json.Unmarshal(body, &raw) == nil && raw != nil
	var topCode, topMessage, topRequestID string
	var data any
	if decoded {
		topCode = stringField(raw, "code")
		topMessage = stringField(raw, "message")
		topRequestID = stringField(raw, "requestId")
		data = raw["data"]
	}
	dataMap, _ := data.(map[string]any)
	code := topCode
	if code == "" {
		code = stringField(dataMap, "code")
	}
	message := topMessage
	if message == "" {
		message = stringField(dataMap, "message")
	}
	requestID := topRequestID
	if requestID == "" {
		requestID = headerRequestID
	}

	rerr := &RuntimeError{
		Kind:      KindHTTP,
		Status:    status,
		Code:      redactString(code, token),
		ORPCCode:  redactString(stringField(dataMap, "orpcCode"), token),
		RequestID: redactString(requestID, token),
		Retryable: defaultRetryable(KindHTTP, status),
	}
	if data != nil {
		rerr.Details = redactValue(data, token)
	}

	codePart := ""
	if rerr.Code != "" {
		codePart = " (" + rerr.Code + ")"
	}
	detail := message
	if detail == "" {
		detail = bodySnippet(body, token)
	}
	if detail != "" {
		rerr.Message = redactString(fmt.Sprintf("The Deployer Runtime API answered %d%s: %s", status, codePart, detail), token)
	} else {
		rerr.Message = redactString(fmt.Sprintf("The Deployer Runtime API answered %d%s.", status, codePart), token)
	}
	return rerr
}

func newMalformedResponse(status int, requestID, token string) *RuntimeError {
	return &RuntimeError{
		Kind:      KindHTTP,
		Status:    status,
		Code:      "MALFORMED_RESPONSE",
		Message:   fmt.Sprintf("The Deployer Runtime API returned a response the SDK could not read (status %d).", status),
		RequestID: redactString(requestID, token),
		Retryable: false,
	}
}

func newProtocolError(actual, token string) *RuntimeError {
	actual = redactString(actual, token)
	expected := fmt.Sprintf("%d", ProtocolVersion)
	var message string
	if actual == "" {
		message = fmt.Sprintf("The Deployer Runtime API did not declare a protocol version; this SDK requires %s.", expected)
	} else {
		message = fmt.Sprintf("The Deployer Runtime API declared protocol %s; this SDK requires %s.", actual, expected)
	}
	return &RuntimeError{
		Kind:            KindProtocol,
		Message:         redactString(message, token),
		Retryable:       false,
		ExpectedVersion: expected,
		ActualVersion:   actual,
	}
}

func newPlatformAbsentError(envVar string) *RuntimeError {
	return &RuntimeError{
		Kind:      KindPlatformAbsent,
		Message:   fmt.Sprintf("This app is not running on Deployer: %s is not set; set %s to the value the runtime injects, or pass SocketPath/Token to NewClient.", envVar, envVar),
		Retryable: false,
		EnvVar:    envVar,
	}
}

func closedClientError() *RuntimeError {
	return &RuntimeError{
		Kind:      KindAborted,
		Message:   "The RuntimeClient is closed.",
		Retryable: false,
	}
}

func abortedRequestError() *RuntimeError {
	return &RuntimeError{
		Kind:      KindAborted,
		Message:   "The Deployer Runtime API request was aborted.",
		Retryable: false,
	}
}

func callerDeadlineError() *RuntimeError {
	return &RuntimeError{
		Kind:      KindTimeout,
		Message:   "The Deployer Runtime API request exceeded the caller's context deadline.",
		Retryable: false,
	}
}

func contextRuntimeError(ctx context.Context) *RuntimeError {
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return callerDeadlineError()
	}
	return abortedRequestError()
}

func newStreamError(payload, headerRequestID, token string) *RuntimeError {
	var raw map[string]any
	if err := json.Unmarshal([]byte(payload), &raw); err != nil || raw == nil {
		return newMalformedResponse(200, headerRequestID, token)
	}
	code := stringField(raw, "code")
	message := stringField(raw, "message")
	data := raw["data"]
	dataMap, _ := data.(map[string]any)
	if code == "" {
		code = stringField(dataMap, "code")
	}
	if message == "" {
		message = stringField(dataMap, "message")
	}
	requestID := stringField(raw, "requestId")
	if requestID == "" {
		requestID = headerRequestID
	}

	rerr := &RuntimeError{
		Kind:      KindHTTP,
		Status:    200,
		Code:      redactString(code, token),
		ORPCCode:  redactString(stringField(dataMap, "orpcCode"), token),
		RequestID: redactString(requestID, token),
		Retryable: false,
	}
	if data != nil {
		rerr.Details = redactValue(data, token)
	}
	codePart := ""
	if rerr.Code != "" {
		codePart = " (" + rerr.Code + ")"
	}
	if message != "" {
		rerr.Message = redactString(fmt.Sprintf("The Deployer Runtime API stream reported an error%s: %s", codePart, message), token)
	} else {
		rerr.Message = redactString(fmt.Sprintf("The Deployer Runtime API stream reported an error%s.", codePart), token)
	}
	return rerr
}
