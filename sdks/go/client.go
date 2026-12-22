package runtimesdk

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"
)

// Options configures a Client. Zero values fall back to the platform
// environment and defaults.
type Options struct {
	SocketPath           string
	Token                string
	TokenFile            string
	Timeout              time.Duration
	DisableAutoNegotiate bool
	// Env overrides os.Getenv when non-nil (useful in tests).
	Env map[string]string
}

// Client is a Runtime API v1 client bound to one Unix socket and workload token.
type Client struct {
	socketPath      string
	socketConfigured bool
	explicitToken    string
	environmentToken string
	tokenFile        string
	timeout          time.Duration
	autoNegotiate   bool
	env             map[string]string

	mu     sync.Mutex
	closed bool
	info   *Info
}

// New returns a client; it never dials and never panics when the platform is
// absent. Missing prerequisites are reported by IsAvailable and the first call.
func New(options Options) *Client {
	getenv := func(key string) string {
		if options.Env != nil {
			return options.Env[key]
		}
		return os.Getenv(key)
	}
	trimmed := func(value string) string { return strings.TrimSpace(value) }
	configuredSocket := trimmed(options.SocketPath)
	if configuredSocket == "" {
		configuredSocket = trimmed(getenv("DEPLOYER_RUNTIME_SOCKET"))
	}
	socketPath := configuredSocket
	if socketPath == "" {
		socketPath = DefaultSocketPath
	}
	explicitToken := trimmed(options.Token)
	environmentToken := trimmed(getenv("DEPLOYER_RUNTIME_TOKEN"))
	tokenFile := trimmed(options.TokenFile)
	if tokenFile == "" {
		tokenFile = trimmed(getenv("DEPLOYER_RUNTIME_TOKEN_FILE"))
	}
	if tokenFile == "" {
		tokenFile = DefaultTokenFile
	}
	timeout := options.Timeout
	if timeout == 0 {
		timeout = 30 * time.Second
	}
	return &Client{
		socketPath:       socketPath,
		socketConfigured: configuredSocket != "",
		explicitToken:    explicitToken,
		environmentToken: environmentToken,
		tokenFile:        tokenFile,
		timeout:          timeout,
		autoNegotiate:    !options.DisableAutoNegotiate,
		env:              options.Env,
	}
}

// SocketPath returns the configured socket path.
func (c *Client) SocketPath() string { return c.socketPath }

// Timeout returns the default unary timeout.
func (c *Client) Timeout() time.Duration { return c.timeout }

// Close marks the client closed. Connections are per-call so there is nothing
// else to release.
func (c *Client) Close() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.closed = true
}

func (c *Client) currentToken() string {
	if c.explicitToken != "" {
		return c.explicitToken
	}
	if token := readTokenFile(c.tokenFile); token != "" {
		return token
	}
	return c.environmentToken
}

// IsAvailable is the synchronous, no-network hint: configured socket, live
// Unix socket, resolvable token and not closed.
func (c *Client) IsAvailable() bool {
	c.mu.Lock()
	closed := c.closed
	c.mu.Unlock()
	if closed || !c.socketConfigured {
		return false
	}
	if !isUnixSocket(c.socketPath) {
		return false
	}
	return c.currentToken() != ""
}

func (c *Client) ensureReady() (string, *Error) {
	c.mu.Lock()
	closed := c.closed
	c.mu.Unlock()
	if closed {
		return "", &Error{
			Message:    "The runtime client is closed.",
			Code:       "UNAVAILABLE",
			Reason:     "closed",
			SocketPath: c.socketPath,
		}
	}
	if !c.socketConfigured {
		return "", &Error{
			Message:    "DEPLOYER_RUNTIME_SOCKET is not set and no SocketPath option was provided.",
			Code:       "UNAVAILABLE",
			Reason:     "missing-socket",
			SocketPath: c.socketPath,
		}
	}
	if !isUnixSocket(c.socketPath) {
		return "", &Error{
			Message:    fmt.Sprintf("Runtime socket %s does not exist or is not a Unix socket.", c.socketPath),
			Code:       "UNAVAILABLE",
			Reason:     "missing-socket",
			SocketPath: c.socketPath,
		}
	}
	token := c.currentToken()
	if token == "" {
		return "", &Error{
			Message:    fmt.Sprintf("No workload token: set DEPLOYER_RUNTIME_TOKEN, pass Token, or mount %s.", c.tokenFile),
			Code:       "UNAVAILABLE",
			Reason:     "missing-token",
			SocketPath: c.socketPath,
		}
	}
	return token, nil
}

// CallOptions are per-call controls for Call.
type CallOptions struct {
	Query          url.Values
	Body           any
	Headers        map[string]string
	Timeout        time.Duration
	IdempotencyKey string
	SubjectID      string
	Traceparent    string
	LastEventID    string
}

func normalizePath(path string) string {
	if strings.HasPrefix(path, "/api/") {
		return path
	}
	if strings.HasPrefix(path, "/v1/") {
		return "/api" + path
	}
	return path
}

func buildPath(path string, query url.Values) string {
	target := normalizePath(path)
	if len(query) > 0 {
		encoded := query.Encode()
		if encoded != "" {
			if strings.Contains(target, "?") {
				target += "&" + encoded
			} else {
				target += "?" + encoded
			}
		}
	}
	return target
}

func (c *Client) authHeaders(token string) map[string]string {
	return map[string]string{
		"authorization":               "Bearer " + token,
		"x-deployer-runtime-version":  fmt.Sprintf("%d", ProtocolVersion),
		"accept":                      "application/json",
	}
}

// Call performs one authenticated runtime procedure call. It returns the raw
// JSON body (nil for 204). Non-2xx answers return *Error with canonical fields.
func (c *Client) Call(ctx context.Context, method, path string, opts CallOptions) (json.RawMessage, error) {
	token, readyErr := c.ensureReady()
	if readyErr != nil {
		return nil, readyErr
	}
	var payload []byte
	if opts.Body != nil {
		switch typed := opts.Body.(type) {
		case []byte:
			payload = typed
		default:
			encoded, err := json.Marshal(opts.Body)
			if err != nil {
				return nil, &Error{
					Message:    "Cannot encode request body as JSON: " + err.Error(),
					Code:       "INVALID_ARGUMENT",
					Reason:     "invalid-body",
					SocketPath: c.socketPath,
				}
			}
			payload = encoded
		}
	}
	headers := c.authHeaders(token)
	for key, value := range opts.Headers {
		headers[strings.ToLower(key)] = value
	}
	if payload != nil {
		headers["content-type"] = "application/json"
	}
	if opts.IdempotencyKey != "" {
		headers["idempotency-key"] = opts.IdempotencyKey
	}
	if opts.SubjectID != "" {
		headers["x-deployer-subject-id"] = opts.SubjectID
	}
	if opts.Traceparent != "" {
		headers["traceparent"] = opts.Traceparent
	}
	if opts.LastEventID != "" {
		headers["last-event-id"] = opts.LastEventID
	}
	timeout := opts.Timeout
	if timeout == 0 {
		timeout = c.timeout
	}
	response, transportErr := rawRequest(
		ctx,
		c.socketPath,
		strings.ToUpper(method),
		buildPath(path, opts.Query),
		headers,
		payload,
		timeout,
	)
	if transportErr != nil {
		return nil, transportErr
	}
	if response.Status < 200 || response.Status >= 300 {
		return nil, ParseHTTPError(response.Status, response.Headers, response.Body, token)
	}
	if response.Status == http.StatusNoContent || len(response.Body) == 0 {
		return nil, nil
	}
	if !json.Valid(response.Body) {
		return nil, &Error{
			Message:    fmt.Sprintf("Runtime API answered %d with invalid JSON", response.Status),
			Code:       "MALFORMED_RESPONSE",
			Status:     response.Status,
			Reason:     "invalid-json",
			SocketPath: c.socketPath,
		}
	}
	return json.RawMessage(response.Body), nil
}

// Info is the GET /api/v1/meta document.
type Info struct {
	ProtocolVersion    int      `json:"protocolVersion"`
	MinProtocolVersion int      `json:"minProtocolVersion"`
	MaxProtocolVersion int      `json:"maxProtocolVersion"`
	Features           []string `json:"features"`
}

// Whoami is the GET /api/v1/meta/whoami document.
type Whoami struct {
	WorkloadID   string   `json:"workloadId"`
	ServiceID    string   `json:"serviceId"`
	DeploymentID string   `json:"deploymentId"`
	ProjectID    string   `json:"projectId"`
	Environment  string   `json:"environment"`
	Node         string   `json:"node"`
	Scopes       []string `json:"scopes"`
	ProtocolVersion int   `json:"protocolVersion"`
	OrganizationID  string `json:"organizationId,omitempty"`
	EnvironmentID   string `json:"environmentId,omitempty"`
}

// Deployment is the GET /api/v1/meta/deployment document's common fields.
type Deployment struct {
	OrganizationID string `json:"organizationId"`
	ProjectID      string `json:"projectId"`
	EnvironmentID  string `json:"environmentId"`
	Environment    string `json:"environment"`
	DeploymentID   string `json:"deploymentId"`
	ServiceID      string `json:"serviceId"`
	Node           string `json:"node"`
	Release        string `json:"release"`
	Image          string `json:"image"`
	Replicas       int    `json:"replicas"`
	StartedAt      string `json:"startedAt"`
}

// Info calls GET /api/v1/meta. The successful result is cached.
func (c *Client) Info(ctx context.Context) (Info, error) {
	c.mu.Lock()
	if c.info != nil {
		cached := *c.info
		c.mu.Unlock()
		return cached, nil
	}
	c.mu.Unlock()
	body, err := c.Call(ctx, "GET", "/api/v1/meta", CallOptions{})
	if err != nil {
		return Info{}, err
	}
	var info Info
	if err := json.Unmarshal(body, &info); err != nil {
		return Info{}, &Error{
			Message:    "meta.info did not return a valid object: " + err.Error(),
			Code:       "MALFORMED_RESPONSE",
			Reason:     "invalid-json",
		}
	}
	c.mu.Lock()
	c.info = &info
	c.mu.Unlock()
	return info, nil
}

// HasFeature reports whether the runtime advertises a feature.
func (c *Client) HasFeature(ctx context.Context, feature string) (bool, error) {
	info, err := c.Info(ctx)
	if err != nil {
		return false, err
	}
	for _, advertised := range info.Features {
		if advertised == feature {
			return true, nil
		}
	}
	return false, nil
}

func (c *Client) assertFeature(ctx context.Context, feature string) error {
	if !c.autoNegotiate {
		return nil
	}
	info, err := c.Info(ctx)
	if err != nil {
		return err
	}
	if ProtocolVersion < info.MinProtocolVersion || ProtocolVersion > info.MaxProtocolVersion {
		return &Error{
			Message: fmt.Sprintf(
				"Runtime API accepts protocol %d..%d; this SDK requires %d",
				info.MinProtocolVersion, info.MaxProtocolVersion, ProtocolVersion,
			),
			Code:    "FAILED_PRECONDITION",
			Reason:  "version-mismatch",
			Details: map[string]any{"minVersion": info.MinProtocolVersion, "maxVersion": info.MaxProtocolVersion},
		}
	}
	found := false
	for _, advertised := range info.Features {
		if advertised == feature {
			found = true
			break
		}
	}
	if !found {
		return &Error{
			Message: fmt.Sprintf("Runtime API does not advertise feature %s", feature),
			Code:    "FAILED_PRECONDITION",
			Reason:  "feature-unsupported",
			Details: map[string]any{"feature": feature, "supportedFeatures": info.Features},
		}
	}
	return nil
}

// Whoami calls GET /api/v1/meta/whoami.
func (c *Client) Whoami(ctx context.Context) (Whoami, error) {
	var result Whoami
	if err := c.assertFeature(ctx, "identity"); err != nil {
		return result, err
	}
	body, err := c.Call(ctx, "GET", "/api/v1/meta/whoami", CallOptions{})
	if err != nil {
		return result, err
	}
	if err := json.Unmarshal(body, &result); err != nil {
		return result, &Error{
			Message: "meta.whoami did not return a valid object: " + err.Error(),
			Code:    "MALFORMED_RESPONSE",
			Reason:  "invalid-json",
		}
	}
	return result, nil
}

// Deployment calls GET /api/v1/meta/deployment.
func (c *Client) Deployment(ctx context.Context) (Deployment, error) {
	var result Deployment
	if err := c.assertFeature(ctx, "identity"); err != nil {
		return result, err
	}
	body, err := c.Call(ctx, "GET", "/api/v1/meta/deployment", CallOptions{})
	if err != nil {
		return result, err
	}
	if err := json.Unmarshal(body, &result); err != nil {
		return result, &Error{
			Message: "meta.deployment did not return a valid object: " + err.Error(),
			Code:    "MALFORMED_RESPONSE",
			Reason:  "invalid-json",
		}
	}
	return result, nil
}

// StreamOptions controls Stream.
type StreamOptions struct {
	Query       url.Values
	Headers     map[string]string
	LastEventID string
	Timeout     time.Duration
}

// Stream is an open SSE response. Callers must Close it.
type Stream struct {
	body    io.ReadCloser
	reader  *bufio.Reader
	parser  *SSEParser
	pending []Event
	done    bool
	cancel  context.CancelFunc
}

// Stream opens a server-sent event procedure and returns an incremental reader.
func (c *Client) Stream(ctx context.Context, path string, opts StreamOptions) (*Stream, error) {
	token, readyErr := c.ensureReady()
	if readyErr != nil {
		return nil, readyErr
	}
	headers := c.authHeaders(token)
	headers["accept"] = "text/event-stream"
	for key, value := range opts.Headers {
		headers[strings.ToLower(key)] = value
	}
	if opts.LastEventID != "" {
		headers["last-event-id"] = opts.LastEventID
	}
	var cancel context.CancelFunc
	if opts.Timeout > 0 {
		ctx, cancel = context.WithTimeout(ctx, opts.Timeout)
	} else {
		ctx, cancel = context.WithCancel(ctx)
	}
	request, err := http.NewRequestWithContext(ctx, "GET", "http://deployer"+buildPath(path, opts.Query), nil)
	if err != nil {
		cancel()
		return nil, &Error{
			Message: "Invalid stream request: " + err.Error(),
			Code:    "INVALID_ARGUMENT",
			Reason:  "invalid-request",
		}
	}
	for key, value := range headers {
		request.Header.Set(key, value)
	}
	client := newUnixHTTPClient(c.socketPath)
	response, doErr := client.Do(request)
	if doErr != nil {
		cancel()
		client.CloseIdleConnections()
		return nil, transportError(doErr, c.socketPath, path)
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		payload, _ := io.ReadAll(response.Body)
		response.Body.Close()
		cancel()
		client.CloseIdleConnections()
		return nil, ParseHTTPError(response.StatusCode, response.Header, payload, token)
	}
	return &Stream{
		body:   response.Body,
		reader: bufio.NewReader(response.Body),
		parser: NewSSEParser(),
		cancel: cancel,
	}, nil
}

// Next returns the next event, or io.EOF when the stream ends.
func (s *Stream) Next() (Event, error) {
	for {
		if len(s.pending) > 0 {
			event := s.pending[0]
			s.pending = s.pending[1:]
			return event, nil
		}
		if s.done {
			return Event{}, io.EOF
		}
		line, err := s.reader.ReadString('\n')
		if len(line) > 0 {
			s.pending = append(s.pending, s.parser.Feed([]byte(line))...)
		}
		if err != nil {
			if errors.Is(err, io.EOF) {
				s.done = true
				s.pending = append(s.pending, s.parser.End()...)
				if len(s.pending) > 0 {
					continue
				}
				return Event{}, io.EOF
			}
			return Event{}, err
		}
	}
}

// Close releases the response body and cancels the request context.
func (s *Stream) Close() error {
	if s.cancel != nil {
		s.cancel()
	}
	return s.body.Close()
}

// RawJSON decodes data into out.
func RawJSON(raw json.RawMessage, out any) error {
	if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) || len(raw) == 0 {
		return nil
	}
	return json.Unmarshal(raw, out)
}
