package runtime

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode/utf8"
)

const (
	runtimeVersionHeader = "X-Deployer-Runtime-Version"
	requestIDHeader      = "X-Request-Id"
)

// Client is a typed Runtime API client over a Unix domain socket. Create one
// with NewClient. It is safe for concurrent use; each LogStream's Next call
// must not run concurrently with itself.
type Client struct {
	// Discovery exposes discovery.resolve and discovery.list.
	Discovery *DiscoveryService
	// Config exposes config.get.
	Config *ConfigService
	// Flags exposes flags.evaluate.
	Flags *FlagsService
	// Jobs exposes jobs.list and jobs.listRuns.
	Jobs *JobsService
	// Logs exposes logs.query and logs.stream.
	Logs *LogsService
	// Metrics exposes metrics.snapshot.
	Metrics *MetricsService

	socketPath       string
	socketConfigured bool
	token            string
	tokenFile        string
	timeout          time.Duration
	protocolDeclared string
	protocolValid    bool
	protocolVersion  int

	mu              sync.Mutex
	closed          bool
	closeDone       chan struct{}
	active          map[*activeOp]struct{}
	lifecycleCtx    context.Context
	lifecycleCancel context.CancelFunc

	transport  *http.Transport
	httpClient *http.Client
}

// DiscoveryService exposes the runtime discovery procedures.
type DiscoveryService struct {
	client *Client
}

// ConfigService exposes the runtime config procedure.
type ConfigService struct {
	client *Client
}

// FlagsService exposes the runtime flags procedure.
type FlagsService struct {
	client *Client
}

// JobsService exposes the read-only runtime jobs procedures.
type JobsService struct {
	client *Client
}

// LogsService exposes the runtime log procedures.
type LogsService struct {
	client *Client
}

// MetricsService exposes the runtime metrics procedure.
type MetricsService struct {
	client *Client
}

type activeOp struct {
	mu      sync.Mutex
	cancel  context.CancelFunc
	body    io.ReadCloser
	aborted bool
}

func (op *activeOp) attach(body io.ReadCloser) bool {
	op.mu.Lock()
	defer op.mu.Unlock()
	if op.aborted {
		return false
	}
	op.body = body
	return true
}

func (op *activeOp) detach() {
	op.mu.Lock()
	body := op.body
	op.body = nil
	op.mu.Unlock()
	if body != nil {
		_ = body.Close()
	}
}

func (op *activeOp) abort() {
	op.mu.Lock()
	if op.aborted {
		op.mu.Unlock()
		return
	}
	op.aborted = true
	body := op.body
	op.body = nil
	op.mu.Unlock()
	op.cancel()
	if body != nil {
		_ = body.Close()
	}
}

func (op *activeOp) isAborted() bool {
	op.mu.Lock()
	defer op.mu.Unlock()
	return op.aborted
}

// NewClient builds a Client from options and the current process environment.
// It does not dial the socket or read the token file; absence is reported by
// IsAvailable and as typed errors on calls. It returns an error only for a
// negative Timeout.
func NewClient(opts Options) (*Client, error) {
	resolved, err := resolveOptions(opts)
	if err != nil {
		return nil, err
	}
	dialer := &net.Dialer{Timeout: resolved.timeout}
	transport := &http.Transport{
		Proxy:                 nil,
		DisableKeepAlives:     true,
		DisableCompression:    true,
		ResponseHeaderTimeout: resolved.timeout,
	}
	transport.DialContext = func(ctx context.Context, _, _ string) (net.Conn, error) {
		return dialer.DialContext(ctx, "unix", resolved.socketPath)
	}
	httpClient := &http.Client{Transport: transport}
	httpClient.CheckRedirect = func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}
	client := &Client{
		socketPath:       resolved.socketPath,
		socketConfigured: resolved.socketConfigured,
		token:            resolved.token,
		tokenFile:        resolved.tokenFile,
		timeout:          resolved.timeout,
		protocolDeclared: resolved.protocolDeclared,
		protocolValid:    resolved.protocolValid,
		protocolVersion:  resolved.protocolVersion,
		active:           make(map[*activeOp]struct{}),
		transport:        transport,
		httpClient:       httpClient,
	}
	client.lifecycleCtx, client.lifecycleCancel = context.WithCancel(context.Background())
	client.Discovery = &DiscoveryService{client: client}
	client.Config = &ConfigService{client: client}
	client.Flags = &FlagsService{client: client}
	client.Jobs = &JobsService{client: client}
	client.Logs = &LogsService{client: client}
	client.Metrics = &MetricsService{client: client}
	return client, nil
}

// Close ends the client lifetime: it cancels in-flight calls and streams,
// closes active response bodies, closes idle connections and makes later calls
// return an aborted error. It is idempotent.
func (c *Client) Close() error {
	c.mu.Lock()
	if c.closed {
		done := c.closeDone
		c.mu.Unlock()
		if done != nil {
			<-done
		}
		return nil
	}
	c.closed = true
	done := make(chan struct{})
	c.closeDone = done
	c.lifecycleCancel()
	ops := make([]*activeOp, 0, len(c.active))
	for op := range c.active {
		ops = append(ops, op)
	}
	c.active = make(map[*activeOp]struct{})
	c.mu.Unlock()
	for _, op := range ops {
		op.abort()
	}
	c.transport.CloseIdleConnections()
	close(done)
	return nil
}

// IsAvailable reports synchronously whether a call is worth attempting: the
// client is open, a socket was configured, the declared protocol is 1, the
// path exists as a Unix socket, and a token is resolvable now. It never dials.
func (c *Client) IsAvailable() bool {
	if c.isClosed() {
		return false
	}
	if !c.socketConfigured {
		return false
	}
	if !c.protocolValid || c.protocolVersion != ProtocolVersion {
		return false
	}
	info, err := os.Stat(c.socketPath)
	if err != nil || info.Mode()&os.ModeSocket == 0 {
		return false
	}
	return c.currentToken() != ""
}

// Info calls GET /api/v1/meta and returns the runtime protocol range and features.
func (c *Client) Info(ctx context.Context) (*Info, error) {
	var out *Info
	err := c.getJSON(ctx, "/api/v1/meta", nil, func(body []byte) error {
		decoded, err := decodeInfo(body)
		if err != nil {
			return err
		}
		out = decoded
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// Whoami calls GET /api/v1/meta/whoami and returns the caller's workload identity.
func (c *Client) Whoami(ctx context.Context) (*Whoami, error) {
	var out *Whoami
	err := c.getJSON(ctx, "/api/v1/meta/whoami", nil, func(body []byte) error {
		decoded, err := decodeWhoami(body)
		if err != nil {
			return err
		}
		out = decoded
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// Get calls GET /api/v1/config and returns the caller's resolved config snapshot.
func (c *ConfigService) Get(ctx context.Context) (*ConfigSnapshot, error) {
	var out *ConfigSnapshot
	err := c.client.getJSON(ctx, "/api/v1/config", nil, func(body []byte) error {
		decoded, err := decodeConfigSnapshot(body)
		if err != nil {
			return err
		}
		out = decoded
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// Evaluate calls GET /api/v1/flags and returns the evaluated feature flags.
// Out-of-range Keys/SubjectID values return a plain validation error before I/O.
func (f *FlagsService) Evaluate(ctx context.Context, query FlagsQuery) (*FlagsEvaluations, error) {
	values := url.Values{}
	if query.Keys != nil {
		keys := *query.Keys
		if length := utf8.RuneCountInString(keys); length > 1000 {
			return nil, fmt.Errorf("runtime: FlagsQuery.Keys must be at most 1000 characters, got %d", length)
		}
		values.Set("keys", keys)
	}
	if query.SubjectID != nil {
		subjectID := *query.SubjectID
		length := utf8.RuneCountInString(subjectID)
		if length < 1 || length > 256 {
			return nil, fmt.Errorf("runtime: FlagsQuery.SubjectID must be between 1 and 256 characters, got %d", length)
		}
		values.Set("subjectId", subjectID)
	}
	var out *FlagsEvaluations
	err := f.client.getJSON(ctx, "/api/v1/flags", values, func(body []byte) error {
		decoded, err := decodeFlagsEvaluations(body)
		if err != nil {
			return err
		}
		out = decoded
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// List calls GET /api/v1/jobs and returns the job schedules visible to the caller.
// It is read-only and does not expose create, pause, trigger, or enqueue.
func (j *JobsService) List(ctx context.Context) (*JobsList, error) {
	var out *JobsList
	err := j.client.getJSON(ctx, "/api/v1/jobs", nil, func(body []byte) error {
		decoded, err := decodeJobsList(body)
		if err != nil {
			return err
		}
		out = decoded
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// ListRuns calls GET /api/v1/jobs/{id}/runs and returns recorded runs for one
// schedule. The id is path-escaped; Limit defaults to 50 and must be 1..200.
func (j *JobsService) ListRuns(ctx context.Context, id string, query *JobRunsQuery) (*JobRuns, error) {
	limit := 50
	if query != nil && query.Limit != nil {
		limit = *query.Limit
	}
	if limit < 1 || limit > 200 {
		return nil, fmt.Errorf("runtime: JobRunsQuery.Limit must be between 1 and 200, got %d", limit)
	}
	values := url.Values{}
	values.Set("limit", strconv.Itoa(limit))
	path := "/api/v1/jobs/" + url.PathEscape(id) + "/runs"
	var out *JobRuns
	err := j.client.getJSON(ctx, path, values, func(body []byte) error {
		decoded, err := decodeJobRuns(body)
		if err != nil {
			return err
		}
		out = decoded
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// Enqueue calls POST /api/v1/jobs and returns the durable queued (or
// idempotent existing) app job. Invalid input returns a plain validation error
// before any I/O.
func (j *JobsService) Enqueue(ctx context.Context, input AppJobEnqueueBody) (*AppJob, error) {
	command := strings.TrimSpace(input.Command)
	if command == "" || utf8.RuneCountInString(command) > 1024 {
		return nil, fmt.Errorf("runtime: AppJobEnqueueBody.Command must be between 1 and 1024 characters")
	}
	payload := input.Payload
	if payload == nil {
		payload = map[string]any{}
	}
	encodedPayload, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("runtime: AppJobEnqueueBody.Payload must be JSON serializable: %v", err)
	}
	if len(encodedPayload) > 16*1024 {
		return nil, fmt.Errorf("runtime: AppJobEnqueueBody.Payload must serialize to at most 16384 bytes of JSON")
	}
	wire := AppJobEnqueueBody{Command: command, Payload: payload}
	if input.IdempotencyKey != nil {
		key := strings.TrimSpace(*input.IdempotencyKey)
		if length := utf8.RuneCountInString(key); length < 1 || length > 200 {
			return nil, fmt.Errorf("runtime: AppJobEnqueueBody.IdempotencyKey must be between 1 and 200 characters")
		}
		wire.IdempotencyKey = &key
	}
	if input.TimeoutSeconds != nil {
		timeout := *input.TimeoutSeconds
		if timeout < 1 || timeout > 3600 {
			return nil, fmt.Errorf("runtime: AppJobEnqueueBody.TimeoutSeconds must be between 1 and 3600, got %d", timeout)
		}
		wire.TimeoutSeconds = &timeout
	}
	body, err := json.Marshal(wire)
	if err != nil {
		return nil, fmt.Errorf("runtime: AppJobEnqueueBody could not be encoded: %v", err)
	}
	var out *AppJob
	if err := j.client.requestJSON(ctx, http.MethodPost, "/api/v1/jobs", nil, body, func(data []byte) error {
		decoded, err := decodeAppJob(data)
		if err != nil {
			return err
		}
		out = decoded
		return nil
	}); err != nil {
		return nil, err
	}
	return out, nil
}

// Get calls GET /api/v1/jobs/{id} and returns one app job of this service.
func (j *JobsService) Get(ctx context.Context, id string) (*AppJob, error) {
	path := "/api/v1/jobs/" + url.PathEscape(id)
	var out *AppJob
	if err := j.client.getJSON(ctx, path, nil, func(data []byte) error {
		decoded, err := decodeAppJob(data)
		if err != nil {
			return err
		}
		out = decoded
		return nil
	}); err != nil {
		return nil, err
	}
	return out, nil
}

// Resolve resolves one service by name. The name is path-escaped and not
// validated client-side; invalid names are rejected by the server.
func (d *DiscoveryService) Resolve(ctx context.Context, name string) (*Service, error) {
	path := "/api/v1/discovery/services/" + url.PathEscape(name)
	var out *Service
	err := d.client.getJSON(ctx, path, nil, func(body []byte) error {
		decoded, err := decodeService(body)
		if err != nil {
			return err
		}
		out = &decoded
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// List lists all services visible in the node's mesh directory.
func (d *DiscoveryService) List(ctx context.Context) (*ServiceList, error) {
	var out *ServiceList
	err := d.client.getJSON(ctx, "/api/v1/discovery/services", nil, func(body []byte) error {
		decoded, err := decodeServiceList(body)
		if err != nil {
			return err
		}
		out = decoded
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// Query returns one bounded page of logs for the caller's deployment. An
// out-of-range Limit returns a plain validation error before any I/O.
func (l *LogsService) Query(ctx context.Context, query LogsQuery) (*LogsPage, error) {
	values := url.Values{}
	if query.Limit != nil {
		limit := *query.Limit
		if limit < 1 || limit > 2000 {
			return nil, fmt.Errorf("runtime: LogsQuery.Limit must be between 1 and 2000, got %d", limit)
		}
		values.Set("limit", strconv.Itoa(limit))
	}
	if query.Since != nil {
		values.Set("since", formatSince(*query.Since))
	}
	var out *LogsPage
	err := l.client.getJSON(ctx, "/api/v1/logs", values, func(body []byte) error {
		decoded, err := decodeLogsPage(body)
		if err != nil {
			return err
		}
		out = decoded
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// Snapshot returns the latest resource metrics sample for the caller's deployment.
func (m *MetricsService) Snapshot(ctx context.Context) (*MetricsSnapshot, error) {
	var out *MetricsSnapshot
	err := m.client.getJSON(ctx, "/api/v1/metrics", nil, func(body []byte) error {
		decoded, err := decodeMetricsSnapshot(body)
		if err != nil {
			return err
		}
		out = decoded
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

func (c *Client) isClosed() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.closed
}

func (c *Client) begin(ctx context.Context) (context.Context, *activeOp, bool) {
	reqCtx, cancel := context.WithCancel(ctx)
	stop := context.AfterFunc(c.lifecycleCtx, cancel)
	op := &activeOp{cancel: func() {
		stop()
		cancel()
	}}
	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		op.cancel()
		return nil, nil, false
	}
	c.active[op] = struct{}{}
	c.mu.Unlock()
	return reqCtx, op, true
}

func (c *Client) endOp(op *activeOp) {
	c.mu.Lock()
	delete(c.active, op)
	c.mu.Unlock()
	op.cancel()
}

func (c *Client) currentToken() string {
	if c.token != "" {
		return c.token
	}
	return readTokenFile(c.tokenFile)
}

func (c *Client) ensureReady() (string, *RuntimeError) {
	if c.isClosed() {
		return "", closedClientError()
	}
	if !c.socketConfigured {
		return "", newPlatformAbsentError("DEPLOYER_RUNTIME_SOCKET")
	}
	token := c.currentToken()
	if !c.protocolValid || c.protocolVersion != ProtocolVersion {
		return "", newProtocolError(c.protocolDeclared, token)
	}
	if token == "" {
		return "", newPlatformAbsentError("DEPLOYER_RUNTIME_TOKEN")
	}
	return token, nil
}

func (c *Client) checkSocket(token string) *RuntimeError {
	if err := validateSocketPath(c.socketPath); err != nil {
		err.Message = redactString(err.Message, token)
		return err
	}
	info, err := os.Stat(c.socketPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) || errors.Is(err, syscall.ENOENT) {
			return &RuntimeError{
				Kind:       KindNetwork,
				Message:    redactString(fmt.Sprintf("No Unix socket exists at %q (ENOENT).", c.socketPath), token),
				Retryable:  true,
				Errno:      "ENOENT",
				SocketPath: c.socketPath,
			}
		}
		if errors.Is(err, os.ErrPermission) || errors.Is(err, syscall.EACCES) {
			return &RuntimeError{
				Kind:       KindNetwork,
				Message:    redactString(fmt.Sprintf("Permission denied connecting to the Unix socket at %q (EACCES).", c.socketPath), token),
				Retryable:  true,
				Errno:      "EACCES",
				SocketPath: c.socketPath,
			}
		}
		return mapNetworkError(c.socketPath, token, err)
	}
	if info.Mode()&os.ModeSocket == 0 {
		return &RuntimeError{
			Kind:       KindNetwork,
			Message:    redactString(fmt.Sprintf("The path %q is not a Unix socket (ENOTSOCK).", c.socketPath), token),
			Retryable:  true,
			Errno:      "ENOTSOCK",
			SocketPath: c.socketPath,
		}
	}
	return nil
}

func validateSocketPath(path string) *RuntimeError {
	const maxSocketPathBytes = 100
	if path == "" {
		return &RuntimeError{
			Kind:      KindNetwork,
			Message:   "The Unix socket path must not be empty (EINVAL).",
			Retryable: true,
			Errno:     "EINVAL",
		}
	}
	if !strings.HasPrefix(path, "/") {
		return &RuntimeError{
			Kind:       KindNetwork,
			Message:    fmt.Sprintf("Invalid Unix socket path %q: the path must be absolute (EINVAL).", path),
			Retryable:  true,
			Errno:      "EINVAL",
			SocketPath: path,
		}
	}
	if strings.IndexByte(path, 0) >= 0 {
		return &RuntimeError{
			Kind:       KindNetwork,
			Message:    fmt.Sprintf("Invalid Unix socket path %q: it must not contain a NUL byte (EINVAL).", path),
			Retryable:  true,
			Errno:      "EINVAL",
			SocketPath: path,
		}
	}
	if strings.HasSuffix(path, "/") {
		return &RuntimeError{
			Kind:       KindNetwork,
			Message:    fmt.Sprintf("Invalid Unix socket path %q: it must not end with \"/\" (EINVAL).", path),
			Retryable:  true,
			Errno:      "EINVAL",
			SocketPath: path,
		}
	}
	if len(path) > maxSocketPathBytes {
		return &RuntimeError{
			Kind:       KindNetwork,
			Message:    fmt.Sprintf("The Unix socket path %q is %d bytes; the maximum is %d bytes (ENAMETOOLONG).", path, len(path), maxSocketPathBytes),
			Retryable:  true,
			Errno:      "ENAMETOOLONG",
			SocketPath: path,
		}
	}
	return nil
}

func errnoName(err error) string {
	var errno syscall.Errno
	if !errors.As(err, &errno) {
		return ""
	}
	switch errno {
	case syscall.ENOENT:
		return "ENOENT"
	case syscall.ECONNREFUSED:
		return "ECONNREFUSED"
	case syscall.EACCES:
		return "EACCES"
	case syscall.EPIPE:
		return "EPIPE"
	case syscall.ENOTSOCK:
		return "ENOTSOCK"
	case syscall.EINVAL:
		return "EINVAL"
	case syscall.ENAMETOOLONG:
		return "ENAMETOOLONG"
	case syscall.ECONNRESET:
		return "ECONNRESET"
	case syscall.ECONNABORTED:
		return "ECONNABORTED"
	default:
		return ""
	}
}

func mapNetworkError(socketPath, token string, err error) *RuntimeError {
	errno := errnoName(err)
	var message string
	switch errno {
	case "ENOENT":
		message = fmt.Sprintf("No Unix socket exists at %q (ENOENT).", socketPath)
	case "ECONNREFUSED":
		message = fmt.Sprintf("The Unix socket at %q refused the connection (ECONNREFUSED).", socketPath)
	case "EACCES":
		message = fmt.Sprintf("Permission denied connecting to the Unix socket at %q (EACCES).", socketPath)
	case "EPIPE":
		message = fmt.Sprintf("The Unix socket at %q closed while the request was being written (EPIPE).", socketPath)
	default:
		if errno == "" && (errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF)) {
			message = "The Unix socket request closed before a response arrived."
		} else {
			detail := redactString(err.Error(), token)
			if errno != "" {
				message = fmt.Sprintf("Could not reach the runtime API over the Unix socket at %q (%s): %s", socketPath, errno, detail)
			} else {
				message = fmt.Sprintf("Could not reach the runtime API over the Unix socket at %q: %s", socketPath, detail)
			}
		}
	}
	return &RuntimeError{
		Kind:       KindNetwork,
		Message:    redactString(message, token),
		Retryable:  true,
		Errno:      errno,
		SocketPath: socketPath,
	}
}

func (c *Client) mapTransportError(op *activeOp, ctx context.Context, token string, err error) *RuntimeError {
	if (op != nil && op.isAborted()) || c.isClosed() {
		return closedClientError()
	}
	if ctxErr := ctx.Err(); ctxErr != nil {
		if errors.Is(ctxErr, context.DeadlineExceeded) {
			return callerDeadlineError()
		}
		return abortedRequestError()
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return c.timeoutError(token)
	}
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, os.ErrDeadlineExceeded) {
		return c.timeoutError(token)
	}
	return mapNetworkError(c.socketPath, token, err)
}

func (c *Client) timeoutError(token string) *RuntimeError {
	formatted := c.timeout.String()
	if c.timeout%time.Millisecond == 0 {
		formatted = fmt.Sprintf("%dms", c.timeout/time.Millisecond)
	}
	return &RuntimeError{
		Kind:       KindTimeout,
		Message:    redactString(fmt.Sprintf("The runtime API did not answer within %s over the Unix socket at %q.", formatted, c.socketPath), token),
		Retryable:  false,
		SocketPath: c.socketPath,
		Timeout:    c.timeout,
	}
}

func (c *Client) newRequest(ctx context.Context, token, method, path string, query url.Values, accept string, body []byte) (*http.Request, error) {
	target := "http://deployer" + path
	if encoded := query.Encode(); encoded != "" {
		target += "?" + encoded
	}
	var reader io.Reader
	if body != nil {
		reader = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, target, reader)
	if err != nil {
		return nil, &RuntimeError{
			Kind:            KindProtocol,
			Message:         redactString(fmt.Sprintf("The Deployer Runtime API request URL could not be built: %v", err), token),
			Retryable:       false,
			ExpectedVersion: strconv.Itoa(ProtocolVersion),
		}
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set(runtimeVersionHeader, strconv.Itoa(ProtocolVersion))
	req.Header.Set("Accept", accept)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	return req, nil
}

func (c *Client) getJSON(ctx context.Context, path string, query url.Values, decode func([]byte) error) error {
	return c.requestJSON(ctx, http.MethodGet, path, query, nil, decode)
}

func (c *Client) requestJSON(ctx context.Context, method, path string, query url.Values, requestBody []byte, decode func([]byte) error) error {
	token, rerr := c.ensureReady()
	if rerr != nil {
		return rerr
	}
	if rerr := c.checkSocket(token); rerr != nil {
		return rerr
	}
	reqCtx, op, ok := c.begin(ctx)
	if !ok {
		return closedClientError()
	}
	req, err := c.newRequest(reqCtx, token, method, path, query, "application/json", requestBody)
	if err != nil {
		c.endOp(op)
		return err
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		mapped := c.mapTransportError(op, ctx, token, err)
		c.endOp(op)
		return mapped
	}
	if !op.attach(resp.Body) {
		_ = resp.Body.Close()
		c.endOp(op)
		return closedClientError()
	}
	defer func() {
		op.detach()
		c.endOp(op)
	}()
	if op.isAborted() || c.isClosed() {
		return closedClientError()
	}

	requestID := resp.Header.Get(requestIDHeader)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, readErr := io.ReadAll(resp.Body)
		if op.isAborted() || c.isClosed() {
			return closedClientError()
		}
		if ctxErr := ctx.Err(); ctxErr != nil {
			if errors.Is(ctxErr, context.DeadlineExceeded) {
				return callerDeadlineError()
			}
			return abortedRequestError()
		}
		if readErr != nil && !errors.Is(readErr, io.EOF) && !errors.Is(readErr, io.ErrUnexpectedEOF) {
			return mapNetworkError(c.socketPath, token, readErr)
		}
		return newHTTPError(resp.StatusCode, body, requestID, token)
	}

	actualVersion := resp.Header.Get(runtimeVersionHeader)
	if actualVersion != strconv.Itoa(ProtocolVersion) {
		return newProtocolError(actualVersion, token)
	}

	body, err := io.ReadAll(resp.Body)
	if op.isAborted() || c.isClosed() {
		return closedClientError()
	}
	if ctxErr := ctx.Err(); ctxErr != nil {
		if errors.Is(ctxErr, context.DeadlineExceeded) {
			return callerDeadlineError()
		}
		return abortedRequestError()
	}
	if err != nil {
		if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
			return newMalformedResponse(resp.StatusCode, requestID, token)
		}
		return mapNetworkError(c.socketPath, token, err)
	}
	if err := decode(body); err != nil {
		return newMalformedResponse(resp.StatusCode, requestID, token)
	}
	return nil
}
