package runtime

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

const (
	testToken  = "tok_super_secret_123"
	infoJSON   = `{"protocolVersion":1,"minProtocolVersion":1,"maxProtocolVersion":1,"features":["identity","discovery","logs","metrics"]}`
	whoamiJSON = `{"workloadId":"svc_01:dep_01","serviceId":"svc_01","deploymentId":"dep_01","projectId":"proj_01","environment":"production","node":"node_01","scopes":["identity","discovery","logs.read","metrics.read"],"protocolVersion":1}`
)

type recordedRequest struct {
	method     string
	path       string
	rawQuery   string
	requestURI string
	header     http.Header
	host       string
}

type fakeServer struct {
	dir        string
	socketPath string
	server     *http.Server
	mu         sync.Mutex
	requests   []recordedRequest
	handler    http.HandlerFunc
}

func startServer(t *testing.T, handler http.HandlerFunc) *fakeServer {
	t.Helper()
	dir, err := os.MkdirTemp("/tmp", "dr-")
	if err != nil {
		t.Fatalf("MkdirTemp: %v", err)
	}
	socketPath := filepath.Join(dir, "r.sock")
	if len(socketPath) > 100 {
		_ = os.RemoveAll(dir)
		t.Fatalf("socket path too long: %d", len(socketPath))
	}
	listener, err := net.Listen("unix", socketPath)
	if err != nil {
		_ = os.RemoveAll(dir)
		t.Fatalf("net.Listen: %v", err)
	}
	fs := &fakeServer{
		dir:        dir,
		socketPath: socketPath,
		handler:    handler,
	}
	fs.server = &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			fs.mu.Lock()
			fs.requests = append(fs.requests, recordedRequest{
				method:     r.Method,
				path:       r.URL.Path,
				rawQuery:   r.URL.RawQuery,
				requestURI: r.RequestURI,
				header:     r.Header.Clone(),
				host:       r.Host,
			})
			h := fs.handler
			fs.mu.Unlock()
			h(w, r)
		}),
	}
	go func() {
		_ = fs.server.Serve(listener)
	}()
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		_ = fs.server.Shutdown(ctx)
		cancel()
		_ = fs.server.Close()
		_ = os.RemoveAll(dir)
	})
	return fs
}

func (s *fakeServer) requestsSnapshot() []recordedRequest {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]recordedRequest, len(s.requests))
	copy(out, s.requests)
	return out
}

func writeJSONResponse(w http.ResponseWriter, status int, body string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Deployer-Runtime-Version", "1")
	w.Header().Set("X-Request-Id", "req-test")
	w.WriteHeader(status)
	_, _ = io.WriteString(w, body)
}

func startSSE(w http.ResponseWriter, requestID string) http.Flusher {
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("X-Deployer-Runtime-Version", "1")
	w.Header().Set("X-Request-Id", requestID)
	w.WriteHeader(http.StatusOK)
	flusher, _ := w.(http.Flusher)
	if flusher != nil {
		flusher.Flush()
	}
	return flusher
}

func resetRuntimeEnv(t *testing.T) {
	t.Helper()
	t.Setenv("DEPLOYER_RUNTIME_SOCKET", "")
	t.Setenv("DEPLOYER_RUNTIME_TOKEN", "")
	t.Setenv("DEPLOYER_RUNTIME_PROTOCOL", "")
}

func newTestClient(t *testing.T, opts Options) *Client {
	t.Helper()
	client, err := NewClient(opts)
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	t.Cleanup(func() {
		_ = client.Close()
	})
	return client
}

func runtimeErr(t *testing.T, err error) *RuntimeError {
	t.Helper()
	if err == nil {
		t.Fatal("expected an error, got nil")
	}
	var rerr *RuntimeError
	if !errors.As(err, &rerr) {
		t.Fatalf("expected *RuntimeError, got %T: %v", err, err)
	}
	return rerr
}

func waitClosed(t *testing.T, ch <-chan struct{}) {
	t.Helper()
	select {
	case <-ch:
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for handler context to close")
	}
}

const (
	configJSON = `{"deploymentId":"dep_01","serviceId":"svc_01","projectId":"proj_01","environment":"production","environmentId":"env_01","environmentName":"Production","environmentKind":"production","variables":[{"key":"DATABASE_URL","source":"project","scope":"runtime","secret":false,"value":"postgres://db/app"},{"key":"API_KEY","source":"service","scope":"both","secret":true,"value":null}],"generatedAt":"2026-01-01T00:00:00.000Z"}`
	flagsJSON  = `{"evaluations":[{"key":"new-ui","value":true,"kind":"boolean","source":"flag","reason":"matched","flagId":"flag_1","scopeKind":"project"},{"key":"pricing","value":{"tier":"pro"},"kind":"json","source":"fallback","reason":"unknown","flagId":null,"scopeKind":null}],"generatedAt":"2026-01-01T00:00:00.000Z"}`
	jobsJSON   = `{"jobs":[{"id":"job_1","serviceId":"svc_01","name":"nightly","enabled":true,"kind":"cron","expression":"0 3 * * *","timezone":"UTC","overlap":"skip","command":null,"steps":[{"name":"migrate","image":null,"command":"bun run migrate","timeoutSeconds":60}],"retries":2,"pausedAt":null,"pausedBy":null,"missedRunPolicy":"skip","retryBackoffSeconds":30,"timeoutSeconds":600,"ttlSeconds":3600,"rowVersion":1,"refusal":null,"nextRunAt":"2026-01-02T03:00:00.000Z","createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-01T00:00:00.000Z"}]}`
	runsJSON   = `{"runs":[{"id":"run_1","scheduleId":"job_1","status":"success","trigger":"clock","actor":null,"scheduledFor":"2026-01-02T03:00:00.000Z","attempt":1,"hasLogs":true,"startedAt":"2026-01-02T03:00:01.000Z","finishedAt":"2026-01-02T03:00:05.000Z","exitCode":0,"containerId":"container_1","error":null,"createdAt":"2026-01-02T03:00:00.000Z"}]}`
	appJobJSON = `{"id":"app_job_1","serviceId":"svc_01","deploymentId":"dep_01","status":"queued","command":"bun run backup","result":null,"error":null,"attempt":1,"maxAttempts":1,"timeoutSeconds":60,"ttlSeconds":120,"createdAt":"2026-01-01T00:00:00.000Z","startedAt":null,"finishedAt":null,"expiresAt":"2026-01-01T00:02:00.000Z"}`
)

func TestConfigFlagsJobsHappyPathAndWire(t *testing.T) {
	resetRuntimeEnv(t)
	fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/api/v1/config":
			writeJSONResponse(w, 200, configJSON)
		case r.URL.Path == "/api/v1/flags":
			writeJSONResponse(w, 200, flagsJSON)
		case r.URL.Path == "/api/v1/jobs":
			writeJSONResponse(w, 200, jobsJSON)
		case strings.HasSuffix(r.URL.Path, "/runs"):
			writeJSONResponse(w, 200, runsJSON)
		default:
			writeJSONResponse(w, 404, `{"code":"NOT_FOUND","message":"missing"}`)
		}
	})
	client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
	ctx := context.Background()

	snapshot, err := client.Config.Get(ctx)
	if err != nil {
		t.Fatalf("Config.Get: %v", err)
	}
	if snapshot.DeploymentID != "dep_01" || snapshot.ServiceID != "svc_01" || snapshot.ProjectID != "proj_01" || snapshot.Environment != "production" || snapshot.EnvironmentID != "env_01" || snapshot.EnvironmentName != "Production" || snapshot.EnvironmentKind != "production" || snapshot.GeneratedAt != "2026-01-01T00:00:00.000Z" {
		t.Fatalf("unexpected ConfigSnapshot: %+v", snapshot)
	}
	if len(snapshot.Variables) != 2 || snapshot.Variables[0].Key != "DATABASE_URL" || snapshot.Variables[0].Source != "project" || snapshot.Variables[0].Scope != "runtime" || snapshot.Variables[0].Secret || snapshot.Variables[0].Value == nil || *snapshot.Variables[0].Value != "postgres://db/app" {
		t.Fatalf("unexpected config variables: %+v", snapshot.Variables)
	}
	if snapshot.Variables[1].Secret != true || snapshot.Variables[1].Value != nil {
		t.Fatalf("unexpected secret config variable: %+v", snapshot.Variables[1])
	}

	keys := "a,b"
	subjectID := "user-1"
	evaluations, err := client.Flags.Evaluate(ctx, FlagsQuery{Keys: &keys, SubjectID: &subjectID})
	if err != nil {
		t.Fatalf("Flags.Evaluate: %v", err)
	}
	if len(evaluations.Evaluations) != 2 || evaluations.GeneratedAt != "2026-01-01T00:00:00.000Z" {
		t.Fatalf("unexpected FlagsEvaluations: %+v", evaluations)
	}
	first := evaluations.Evaluations[0]
	if first.Key != "new-ui" || first.Value != true || first.Kind != "boolean" || first.Source != "flag" || first.Reason != "matched" || first.FlagID == nil || *first.FlagID != "flag_1" || first.ScopeKind == nil || *first.ScopeKind != "project" {
		t.Fatalf("unexpected first evaluation: %+v", first)
	}
	second := evaluations.Evaluations[1]
	if second.Value == nil || second.FlagID != nil || second.ScopeKind != nil {
		t.Fatalf("unexpected fallback evaluation: %+v", second)
	}
	if obj, ok := second.Value.(map[string]any); !ok || obj["tier"] != "pro" {
		t.Fatalf("unexpected JSON flag value: %#v", second.Value)
	}

	unfiltered, err := client.Flags.Evaluate(ctx, FlagsQuery{})
	if err != nil {
		t.Fatalf("Flags.Evaluate empty: %v", err)
	}
	if len(unfiltered.Evaluations) != 2 {
		t.Fatalf("unexpected unfiltered evaluations: %+v", unfiltered)
	}

	jobs, err := client.Jobs.List(ctx)
	if err != nil {
		t.Fatalf("Jobs.List: %v", err)
	}
	if len(jobs.Jobs) != 1 {
		t.Fatalf("unexpected JobsList: %+v", jobs)
	}
	schedule := jobs.Jobs[0]
	if schedule.ID != "job_1" || schedule.ServiceID != "svc_01" || schedule.Name != "nightly" || !schedule.Enabled || schedule.Kind != "cron" || schedule.Expression != "0 3 * * *" || schedule.Timezone != "UTC" || schedule.Overlap != "skip" || schedule.Command != nil || schedule.Retries != 2 || schedule.PausedAt != nil || schedule.PausedBy != nil || schedule.MissedRunPolicy != "skip" || schedule.RetryBackoffSeconds != 30 || schedule.TimeoutSeconds != 600 || schedule.TTLSeconds != 3600 || schedule.RowVersion != 1 || schedule.Refusal != nil || schedule.NextRunAt == nil || schedule.CreatedAt != "2026-01-01T00:00:00.000Z" || schedule.UpdatedAt != "2026-01-01T00:00:00.000Z" {
		t.Fatalf("unexpected JobSchedule: %+v", schedule)
	}
	if len(schedule.Steps) != 1 || schedule.Steps[0].Name != "migrate" || schedule.Steps[0].Image != nil || schedule.Steps[0].Command == nil || *schedule.Steps[0].Command != "bun run migrate" || schedule.Steps[0].TimeoutSeconds == nil || *schedule.Steps[0].TimeoutSeconds != 60 {
		t.Fatalf("unexpected JobSchedule.Steps: %+v", schedule.Steps)
	}

	defaultRuns, err := client.Jobs.ListRuns(ctx, "job 1", nil)
	if err != nil {
		t.Fatalf("Jobs.ListRuns default: %v", err)
	}
	if len(defaultRuns.Runs) != 1 {
		t.Fatalf("unexpected JobRuns: %+v", defaultRuns)
	}
	run := defaultRuns.Runs[0]
	if run.ID != "run_1" || run.ScheduleID != "job_1" || run.Status != "success" || run.Trigger != "clock" || run.Actor != nil || run.ScheduledFor == nil || run.Attempt != 1 || !run.HasLogs || run.StartedAt == nil || run.FinishedAt == nil || run.ExitCode == nil || *run.ExitCode != 0 || run.ContainerID == nil || *run.ContainerID != "container_1" || run.Error != nil || run.CreatedAt != "2026-01-02T03:00:00.000Z" {
		t.Fatalf("unexpected JobRun: %+v", run)
	}

	limit := 10
	if _, err := client.Jobs.ListRuns(ctx, "job 1", &JobRunsQuery{Limit: &limit}); err != nil {
		t.Fatalf("Jobs.ListRuns limit: %v", err)
	}

	requests := fs.requestsSnapshot()
	wantURIs := []string{
		"/api/v1/config",
		"/api/v1/flags?keys=a%2Cb&subjectId=user-1",
		"/api/v1/flags",
		"/api/v1/jobs",
		"/api/v1/jobs/job%201/runs?limit=50",
		"/api/v1/jobs/job%201/runs?limit=10",
	}
	if len(requests) != len(wantURIs) {
		t.Fatalf("expected %d requests, got %d: %+v", len(wantURIs), len(requests), requests)
	}
	for i, req := range requests {
		if req.method != http.MethodGet {
			t.Fatalf("request %d method = %q", i, req.method)
		}
		if req.requestURI != wantURIs[i] {
			t.Fatalf("request %d URI = %q, want %q", i, req.requestURI, wantURIs[i])
		}
		if got := req.header.Get("Authorization"); got != "Bearer "+testToken {
			t.Fatalf("request %d Authorization = %q", i, got)
		}
		if got := req.header.Get("X-Deployer-Runtime-Version"); got != "1" {
			t.Fatalf("request %d runtime version = %q", i, got)
		}
		if got := req.header.Get("Accept"); got != "application/json" {
			t.Fatalf("request %d Accept = %q", i, got)
		}
		if req.host != "deployer" {
			t.Fatalf("request %d Host = %q", i, req.host)
		}
	}
}

func TestJobsListRunsValidationAndEscaping(t *testing.T) {
	resetRuntimeEnv(t)
	fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/flags":
			writeJSONResponse(w, 200, flagsJSON)
		default:
			writeJSONResponse(w, 200, runsJSON)
		}
	})
	client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
	ctx := context.Background()

	for _, limit := range []int{0, 201, -1} {
		value := limit
		_, err := client.Jobs.ListRuns(ctx, "job_1", &JobRunsQuery{Limit: &value})
		if err == nil {
			t.Fatalf("expected validation error for limit %d", limit)
		}
		var rerr *RuntimeError
		if errors.As(err, &rerr) {
			t.Fatalf("expected plain validation error, got RuntimeError: %v", err)
		}
	}
	tooLongKeys := strings.Repeat("x", 1001)
	emptySubject := ""
	tooLongSubject := strings.Repeat("y", 257)
	for name, query := range map[string]FlagsQuery{
		"keys-too-long": {Keys: &tooLongKeys},
		"empty-subject": {SubjectID: &emptySubject},
		"subject-long":  {SubjectID: &tooLongSubject},
	} {
		if _, err := client.Flags.Evaluate(ctx, query); err == nil {
			t.Fatalf("expected validation error for %s", name)
		} else {
			var rerr *RuntimeError
			if errors.As(err, &rerr) {
				t.Fatalf("expected plain validation error for %s, got RuntimeError: %v", name, err)
			}
		}
	}
	if got := len(fs.requestsSnapshot()); got != 0 {
		t.Fatalf("validation errors must not issue requests, got %d", got)
	}

	one := 1
	if _, err := client.Jobs.ListRuns(ctx, "job_1", &JobRunsQuery{Limit: &one}); err != nil {
		t.Fatalf("limit 1: %v", err)
	}
	twoHundred := 200
	if _, err := client.Jobs.ListRuns(ctx, "job_1", &JobRunsQuery{Limit: &twoHundred}); err != nil {
		t.Fatalf("limit 200: %v", err)
	}
	if _, err := client.Jobs.ListRuns(ctx, "bad name/slash?x#y", nil); err != nil {
		t.Fatalf("escaped id: %v", err)
	}
	maxKeys := strings.Repeat("k", 1000)
	maxSubject := strings.Repeat("s", 256)
	if _, err := client.Flags.Evaluate(ctx, FlagsQuery{Keys: &maxKeys, SubjectID: &maxSubject}); err != nil {
		t.Fatalf("boundary flags query: %v", err)
	}

	requests := fs.requestsSnapshot()
	if len(requests) != 4 {
		t.Fatalf("expected 4 requests, got %d", len(requests))
	}
	wantURIs := []string{
		"/api/v1/jobs/job_1/runs?limit=1",
		"/api/v1/jobs/job_1/runs?limit=200",
		"/api/v1/jobs/bad%20name%2Fslash%3Fx%23y/runs?limit=50",
	}
	for i, want := range wantURIs {
		if requests[i].requestURI != want {
			t.Fatalf("request %d URI = %q, want %q", i, requests[i].requestURI, want)
		}
	}
	if requests[2].rawQuery != "limit=50" {
		t.Fatalf("default limit query = %q", requests[2].rawQuery)
	}
	query, err := url.ParseQuery(requests[3].rawQuery)
	if err != nil {
		t.Fatalf("ParseQuery: %v", err)
	}
	if query.Get("keys") != maxKeys || query.Get("subjectId") != maxSubject {
		t.Fatalf("unexpected boundary flags query: %v", query)
	}
}

func TestAppJobsEnqueueAndGet(t *testing.T) {
	resetRuntimeEnv(t)
	var postMu sync.Mutex
	var postBodies [][]byte
	fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/jobs":
			body, _ := io.ReadAll(r.Body)
			postMu.Lock()
			postBodies = append(postBodies, body)
			postMu.Unlock()
			writeJSONResponse(w, 200, appJobJSON)
		case r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/api/v1/jobs/"):
			writeJSONResponse(w, 200, appJobJSON)
		default:
			writeJSONResponse(w, 404, `{"code":"NOT_FOUND","message":"missing"}`)
		}
	})
	client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
	ctx := context.Background()

	key := " backup-1 "
	timeout := 60
	job, err := client.Jobs.Enqueue(ctx, AppJobEnqueueBody{
		Command:        " bun run backup ",
		Payload:        map[string]any{"dryRun": false},
		IdempotencyKey: &key,
		TimeoutSeconds: &timeout,
	})
	if err != nil {
		t.Fatalf("Jobs.Enqueue: %v", err)
	}
	if job.ID != "app_job_1" || job.ServiceID != "svc_01" || job.DeploymentID == nil || *job.DeploymentID != "dep_01" || job.Status != "queued" || job.Command != "bun run backup" || job.Result != nil || job.Error != nil || job.Attempt != 1 || job.MaxAttempts != 1 || job.TimeoutSeconds != 60 || job.TTLSeconds != 120 || job.CreatedAt != "2026-01-01T00:00:00.000Z" || job.StartedAt != nil || job.FinishedAt != nil || job.ExpiresAt != "2026-01-01T00:02:00.000Z" {
		t.Fatalf("unexpected AppJob: %+v", job)
	}
	postMu.Lock()
	bodies := append([][]byte(nil), postBodies...)
	postMu.Unlock()
	if len(bodies) != 1 {
		t.Fatalf("expected one POST body, got %d", len(bodies))
	}
	var body map[string]any
	if err := json.Unmarshal(bodies[0], &body); err != nil {
		t.Fatalf("decode POST body: %v", err)
	}
	if body["command"] != "bun run backup" || body["idempotencyKey"] != "backup-1" || body["timeoutSeconds"] != float64(60) {
		t.Fatalf("unexpected enqueue body: %#v", body)
	}
	payload, ok := body["payload"].(map[string]any)
	if !ok || payload["dryRun"] != false {
		t.Fatalf("unexpected enqueue payload: %#v", body["payload"])
	}

	got, err := client.Jobs.Get(ctx, "job 1")
	if err != nil {
		t.Fatalf("Jobs.Get: %v", err)
	}
	if got.ID != "app_job_1" || got.Status != "queued" {
		t.Fatalf("unexpected AppJob get: %+v", got)
	}

	if _, err := client.Jobs.Enqueue(ctx, AppJobEnqueueBody{Command: "echo hi"}); err != nil {
		t.Fatalf("minimal Enqueue: %v", err)
	}
	postMu.Lock()
	bodies = append([][]byte(nil), postBodies...)
	postMu.Unlock()
	var minimal map[string]any
	if err := json.Unmarshal(bodies[1], &minimal); err != nil {
		t.Fatalf("decode minimal body: %v", err)
	}
	if minimal["command"] != "echo hi" {
		t.Fatalf("unexpected minimal body: %#v", minimal)
	}
	if p, ok := minimal["payload"].(map[string]any); !ok || len(p) != 0 {
		t.Fatalf("minimal payload must default to {}: %#v", minimal["payload"])
	}
	if _, exists := minimal["idempotencyKey"]; exists {
		t.Fatalf("minimal body must omit idempotencyKey: %#v", minimal)
	}
	if _, exists := minimal["timeoutSeconds"]; exists {
		t.Fatalf("minimal body must omit timeoutSeconds: %#v", minimal)
	}

	requests := fs.requestsSnapshot()
	if len(requests) != 3 {
		t.Fatalf("expected 3 requests, got %d", len(requests))
	}
	if requests[0].method != http.MethodPost || requests[0].requestURI != "/api/v1/jobs" || requests[0].header.Get("Content-Type") != "application/json" {
		t.Fatalf("unexpected enqueue request: %+v", requests[0])
	}
	if requests[1].method != http.MethodGet || requests[1].requestURI != "/api/v1/jobs/job%201" {
		t.Fatalf("unexpected get request: %+v", requests[1])
	}
	if requests[2].method != http.MethodPost || requests[2].requestURI != "/api/v1/jobs" {
		t.Fatalf("unexpected minimal enqueue request: %+v", requests[2])
	}
}

func TestAppJobsEnqueueValidation(t *testing.T) {
	resetRuntimeEnv(t)
	fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
		writeJSONResponse(w, 200, appJobJSON)
	})
	client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
	ctx := context.Background()

	emptyKey := ""
	longKey := strings.Repeat("k", 201)
	zero := 0
	tooLarge := 3601
	cases := []AppJobEnqueueBody{
		{Command: ""},
		{Command: "   "},
		{Command: strings.Repeat("x", 1025)},
		{Command: "echo hi", Payload: map[string]any{"blob": strings.Repeat("x", 16385)}},
		{Command: "echo hi", IdempotencyKey: &emptyKey},
		{Command: "echo hi", IdempotencyKey: &longKey},
		{Command: "echo hi", TimeoutSeconds: &zero},
		{Command: "echo hi", TimeoutSeconds: &tooLarge},
	}
	for i, input := range cases {
		_, err := client.Jobs.Enqueue(ctx, input)
		if err == nil {
			t.Fatalf("case %d: expected validation error", i)
		}
		var rerr *RuntimeError
		if errors.As(err, &rerr) {
			t.Fatalf("case %d: expected plain validation error, got RuntimeError: %v", i, err)
		}
	}
	if got := len(fs.requestsSnapshot()); got != 0 {
		t.Fatalf("validation errors must not issue requests, got %d", got)
	}
}

func TestAppJobDecoder(t *testing.T) {
	job, err := decodeAppJob([]byte(appJobJSON))
	if err != nil || job.ID != "app_job_1" || job.Status != "queued" || job.Result != nil || job.DeploymentID == nil || *job.DeploymentID != "dep_01" {
		t.Fatalf("unexpected app job decode: %+v err=%v", job, err)
	}
	failed := `{"id":"app_job_1","serviceId":"svc_01","deploymentId":null,"status":"failed","command":"echo hi","result":{"exitCode":1,"containerId":"c1","durationMs":12},"error":"App job exited with code 1","attempt":1,"maxAttempts":1,"timeoutSeconds":60,"ttlSeconds":120,"createdAt":"t","startedAt":"s","finishedAt":"f","expiresAt":"e"}`
	decoded, err := decodeAppJob([]byte(failed))
	if err != nil || decoded.DeploymentID != nil || decoded.Error == nil || *decoded.Error != "App job exited with code 1" || decoded.StartedAt == nil || *decoded.StartedAt != "s" {
		t.Fatalf("unexpected failed app job decode: %+v err=%v", decoded, err)
	}
	if result, ok := decoded.Result.(map[string]any); !ok || result["exitCode"] != float64(1) || result["containerId"] != "c1" {
		t.Fatalf("unexpected app job result: %#v", decoded.Result)
	}
	if _, err := decodeAppJob([]byte(`{"id":"app_job_1"}`)); err == nil {
		t.Fatal("expected incomplete app job to fail")
	}
	if _, err := decodeAppJob([]byte(strings.Replace(appJobJSON, `"attempt":1`, `"attempt":0`, 1))); err == nil {
		t.Fatal("expected attempt 0 to fail")
	}
	missingResult := `{"id":"app_job_1","serviceId":"svc_01","deploymentId":null,"status":"queued","command":"echo hi","error":null,"attempt":1,"maxAttempts":1,"timeoutSeconds":60,"ttlSeconds":120,"createdAt":"t","startedAt":null,"finishedAt":null,"expiresAt":"e"}`
	if _, err := decodeAppJob([]byte(missingResult)); err == nil {
		t.Fatal("expected missing result to fail")
	}
}

func TestConfigFlagsJobsDecodersValidateRequiredFields(t *testing.T) {
	if snapshot, err := decodeConfigSnapshot([]byte(configJSON)); err != nil || len(snapshot.Variables) != 2 {
		t.Fatalf("unexpected config decode: %+v err=%v", snapshot, err)
	}
	if _, err := decodeConfigSnapshot([]byte(`{"deploymentId":"dep_01"}`)); err == nil {
		t.Fatal("expected incomplete config snapshot to fail")
	}
	if _, err := decodeConfigSnapshot([]byte(`{"deploymentId":"dep_01","serviceId":"svc_01","projectId":"proj_01","environment":"production","environmentId":"env_01","environmentName":"Production","environmentKind":"production","variables":[{"key":"K","source":"project","scope":"runtime","secret":false}],"generatedAt":"t"}`)); err == nil {
		t.Fatal("expected config variable missing value to fail")
	}
	if variable, err := decodeConfigVariable([]byte(`{"key":"K","source":"project","scope":"runtime","secret":true,"value":null}`)); err != nil || variable.Value != nil {
		t.Fatalf("unexpected nullable config value: %+v err=%v", variable, err)
	}
	if _, err := decodeConfigVariable([]byte(`{"key":"K","source":"project","scope":"runtime","secret":false,"value":42}`)); err == nil {
		t.Fatal("expected wrong config value type to fail")
	}

	if flags, err := decodeFlagsEvaluations([]byte(flagsJSON)); err != nil || len(flags.Evaluations) != 2 {
		t.Fatalf("unexpected flags decode: %+v err=%v", flags, err)
	}
	if _, err := decodeFlagsEvaluations([]byte(`{"evaluations":[]}`)); err == nil {
		t.Fatal("expected flags evaluations missing generatedAt to fail")
	}
	if _, err := decodeFlagsEvaluations([]byte(`{"evaluations":{},"generatedAt":"t"}`)); err == nil {
		t.Fatal("expected non-array evaluations to fail")
	}
	if _, err := decodeFlagEvaluation([]byte(`{"key":"k","value":null,"kind":"json","source":"fallback","reason":"unknown","flagId":null,"scopeKind":null}`)); err == nil {
		t.Fatal("expected null flag value to fail")
	}
	if _, err := decodeFlagEvaluation([]byte(`{"key":"k","value":1,"kind":"number","source":"flag","reason":"matched","flagId":"f","scopeKind":null}`)); err != nil {
		t.Fatalf("decodeFlagEvaluation: %v", err)
	}

	if jobs, err := decodeJobsList([]byte(jobsJSON)); err != nil || len(jobs.Jobs) != 1 || len(jobs.Jobs[0].Steps) != 1 {
		t.Fatalf("unexpected jobs decode: %+v err=%v", jobs, err)
	}
	nullSteps := `{"jobs":[{"id":"job_1","serviceId":"svc_01","name":"nightly","enabled":true,"kind":"interval","expression":"60","timezone":"UTC","overlap":"allow","command":"run","steps":null,"retries":0,"pausedAt":null,"pausedBy":null,"missedRunPolicy":"run_once","retryBackoffSeconds":0,"timeoutSeconds":30,"ttlSeconds":60,"rowVersion":1,"refusal":null,"nextRunAt":null,"createdAt":"t","updatedAt":"t"}]}`
	if jobs, err := decodeJobsList([]byte(nullSteps)); err != nil || jobs.Jobs[0].Steps != nil || jobs.Jobs[0].Command == nil || *jobs.Jobs[0].Command != "run" {
		t.Fatalf("unexpected null-steps jobs decode: %+v err=%v", jobs, err)
	}
	if _, err := decodeJobsList([]byte(`{"jobs":[{"id":"job_1"}]}`)); err == nil {
		t.Fatal("expected incomplete job schedule to fail")
	}
	if _, err := decodeJobsList([]byte(`{"jobs":[{"id":"job_1","serviceId":"svc_01","name":"nightly","enabled":true,"kind":"cron","expression":"* * * * *","timezone":"UTC","overlap":"skip","command":null,"steps":[{"name":"x"}],"retries":0,"pausedAt":null,"pausedBy":null,"missedRunPolicy":"skip","retryBackoffSeconds":0,"timeoutSeconds":30,"ttlSeconds":60,"rowVersion":1,"refusal":null,"nextRunAt":null,"createdAt":"t","updatedAt":"t"}]}`)); err == nil {
		t.Fatal("expected incomplete job step to fail")
	}
	if _, err := decodeJobsList([]byte(`{"jobs":[{"id":"job_1","serviceId":"svc_01","name":"nightly","enabled":true,"kind":"cron","expression":"* * * * *","timezone":"UTC","overlap":"skip","command":null,"steps":"bad","retries":0,"pausedAt":null,"pausedBy":null,"missedRunPolicy":"skip","retryBackoffSeconds":0,"timeoutSeconds":30,"ttlSeconds":60,"rowVersion":1,"refusal":null,"nextRunAt":null,"createdAt":"t","updatedAt":"t"}]}`)); err == nil {
		t.Fatal("expected non-array steps to fail")
	}

	if runs, err := decodeJobRuns([]byte(runsJSON)); err != nil || len(runs.Runs) != 1 {
		t.Fatalf("unexpected runs decode: %+v err=%v", runs, err)
	}
	if _, err := decodeJobRuns([]byte(`{"runs":{}}`)); err == nil {
		t.Fatal("expected non-array runs to fail")
	}
	if _, err := decodeJobRun([]byte(`{"id":"run_1","scheduleId":"job_1","status":"success","trigger":"clock","actor":null,"scheduledFor":null,"attempt":0,"hasLogs":false,"startedAt":null,"finishedAt":null,"exitCode":null,"containerId":null,"createdAt":"t"}`)); err == nil {
		t.Fatal("expected attempt 0 to fail")
	}
	if _, err := decodeJobRun([]byte(`{"id":"run_1","scheduleId":"job_1","status":"success","trigger":"clock","actor":null,"scheduledFor":null,"attempt":1,"hasLogs":false,"startedAt":null,"finishedAt":null,"exitCode":null,"containerId":null,"createdAt":"t"}`)); err == nil {
		t.Fatal("expected missing nullable error field to fail")
	}
	if run, err := decodeJobRun([]byte(`{"id":"run_1","scheduleId":"job_1","status":"failed","trigger":"manual","actor":"u","scheduledFor":null,"attempt":2,"hasLogs":false,"startedAt":null,"finishedAt":null,"exitCode":1,"containerId":null,"error":"boom","createdAt":"t"}`)); err != nil || run.Actor == nil || *run.Actor != "u" || run.ExitCode == nil || *run.ExitCode != 1 || run.Error == nil || *run.Error != "boom" {
		t.Fatalf("unexpected job run decode: %+v err=%v", run, err)
	}
}

func TestConfigFlagsJobsErrorNormalization(t *testing.T) {
	resetRuntimeEnv(t)
	forbidden := `{"defined":true,"code":"FORBIDDEN","message":"Workload token lacks required scope: flags.read","data":{"statusCode":403,"code":"FORBIDDEN","message":"Workload token lacks required scope: flags.read","orpcCode":"FORBIDDEN"}}`
	badGateway := `{"defined":true,"code":"BAD_GATEWAY","message":"Could not read job runs: docker down","data":{"statusCode":502,"code":"BAD_GATEWAY","message":"Could not read job runs: docker down","orpcCode":"BAD_GATEWAY"}}`
	fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/flags":
			writeJSONResponse(w, 403, forbidden)
		case "/api/v1/jobs/job_1/runs":
			writeJSONResponse(w, 502, badGateway)
		default:
			writeJSONResponse(w, 404, `{"code":"NOT_FOUND","message":"missing"}`)
		}
	})
	client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
	ctx := context.Background()

	_, err := client.Flags.Evaluate(ctx, FlagsQuery{})
	rerr := runtimeErr(t, err)
	if rerr.Kind != KindHTTP || rerr.Status != 403 || rerr.Code != "FORBIDDEN" || rerr.ORPCCode != "FORBIDDEN" || rerr.Retryable || rerr.RequestID != "req-test" {
		t.Fatalf("unexpected 403 error: %+v", rerr)
	}
	if _, ok := rerr.Details.(map[string]any); !ok {
		t.Fatalf("403 Details = %#v, want map[string]any", rerr.Details)
	}

	_, err = client.Jobs.ListRuns(ctx, "job_1", nil)
	rerr = runtimeErr(t, err)
	if rerr.Kind != KindHTTP || rerr.Status != 502 || rerr.Code != "BAD_GATEWAY" || rerr.ORPCCode != "BAD_GATEWAY" || !rerr.Retryable || rerr.RequestID != "req-test" {
		t.Fatalf("unexpected 502 error: %+v", rerr)
	}
	if _, ok := rerr.Details.(map[string]any); !ok {
		t.Fatalf("502 Details = %#v, want map[string]any", rerr.Details)
	}
}

func TestUnaryHappyPathAndWire(t *testing.T) {
	resetRuntimeEnv(t)
	handler := func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/meta":
			writeJSONResponse(w, 200, `{"protocolVersion":1,"minProtocolVersion":1,"maxProtocolVersion":1,"features":["identity","discovery","logs","metrics"],"futureField":true}`)
		case "/api/v1/meta/whoami":
			writeJSONResponse(w, 200, whoamiJSON)
		case "/api/v1/discovery/services":
			writeJSONResponse(w, 200, `{"services":[{"name":"api","endpoint":"http://api:3000","healthy":true,"replicas":1,"deploymentId":null},{"name":"worker","endpoint":"http://worker:3000","healthy":true,"replicas":2,"deploymentId":"dep-2"}]}`)
		case "/api/v1/discovery/services/worker":
			writeJSONResponse(w, 200, `{"name":"worker","endpoint":"http://worker:3000","healthy":true,"replicas":2,"deploymentId":null}`)
		case "/api/v1/logs":
			writeJSONResponse(w, 200, `{"lines":[{"id":"cid123:t:0","containerId":"cid123","containerName":"worker.1","at":"2026-01-01T00:00:00.000000000Z","stream":"stdout","level":"info","text":"worker ready"}],"truncated":true}`)
		case "/api/v1/metrics":
			writeJSONResponse(w, 200, `{"containers":[{"containerId":"cid123","containerName":"worker.1","cpuUsage":12.34,"memoryUsage":52428800,"memoryLimit":134217728,"at":"2026-01-01T00:00:00.000Z"}],"at":"2026-01-01T00:00:00.000Z"}`)
		default:
			writeJSONResponse(w, 404, `{"code":"NOT_FOUND","message":"missing"}`)
		}
	}
	fs := startServer(t, handler)
	client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
	ctx := context.Background()

	info, err := client.Info(ctx)
	if err != nil {
		t.Fatalf("Info: %v", err)
	}
	if info.ProtocolVersion != 1 || info.MinProtocolVersion != 1 || info.MaxProtocolVersion != 1 || len(info.Features) != 4 || info.Features[0] != "identity" {
		t.Fatalf("unexpected Info: %+v", info)
	}

	who, err := client.Whoami(ctx)
	if err != nil {
		t.Fatalf("Whoami: %v", err)
	}
	if who.WorkloadID != "svc_01:dep_01" || who.ServiceID != "svc_01" || who.DeploymentID != "dep_01" || who.ProjectID != "proj_01" || who.Environment != "production" || who.Node != "node_01" || len(who.Scopes) != 4 || who.ProtocolVersion != 1 {
		t.Fatalf("unexpected Whoami: %+v", who)
	}

	list, err := client.Discovery.List(ctx)
	if err != nil {
		t.Fatalf("Discovery.List: %v", err)
	}
	if len(list.Services) != 2 || list.Services[0].Name != "api" || list.Services[0].DeploymentID != nil || list.Services[1].DeploymentID == nil || *list.Services[1].DeploymentID != "dep-2" {
		t.Fatalf("unexpected ServiceList: %+v", list)
	}

	service, err := client.Discovery.Resolve(ctx, "worker")
	if err != nil {
		t.Fatalf("Discovery.Resolve: %v", err)
	}
	if service.Name != "worker" || service.Endpoint != "http://worker:3000" || !service.Healthy || service.Replicas != 2 || service.DeploymentID != nil {
		t.Fatalf("unexpected Service: %+v", service)
	}

	page, err := client.Logs.Query(ctx, LogsQuery{})
	if err != nil {
		t.Fatalf("Logs.Query: %v", err)
	}
	if page.Lines == nil || len(page.Lines) != 1 || page.Lines[0].Text != "worker ready" || page.Lines[0].ContainerID != "cid123" || page.Lines[0].Stream != "stdout" || page.Lines[0].Level != "info" || !page.Truncated {
		t.Fatalf("unexpected LogsPage: %+v", page)
	}

	snapshot, err := client.Metrics.Snapshot(ctx)
	if err != nil {
		t.Fatalf("Metrics.Snapshot: %v", err)
	}
	if len(snapshot.Containers) != 1 || snapshot.At != "2026-01-01T00:00:00.000Z" || snapshot.Containers[0].CPUUsage != 12.34 || snapshot.Containers[0].MemoryUsage != 52428800 || snapshot.Containers[0].MemoryLimit != 134217728 {
		t.Fatalf("unexpected MetricsSnapshot: %+v", snapshot)
	}

	requests := fs.requestsSnapshot()
	if len(requests) != 6 {
		t.Fatalf("expected 6 requests, got %d", len(requests))
	}
	wantPaths := []string{"/api/v1/meta", "/api/v1/meta/whoami", "/api/v1/discovery/services", "/api/v1/discovery/services/worker", "/api/v1/logs", "/api/v1/metrics"}
	for i, req := range requests {
		if req.method != http.MethodGet {
			t.Fatalf("request %d method = %q", i, req.method)
		}
		if req.path != wantPaths[i] {
			t.Fatalf("request %d path = %q, want %q", i, req.path, wantPaths[i])
		}
		if got := req.header.Get("Authorization"); got != "Bearer "+testToken {
			t.Fatalf("request %d Authorization = %q", i, got)
		}
		if got := req.header.Get("X-Deployer-Runtime-Version"); got != "1" {
			t.Fatalf("request %d runtime version = %q", i, got)
		}
		if got := req.header.Get("Accept"); got != "application/json" {
			t.Fatalf("request %d Accept = %q", i, got)
		}
		if req.host != "deployer" {
			t.Fatalf("request %d Host = %q", i, req.host)
		}
	}
	if requests[4].rawQuery != "" {
		t.Fatalf("logs query without options should omit query params, got %q", requests[4].rawQuery)
	}
}

func TestLogsQueryAndStreamEncodingAndValidation(t *testing.T) {
	resetRuntimeEnv(t)
	handler := func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/logs":
			writeJSONResponse(w, 200, `{"lines":[],"truncated":false}`)
		case "/api/v1/logs/stream":
			startSSE(w, "req-stream")
			_, _ = io.WriteString(w, "event: close\n\n")
		default:
			writeJSONResponse(w, 404, `{"code":"NOT_FOUND","message":"missing"}`)
		}
	}
	fs := startServer(t, handler)
	client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
	ctx := context.Background()

	page, err := client.Logs.Query(ctx, LogsQuery{})
	if err != nil {
		t.Fatalf("Logs.Query: %v", err)
	}
	if page == nil || page.Lines == nil || len(page.Lines) != 0 || page.Truncated {
		t.Fatalf("unexpected empty page: %+v", page)
	}
	requests := fs.requestsSnapshot()
	if len(requests) != 1 || requests[0].rawQuery != "" || requests[0].path != "/api/v1/logs" {
		t.Fatalf("unexpected first request: %+v", requests)
	}

	limit := 2000
	since := time.Date(2026, 1, 1, 5, 0, 0, 123000000, time.FixedZone("plus5", 5*60*60))
	if _, err := client.Logs.Query(ctx, LogsQuery{Limit: &limit, Since: &since}); err != nil {
		t.Fatalf("Logs.Query with options: %v", err)
	}
	requests = fs.requestsSnapshot()
	query, err := url.ParseQuery(requests[len(requests)-1].rawQuery)
	if err != nil {
		t.Fatalf("ParseQuery: %v", err)
	}
	if query.Get("limit") != "2000" || query.Get("since") != "2026-01-01T00:00:00.123Z" {
		t.Fatalf("unexpected query encoding: %v", query)
	}

	before := len(fs.requestsSnapshot())
	zero := 0
	if _, err := client.Logs.Query(ctx, LogsQuery{Limit: &zero}); err == nil {
		t.Fatal("expected validation error for limit 0")
	} else {
		var rerr *RuntimeError
		if errors.As(err, &rerr) {
			t.Fatalf("expected plain validation error, got RuntimeError: %v", err)
		}
	}
	tooBig := 2001
	if _, err := client.Logs.Query(ctx, LogsQuery{Limit: &tooBig}); err == nil {
		t.Fatal("expected validation error for limit 2001")
	}
	tailNeg := -1
	if _, err := client.Logs.Stream(ctx, LogsStreamQuery{Tail: &tailNeg}); err == nil {
		t.Fatal("expected validation error for tail -1")
	}
	tailBig := 2001
	if _, err := client.Logs.Stream(ctx, LogsStreamQuery{Tail: &tailBig}); err == nil {
		t.Fatal("expected validation error for tail 2001")
	}
	if got := len(fs.requestsSnapshot()); got != before {
		t.Fatalf("validation errors must not issue requests: before=%d after=%d", before, got)
	}

	tailZero := 0
	stream, err := client.Logs.Stream(ctx, LogsStreamQuery{Tail: &tailZero, Since: &since})
	if err != nil {
		t.Fatalf("Logs.Stream: %v", err)
	}
	if _, ok, err := stream.Next(); err != nil || ok {
		t.Fatalf("expected clean close event, ok=%v err=%v", ok, err)
	}
	if _, ok, err := stream.Next(); err != nil || ok {
		t.Fatalf("expected false,nil after close event, ok=%v err=%v", ok, err)
	}
	_ = stream.Close()
	requests = fs.requestsSnapshot()
	last := requests[len(requests)-1]
	query, err = url.ParseQuery(last.rawQuery)
	if err != nil {
		t.Fatalf("ParseQuery: %v", err)
	}
	if query.Get("tail") != "0" || query.Get("since") != "2026-01-01T00:00:00.123Z" {
		t.Fatalf("unexpected stream query encoding: %v", query)
	}
	if last.path != "/api/v1/logs/stream" || last.header.Get("Accept") != "text/event-stream" {
		t.Fatalf("unexpected stream request: %+v", last)
	}

	before = len(fs.requestsSnapshot())
	stream2, err := client.Logs.Stream(ctx, LogsStreamQuery{})
	if err != nil {
		t.Fatalf("Logs.Stream nil tail: %v", err)
	}
	if _, ok, err := stream2.Next(); err != nil || ok {
		t.Fatalf("expected clean close event, ok=%v err=%v", ok, err)
	}
	_ = stream2.Close()
	requests = fs.requestsSnapshot()
	if len(requests) != before+1 || requests[len(requests)-1].rawQuery != "" {
		t.Fatalf("nil tail should omit query params: %+v", requests[len(requests)-1])
	}
}

func TestDiscoveryResolveEscapesPathSegment(t *testing.T) {
	resetRuntimeEnv(t)
	fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("X-Deployer-Runtime-Version", "1")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = io.WriteString(w, `{"defined":false,"code":"BAD_REQUEST","message":"Input validation failed","data":{"issues":[{"message":"bad name"}]}}`)
	})
	client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
	_, err := client.Discovery.Resolve(context.Background(), "bad/name")
	rerr := runtimeErr(t, err)
	if rerr.Status != 400 || rerr.Code != "BAD_REQUEST" {
		t.Fatalf("expected server 400 BAD_REQUEST, got %+v", rerr)
	}
	requests := fs.requestsSnapshot()
	if len(requests) != 1 || !strings.Contains(requests[0].requestURI, "/api/v1/discovery/services/bad%2Fname") {
		t.Fatalf("expected escaped path on wire, got %+v", requests)
	}
}

type httpErrorCase struct {
	name        string
	status      int
	body        string
	headerReqID string
	wantCode    string
	wantORPC    string
	wantReqID   string
	wantRetry   bool
	wantDetails bool
	wantMessage []string
	wantNoToken bool
	wantSnippet string
}

func TestHTTPErrorNormalization(t *testing.T) {
	redactionBody := fmt.Sprintf(`{"defined":false,"code":"BAD_GATEWAY","message":"boom %s and Bearer leakme123","data":{"statusCode":502,"code":"BAD_GATEWAY","message":"data msg","orpcCode":"BAD_GATEWAY","detail":"Authorization: Bearer %s","key":"x-api-key: leakme456"}}`, testToken, testToken)
	cases := []httpErrorCase{
		{"transport401", 401, `{"code":"UNAUTHENTICATED","message":"A valid workload token is required.","requestId":"body-401"}`, "hdr-401", "UNAUTHENTICATED", "", "body-401", false, false, []string{"A valid workload token is required.", "UNAUTHENTICATED"}, false, ""},
		{"contract403", 403, `{"defined":true,"code":"FORBIDDEN","message":"Workload token lacks required scope: logs.read","data":{"statusCode":403,"code":"FORBIDDEN","message":"Workload token lacks required scope: logs.read","orpcCode":"FORBIDDEN"}}`, "hdr-403", "FORBIDDEN", "FORBIDDEN", "hdr-403", false, true, []string{"Workload token lacks required scope: logs.read"}, false, ""},
		{"unknown404", 404, `{"defined":true,"code":"NOT_FOUND","message":"Unknown service: 'nope'","data":{"statusCode":404,"code":"NOT_FOUND","message":"Unknown service: 'nope'","orpcCode":"NOT_FOUND"}}`, "hdr-404", "NOT_FOUND", "NOT_FOUND", "hdr-404", false, true, []string{"Unknown service: 'nope'"}, false, ""},
		{"validation400", 400, `{"defined":false,"code":"BAD_REQUEST","message":"Input validation failed","data":{"issues":[{"message":"limit too small"}]}}`, "hdr-400", "BAD_REQUEST", "", "hdr-400", false, true, []string{"Input validation failed"}, false, ""},
		{"badGateway502", 502, `{"defined":true,"code":"BAD_GATEWAY","message":"Could not read logs for deployment 'dep': engine failed","data":{"statusCode":502,"code":"BAD_GATEWAY","message":"Could not read logs for deployment 'dep': engine failed","orpcCode":"BAD_GATEWAY"}}`, "hdr-502", "BAD_GATEWAY", "BAD_GATEWAY", "hdr-502", true, true, []string{"engine failed"}, false, ""},
		{"secret500", 500, `{"code":"WORKLOAD_TOKEN_SECRET_UNAVAILABLE","message":"The workload runtime door cannot verify tokens: this node has no platform secret.","requestId":"body-500"}`, "hdr-500", "WORKLOAD_TOKEN_SECRET_UNAVAILABLE", "", "body-500", true, false, []string{"no platform secret"}, false, ""},
		{"payload413", 413, `{"defined":false,"code":"PAYLOAD_TOO_LARGE","message":"Payload Too Large"}`, "hdr-413", "PAYLOAD_TOO_LARGE", "", "hdr-413", false, false, []string{"Payload Too Large"}, false, ""},
		{"notImplemented501", 501, `{"code":"NOT_IMPLEMENTED","message":"not implemented"}`, "hdr-501", "NOT_IMPLEMENTED", "", "hdr-501", false, false, []string{"not implemented"}, false, ""},
		{"tooMany429", 429, `{"code":"RATE_LIMITED","message":"slow down"}`, "hdr-429", "RATE_LIMITED", "", "hdr-429", true, false, []string{"slow down"}, false, ""},
		{"nonJSON502", 502, "upstream gateway failed\nplain", "hdr-plain", "", "", "hdr-plain", true, false, nil, false, "upstream gateway failed plain"},
		{"malformed200", 200, `{"protocolVersion":`, "hdr-malformed", "MALFORMED_RESPONSE", "", "hdr-malformed", false, false, []string{"could not read"}, false, ""},
		{"missingField200", 200, `{"protocolVersion":1,"minProtocolVersion":1,"maxProtocolVersion":1}`, "hdr-missing", "MALFORMED_RESPONSE", "", "hdr-missing", false, false, []string{"could not read"}, false, ""},
		{"redaction502", 502, redactionBody, "hdr-redact", "BAD_GATEWAY", "BAD_GATEWAY", "hdr-redact", true, true, []string{"[REDACTED]"}, true, ""},
	}
	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			resetRuntimeEnv(t)
			fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				if tc.headerReqID != "" {
					w.Header().Set("X-Request-Id", tc.headerReqID)
				}
				if tc.status >= 200 && tc.status < 300 {
					w.Header().Set("X-Deployer-Runtime-Version", "1")
				}
				w.WriteHeader(tc.status)
				_, _ = io.WriteString(w, tc.body)
			})
			client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
			_, err := client.Info(context.Background())
			rerr := runtimeErr(t, err)
			if rerr.Kind != KindHTTP {
				t.Fatalf("Kind = %q, want http", rerr.Kind)
			}
			if rerr.Status != tc.status {
				t.Fatalf("Status = %d, want %d", rerr.Status, tc.status)
			}
			if rerr.Code != tc.wantCode {
				t.Fatalf("Code = %q, want %q", rerr.Code, tc.wantCode)
			}
			if rerr.ORPCCode != tc.wantORPC {
				t.Fatalf("ORPCCode = %q, want %q", rerr.ORPCCode, tc.wantORPC)
			}
			if rerr.RequestID != tc.wantReqID {
				t.Fatalf("RequestID = %q, want %q", rerr.RequestID, tc.wantReqID)
			}
			if rerr.Retryable != tc.wantRetry {
				t.Fatalf("Retryable = %v, want %v", rerr.Retryable, tc.wantRetry)
			}
			if tc.wantDetails {
				if _, ok := rerr.Details.(map[string]any); !ok {
					t.Fatalf("Details = %#v, want map[string]any", rerr.Details)
				}
			}
			for _, substring := range tc.wantMessage {
				if !strings.Contains(rerr.Message, substring) {
					t.Fatalf("Message %q does not contain %q", rerr.Message, substring)
				}
			}
			if tc.wantSnippet != "" && !strings.Contains(rerr.Message, tc.wantSnippet) {
				t.Fatalf("Message %q does not contain snippet %q", rerr.Message, tc.wantSnippet)
			}
			if rerr.Error() != rerr.Message {
				t.Fatalf("Error() != Message")
			}
			if tc.wantNoToken {
				detailsText := fmt.Sprintf("%v", rerr.Details)
				if strings.Contains(rerr.Message, testToken) || strings.Contains(detailsText, testToken) {
					t.Fatalf("token leaked: message=%q details=%v", rerr.Message, rerr.Details)
				}
				for _, leaked := range []string{"leakme123", "leakme456"} {
					if strings.Contains(rerr.Message, leaked) || strings.Contains(detailsText, leaked) {
						t.Fatalf("credential %q leaked: message=%q details=%v", leaked, rerr.Message, rerr.Details)
					}
				}
			}
		})
	}
}

func TestResponseVersionHeaderValidation(t *testing.T) {
	t.Run("missing-unary", func(t *testing.T) {
		resetRuntimeEnv(t)
		fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("X-Request-Id", "req-version")
			w.WriteHeader(200)
			_, _ = io.WriteString(w, infoJSON)
		})
		client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
		_, err := client.Info(context.Background())
		rerr := runtimeErr(t, err)
		if rerr.Kind != KindProtocol || rerr.ExpectedVersion != "1" || rerr.ActualVersion != "" || rerr.Retryable {
			t.Fatalf("unexpected protocol error: %+v", rerr)
		}
		if !strings.Contains(rerr.Message, "did not declare a protocol version") {
			t.Fatalf("unexpected message: %q", rerr.Message)
		}
	})

	t.Run("mismatch-unary", func(t *testing.T) {
		resetRuntimeEnv(t)
		fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("X-Deployer-Runtime-Version", "2")
			w.WriteHeader(200)
			_, _ = io.WriteString(w, infoJSON)
		})
		client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
		_, err := client.Info(context.Background())
		rerr := runtimeErr(t, err)
		if rerr.Kind != KindProtocol || rerr.ExpectedVersion != "1" || rerr.ActualVersion != "2" || rerr.Retryable {
			t.Fatalf("unexpected protocol error: %+v", rerr)
		}
		if !strings.Contains(rerr.Message, "declared protocol 2") {
			t.Fatalf("unexpected message: %q", rerr.Message)
		}
	})

	t.Run("mismatch-sse", func(t *testing.T) {
		resetRuntimeEnv(t)
		fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/event-stream")
			w.Header().Set("X-Deployer-Runtime-Version", "2")
			w.WriteHeader(200)
			_, _ = io.WriteString(w, "event: close\n\n")
		})
		client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
		stream, err := client.Logs.Stream(context.Background(), LogsStreamQuery{})
		rerr := runtimeErr(t, err)
		if stream != nil {
			t.Fatal("expected nil stream on protocol error")
		}
		if rerr.Kind != KindProtocol || rerr.ExpectedVersion != "1" || rerr.ActualVersion != "2" || rerr.Retryable {
			t.Fatalf("unexpected protocol error: %+v", rerr)
		}
	})
}

func TestRedirectNotFollowed(t *testing.T) {
	resetRuntimeEnv(t)
	fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v1/meta" {
			w.Header().Set("Location", "http://deployer/api/v1/other")
			w.Header().Set("X-Request-Id", "req-redirect")
			w.WriteHeader(http.StatusFound)
			_, _ = io.WriteString(w, `{"code":"FOUND","message":"moved"}`)
			return
		}
		writeJSONResponse(w, 200, infoJSON)
	})
	client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
	_, err := client.Info(context.Background())
	rerr := runtimeErr(t, err)
	if rerr.Kind != KindHTTP || rerr.Status != http.StatusFound || rerr.Code != "FOUND" || rerr.Retryable {
		t.Fatalf("unexpected redirect error: %+v", rerr)
	}
	if len(fs.requestsSnapshot()) != 1 {
		t.Fatalf("redirect should not be followed, requests=%d", len(fs.requestsSnapshot()))
	}
}

func TestOptionsPrecedenceAndEnvironment(t *testing.T) {
	fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
		writeJSONResponse(w, 200, infoJSON)
	})
	lastRequest := func() recordedRequest {
		requests := fs.requestsSnapshot()
		return requests[len(requests)-1]
	}

	t.Run("env-trimmed", func(t *testing.T) {
		resetRuntimeEnv(t)
		t.Setenv("DEPLOYER_RUNTIME_SOCKET", " \t"+fs.socketPath+" \n")
		t.Setenv("DEPLOYER_RUNTIME_TOKEN", " env-token-123 ")
		t.Setenv("DEPLOYER_RUNTIME_PROTOCOL", " 1 ")
		client := newTestClient(t, Options{})
		if !client.IsAvailable() {
			t.Fatal("expected IsAvailable true")
		}
		if _, err := client.Info(context.Background()); err != nil {
			t.Fatalf("Info: %v", err)
		}
		if got := lastRequest().header.Get("Authorization"); got != "Bearer env-token-123" {
			t.Fatalf("Authorization = %q", got)
		}
	})

	t.Run("explicit-wins", func(t *testing.T) {
		resetRuntimeEnv(t)
		t.Setenv("DEPLOYER_RUNTIME_SOCKET", "/tmp/does-not-exist-env.sock")
		t.Setenv("DEPLOYER_RUNTIME_TOKEN", "env-token-ignored")
		client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: "explicit-token-456"})
		if !client.IsAvailable() {
			t.Fatal("expected IsAvailable true")
		}
		if _, err := client.Info(context.Background()); err != nil {
			t.Fatalf("Info: %v", err)
		}
		if got := lastRequest().header.Get("Authorization"); got != "Bearer explicit-token-456" {
			t.Fatalf("Authorization = %q", got)
		}
	})

	t.Run("blank-env", func(t *testing.T) {
		resetRuntimeEnv(t)
		t.Setenv("DEPLOYER_RUNTIME_SOCKET", "   ")
		t.Setenv("DEPLOYER_RUNTIME_TOKEN", "\t")
		t.Setenv("DEPLOYER_RUNTIME_PROTOCOL", "   ")
		client := newTestClient(t, Options{})
		if client.IsAvailable() {
			t.Fatal("expected IsAvailable false")
		}
		_, err := client.Info(context.Background())
		rerr := runtimeErr(t, err)
		if rerr.Kind != KindPlatformAbsent || rerr.EnvVar != "DEPLOYER_RUNTIME_SOCKET" || rerr.Retryable {
			t.Fatalf("unexpected error: %+v", rerr)
		}
	})

	t.Run("timeout-validation", func(t *testing.T) {
		resetRuntimeEnv(t)
		negative := -time.Millisecond
		if _, err := NewClient(Options{Timeout: &negative}); err == nil {
			t.Fatal("expected negative timeout to fail")
		}
		zero := time.Duration(0)
		client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken, Timeout: &zero})
		if !client.IsAvailable() {
			t.Fatal("expected IsAvailable true with zero timeout")
		}
		if _, err := client.Info(context.Background()); err != nil {
			t.Fatalf("Info with zero timeout: %v", err)
		}
	})
}

func TestTokenFileFallbackAndRotation(t *testing.T) {
	resetRuntimeEnv(t)
	fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
		writeJSONResponse(w, 200, whoamiJSON)
	})
	dir, err := os.MkdirTemp("/tmp", "dr-tok-")
	if err != nil {
		t.Fatalf("MkdirTemp: %v", err)
	}
	t.Cleanup(func() {
		_ = os.RemoveAll(dir)
	})
	tokenPath := filepath.Join(dir, "token")
	writeToken := func(value string) {
		if err := os.WriteFile(tokenPath, []byte(value), 0o600); err != nil {
			t.Fatalf("write token file: %v", err)
		}
	}
	lastAuth := func() string {
		requests := fs.requestsSnapshot()
		return requests[len(requests)-1].header.Get("Authorization")
	}
	ctx := context.Background()

	writeToken(" file-token-one \n")
	client := newTestClient(t, Options{SocketPath: fs.socketPath, TokenFile: tokenPath})
	if !client.IsAvailable() {
		t.Fatal("expected IsAvailable true")
	}
	if _, err := client.Whoami(ctx); err != nil {
		t.Fatalf("Whoami: %v", err)
	}
	if got := lastAuth(); got != "Bearer file-token-one" {
		t.Fatalf("Authorization = %q", got)
	}

	writeToken("file-token-two\n")
	if !client.IsAvailable() {
		t.Fatal("expected IsAvailable true after rotation")
	}
	if _, err := client.Whoami(ctx); err != nil {
		t.Fatalf("Whoami after rotation: %v", err)
	}
	if got := lastAuth(); got != "Bearer file-token-two" {
		t.Fatalf("Authorization after rotation = %q", got)
	}

	writeToken("  \n\n")
	if client.IsAvailable() {
		t.Fatal("blank token file should not be available")
	}
	before := len(fs.requestsSnapshot())
	_, err = client.Whoami(ctx)
	rerr := runtimeErr(t, err)
	if rerr.Kind != KindPlatformAbsent || rerr.EnvVar != "DEPLOYER_RUNTIME_TOKEN" || rerr.Retryable {
		t.Fatalf("expected platform-absent token error, got %+v", rerr)
	}
	if len(fs.requestsSnapshot()) != before {
		t.Fatal("missing token must not issue a request")
	}

	if err := os.Remove(tokenPath); err != nil {
		t.Fatalf("Remove: %v", err)
	}
	if client.IsAvailable() {
		t.Fatal("missing token file should not be available")
	}
	_, err = client.Whoami(ctx)
	rerr = runtimeErr(t, err)
	if rerr.Kind != KindPlatformAbsent || rerr.EnvVar != "DEPLOYER_RUNTIME_TOKEN" {
		t.Fatalf("expected platform-absent token error, got %+v", rerr)
	}

	writeToken("file-token-three\n")
	explicit := newTestClient(t, Options{SocketPath: fs.socketPath, Token: "explicit-token-789", TokenFile: tokenPath})
	if !explicit.IsAvailable() {
		t.Fatal("expected explicit token client available")
	}
	if _, err := explicit.Whoami(ctx); err != nil {
		t.Fatalf("Whoami explicit: %v", err)
	}
	if got := lastAuth(); got != "Bearer explicit-token-789" {
		t.Fatalf("Authorization = %q", got)
	}

	t.Setenv("DEPLOYER_RUNTIME_TOKEN", "env-token-abc")
	envClient := newTestClient(t, Options{SocketPath: fs.socketPath, TokenFile: tokenPath})
	if _, err := envClient.Whoami(ctx); err != nil {
		t.Fatalf("Whoami env token: %v", err)
	}
	if got := lastAuth(); got != "Bearer env-token-abc" {
		t.Fatalf("Authorization = %q", got)
	}

	t.Setenv("DEPLOYER_RUNTIME_TOKEN", "   ")
	fileClient := newTestClient(t, Options{SocketPath: fs.socketPath, TokenFile: tokenPath})
	if _, err := fileClient.Whoami(ctx); err != nil {
		t.Fatalf("Whoami blank env fallback: %v", err)
	}
	if got := lastAuth(); got != "Bearer file-token-three" {
		t.Fatalf("Authorization = %q", got)
	}
}

func TestProtocolEnvironmentResolution(t *testing.T) {
	fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
		writeJSONResponse(w, 200, infoJSON)
	})

	t.Run("mismatch", func(t *testing.T) {
		resetRuntimeEnv(t)
		t.Setenv("DEPLOYER_RUNTIME_PROTOCOL", "2")
		client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
		if client.IsAvailable() {
			t.Fatal("expected IsAvailable false on protocol mismatch")
		}
		before := len(fs.requestsSnapshot())
		_, err := client.Info(context.Background())
		rerr := runtimeErr(t, err)
		if rerr.Kind != KindProtocol || rerr.ExpectedVersion != "1" || rerr.ActualVersion != "2" || rerr.Retryable {
			t.Fatalf("unexpected error: %+v", rerr)
		}
		if len(fs.requestsSnapshot()) != before {
			t.Fatal("protocol mismatch must not issue a request")
		}
	})

	t.Run("unparsable", func(t *testing.T) {
		resetRuntimeEnv(t)
		t.Setenv("DEPLOYER_RUNTIME_PROTOCOL", "two")
		client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
		if client.IsAvailable() {
			t.Fatal("expected IsAvailable false on unparsable protocol")
		}
		_, err := client.Info(context.Background())
		rerr := runtimeErr(t, err)
		if rerr.Kind != KindProtocol || rerr.ActualVersion != "two" || rerr.Retryable {
			t.Fatalf("unexpected error: %+v", rerr)
		}
	})

	t.Run("leading-integer", func(t *testing.T) {
		resetRuntimeEnv(t)
		t.Setenv("DEPLOYER_RUNTIME_PROTOCOL", "1junk")
		client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
		if !client.IsAvailable() {
			t.Fatal("expected parseInt-like leading integer 1 to be accepted")
		}
		if _, err := client.Info(context.Background()); err != nil {
			t.Fatalf("Info: %v", err)
		}
	})
}

func TestAbsentPlatformAndConstructorLaziness(t *testing.T) {
	fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
		writeJSONResponse(w, 200, infoJSON)
	})

	resetRuntimeEnv(t)
	client := newTestClient(t, Options{})
	if client.IsAvailable() {
		t.Fatal("expected IsAvailable false without socket")
	}
	_, err := client.Info(context.Background())
	rerr := runtimeErr(t, err)
	if rerr.Kind != KindPlatformAbsent || rerr.EnvVar != "DEPLOYER_RUNTIME_SOCKET" || rerr.Retryable {
		t.Fatalf("unexpected error: %+v", rerr)
	}
	wantMessage := "This app is not running on Deployer: DEPLOYER_RUNTIME_SOCKET is not set; set DEPLOYER_RUNTIME_SOCKET to the value the runtime injects, or pass SocketPath/Token to NewClient."
	if rerr.Message != wantMessage {
		t.Fatalf("Message = %q, want %q", rerr.Message, wantMessage)
	}

	resetRuntimeEnv(t)
	tokenless := newTestClient(t, Options{SocketPath: fs.socketPath, TokenFile: filepath.Join(fs.dir, "missing-token")})
	if tokenless.IsAvailable() {
		t.Fatal("expected IsAvailable false without token")
	}
	before := len(fs.requestsSnapshot())
	_, err = tokenless.Info(context.Background())
	rerr = runtimeErr(t, err)
	if rerr.Kind != KindPlatformAbsent || rerr.EnvVar != "DEPLOYER_RUNTIME_TOKEN" || rerr.Retryable {
		t.Fatalf("unexpected error: %+v", rerr)
	}
	if len(fs.requestsSnapshot()) != before {
		t.Fatal("missing token must not issue a request")
	}

	resetRuntimeEnv(t)
	negative := -time.Second
	if _, err := NewClient(Options{Timeout: &negative}); err == nil {
		t.Fatal("expected NewClient to reject negative timeout")
	}
}

func TestSocketPathErrors(t *testing.T) {
	resetRuntimeEnv(t)
	dir, err := os.MkdirTemp("/tmp", "dr-paths-")
	if err != nil {
		t.Fatalf("MkdirTemp: %v", err)
	}
	t.Cleanup(func() {
		_ = os.RemoveAll(dir)
	})
	regularPath := filepath.Join(dir, "regular")
	if err := os.WriteFile(regularPath, []byte("not a socket"), 0o600); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	tooLong := "/" + strings.Repeat("a", 120) + "/s.sock"
	missing := filepath.Join(dir, "missing.sock")
	cases := []struct {
		name     string
		path     string
		wantErr  string
		contains string
	}{
		{"missing", missing, "ENOENT", "No Unix socket exists at"},
		{"not-socket", regularPath, "ENOTSOCK", "not a Unix socket"},
		{"too-long", tooLong, "ENAMETOOLONG", "ENAMETOOLONG"},
		{"relative", "relative.sock", "EINVAL", "absolute"},
		{"trailing-slash", filepath.Join(dir, "x.sock") + "/", "EINVAL", "must not end"},
		{"nul", "/tmp/bad\x00sock", "EINVAL", "NUL"},
	}
	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			resetRuntimeEnv(t)
			client := newTestClient(t, Options{SocketPath: tc.path, Token: testToken})
			if client.IsAvailable() {
				t.Fatal("expected IsAvailable false")
			}
			_, err := client.Info(context.Background())
			rerr := runtimeErr(t, err)
			if rerr.Kind != KindNetwork || rerr.Errno != tc.wantErr || !rerr.Retryable || rerr.SocketPath != tc.path {
				t.Fatalf("unexpected error: %+v", rerr)
			}
			if !strings.Contains(rerr.Message, tc.contains) {
				t.Fatalf("Message %q does not contain %q", rerr.Message, tc.contains)
			}
			if strings.Contains(rerr.Message, testToken) {
				t.Fatalf("token leaked in message: %q", rerr.Message)
			}
			if tc.wantErr == "ENOENT" {
				want := fmt.Sprintf("No Unix socket exists at %q (ENOENT).", tc.path)
				if rerr.Message != want {
					t.Fatalf("Message = %q, want %q", rerr.Message, want)
				}
			}
		})
	}
}

func TestDecodersValidateRequiredFields(t *testing.T) {
	if _, err := decodeInfo([]byte(`{"protocolVersion":1,"minProtocolVersion":1,"maxProtocolVersion":1}`)); err == nil {
		t.Fatal("expected missing features to fail")
	}
	if _, err := decodeWhoami([]byte(`{}`)); err == nil {
		t.Fatal("expected empty whoami to fail")
	}
	if _, err := decodeService([]byte(`{"name":"worker","endpoint":"http://worker:3000","healthy":true,"replicas":0}`)); err == nil {
		t.Fatal("expected missing deploymentId to fail")
	}
	service, err := decodeService([]byte(`{"name":"worker","endpoint":"http://worker:3000","healthy":true,"replicas":0,"deploymentId":null}`))
	if err != nil || service.DeploymentID != nil {
		t.Fatalf("unexpected service decode: %+v err=%v", service, err)
	}
	list, err := decodeServiceList([]byte(`{"services":[]}`))
	if err != nil || list.Services == nil || len(list.Services) != 0 {
		t.Fatalf("expected non-nil empty service list, got %+v err=%v", list, err)
	}
	if _, err := decodeLogsPage([]byte(`{"lines":[],"truncated":false}`)); err != nil {
		t.Fatalf("decodeLogsPage: %v", err)
	}
	if _, err := decodeLogsPage([]byte(`{"lines":[{"id":"x"}],"truncated":false}`)); err == nil {
		t.Fatal("expected malformed log line to fail")
	}
	if _, err := decodeLogLine([]byte(`{"id":"x","containerId":"c","containerName":"n","at":"t","stream":"stdout","level":"info"}`)); err == nil {
		t.Fatal("expected missing text to fail")
	}
	if _, err := decodeMetricsSnapshot([]byte(`{"containers":[],"at":"t"}`)); err != nil {
		t.Fatalf("decodeMetricsSnapshot: %v", err)
	}
	if _, err := decodeMetricsSnapshot([]byte(`{"containers":[{"containerId":"c","containerName":"n","cpuUsage":1,"memoryUsage":2,"memoryLimit":3}],"at":"t"}`)); err == nil {
		t.Fatal("expected container missing at to fail")
	}
}

func TestRedaction(t *testing.T) {
	token := "tok_secret_abc123"
	inputs := []string{
		"prefix " + token + " suffix",
		"Bearer abcdef123456",
		"Basic dXNlcjpwYXNz",
		"authorization: secretvalue",
		"x-api-key: keyvalue",
		"Authorization: Bearer " + token,
	}
	for _, input := range inputs {
		got := redactString(input, token)
		for _, leaked := range []string{token, "abcdef123456", "dXNlcjpwYXNz", "secretvalue", "keyvalue"} {
			if strings.Contains(got, leaked) {
				t.Fatalf("redaction leaked %q from %q: %q", leaked, input, got)
			}
		}
		if !strings.Contains(got, "[REDACTED]") {
			t.Fatalf("expected [REDACTED] in %q", got)
		}
	}
	value := redactValue(map[string]any{"a": "token " + token, "b": []any{"Bearer xyz12345", 42}}, token)
	text := fmt.Sprintf("%v", value)
	if strings.Contains(text, token) || strings.Contains(text, "xyz12345") {
		t.Fatalf("nested redaction leaked: %v", value)
	}
}

func TestParseLeadingInt(t *testing.T) {
	cases := []struct {
		input string
		want  int
		ok    bool
	}{
		{"1", 1, true},
		{"1junk", 1, true},
		{"01", 1, true},
		{"+2", 2, true},
		{"-1", -1, true},
		{"2.5", 2, true},
		{"", 0, false},
		{"abc", 0, false},
		{"+", 0, false},
	}
	for _, tc := range cases {
		got, ok := parseLeadingInt(tc.input)
		if ok != tc.ok || (ok && got != tc.want) {
			t.Fatalf("parseLeadingInt(%q) = (%d, %v), want (%d, %v)", tc.input, got, ok, tc.want, tc.ok)
		}
	}
}
