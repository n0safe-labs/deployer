package runtime

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

// Info is the runtime protocol range and advertised features returned by meta.info.
type Info struct {
	// ProtocolVersion is the runtime's preferred protocol major.
	ProtocolVersion int `json:"protocolVersion"`
	// MinProtocolVersion is the lowest protocol major the runtime accepts.
	MinProtocolVersion int `json:"minProtocolVersion"`
	// MaxProtocolVersion is the highest protocol major the runtime accepts.
	MaxProtocolVersion int `json:"maxProtocolVersion"`
	// Features lists the runtime features the agent advertises.
	Features []string `json:"features"`
}

// Whoami is the workload identity returned by meta.whoami.
type Whoami struct {
	// WorkloadID is the composite workload identity, "<serviceId>:<deploymentId>".
	WorkloadID string `json:"workloadId"`
	// ServiceID is the service id from the workload token.
	ServiceID string `json:"serviceId"`
	// DeploymentID is the deployment id from the workload token.
	DeploymentID string `json:"deploymentId"`
	// ProjectID is the project id from the workload token, or "" when absent.
	ProjectID string `json:"projectId"`
	// Environment is the environment name from the workload token.
	Environment string `json:"environment"`
	// Node is the runtime node identity.
	Node string `json:"node"`
	// Scopes are the scopes carried by the workload token.
	Scopes []string `json:"scopes"`
	// ProtocolVersion is the runtime protocol major.
	ProtocolVersion int `json:"protocolVersion"`
}

// Service is one runtime service row in the mesh directory.
type Service struct {
	// Name is the service's DNS label name.
	Name string `json:"name"`
	// Endpoint is the selected replica endpoint.
	Endpoint string `json:"endpoint"`
	// Healthy reports whether the service is healthy.
	Healthy bool `json:"healthy"`
	// Replicas is the number of live replicas.
	Replicas int `json:"replicas"`
	// DeploymentID is the optional deployment id, nil when null on the wire.
	DeploymentID *string `json:"deploymentId"`
}

// ServiceList is the response of discovery.list.
type ServiceList struct {
	// Services contains every service visible in the mesh directory.
	Services []Service `json:"services"`
}

// LogLine is one container log line.
type LogLine struct {
	// ID uniquely identifies the line within the deployment's log stream.
	ID string `json:"id"`
	// ContainerID is the Docker container id.
	ContainerID string `json:"containerId"`
	// ContainerName is the container name.
	ContainerName string `json:"containerName"`
	// At is the ISO 8601 log timestamp.
	At string `json:"at"`
	// Stream is "stdout" or "stderr".
	Stream string `json:"stream"`
	// Level is "info", "warn", or "error".
	Level string `json:"level"`
	// Text is the log line text.
	Text string `json:"text"`
}

// LogsPage is one bounded page of merged log lines.
type LogsPage struct {
	// Lines are the log lines ordered by the runtime.
	Lines []LogLine `json:"lines"`
	// Truncated reports whether older lines were dropped to fit the limit.
	Truncated bool `json:"truncated"`
}

// ContainerMetrics is one container resource sample.
type ContainerMetrics struct {
	// ContainerID is the Docker container id.
	ContainerID string `json:"containerId"`
	// ContainerName is the container name.
	ContainerName string `json:"containerName"`
	// CPUUsage is CPU usage as a percentage of host CPU.
	CPUUsage float64 `json:"cpuUsage"`
	// MemoryUsage is memory usage in bytes.
	MemoryUsage float64 `json:"memoryUsage"`
	// MemoryLimit is the memory limit in bytes.
	MemoryLimit float64 `json:"memoryLimit"`
	// At is the ISO 8601 sample time.
	At string `json:"at"`
}

// MetricsSnapshot is a resource snapshot for the caller's deployment.
type MetricsSnapshot struct {
	// Containers holds one sample per readable container.
	Containers []ContainerMetrics `json:"containers"`
	// At is the ISO 8601 snapshot time.
	At string `json:"at"`
}

// ConfigVariable is one resolved variable in the workload config snapshot.
type ConfigVariable struct {
	// Key is the environment variable name.
	Key string `json:"key"`
	// Source is the layer that supplied the value.
	Source string `json:"source"`
	// Scope is "build", "runtime", or "both".
	Scope string `json:"scope"`
	// Secret reports whether the value is withheld.
	Secret bool `json:"secret"`
	// Value is the resolved value, or nil when secret or unset.
	Value *string `json:"value"`
}

// ConfigSnapshot is the resolved configuration returned by config.get.
type ConfigSnapshot struct {
	// DeploymentID is the deployment id from the workload token.
	DeploymentID string `json:"deploymentId"`
	// ServiceID is the service id from the workload token.
	ServiceID string `json:"serviceId"`
	// ProjectID is the project id from the workload token.
	ProjectID string `json:"projectId"`
	// Environment is the environment name.
	Environment string `json:"environment"`
	// EnvironmentID is the environment id.
	EnvironmentID string `json:"environmentId"`
	// EnvironmentName is the environment display name.
	EnvironmentName string `json:"environmentName"`
	// EnvironmentKind is the environment kind.
	EnvironmentKind string `json:"environmentKind"`
	// Variables are the resolved variables for the deployment.
	Variables []ConfigVariable `json:"variables"`
	// GeneratedAt is the ISO 8601 snapshot time.
	GeneratedAt string `json:"generatedAt"`
}

// FlagEvaluation is one evaluated feature flag.
type FlagEvaluation struct {
	// Key is the flag key.
	Key string `json:"key"`
	// Value is the evaluated value: bool, string, number, object, or array.
	Value any `json:"value"`
	// Kind is "boolean", "string", "number", or "json".
	Kind string `json:"kind"`
	// Source is "flag" or "fallback".
	Source string `json:"source"`
	// Reason is why the value was chosen.
	Reason string `json:"reason"`
	// FlagID is the winning flag id, or nil for a fallback.
	FlagID *string `json:"flagId"`
	// ScopeKind is the winning scope kind, or nil for a fallback.
	ScopeKind *string `json:"scopeKind"`
}

// FlagsEvaluations is the response of flags.evaluate.
type FlagsEvaluations struct {
	// Evaluations are the evaluated flags in request order.
	Evaluations []FlagEvaluation `json:"evaluations"`
	// GeneratedAt is the ISO 8601 evaluation time.
	GeneratedAt string `json:"generatedAt"`
}

// JobStep is one ordered step of a multi-step job schedule.
type JobStep struct {
	// Name is the step name.
	Name string `json:"name"`
	// Image is the optional step image.
	Image *string `json:"image"`
	// Command is the optional step command.
	Command *string `json:"command"`
	// TimeoutSeconds is the optional step timeout.
	TimeoutSeconds *int `json:"timeoutSeconds"`
}

// JobSchedule is one job schedule definition returned by jobs.list.
type JobSchedule struct {
	// ID is the schedule id.
	ID string `json:"id"`
	// ServiceID is the owning service id.
	ServiceID string `json:"serviceId"`
	// Name is the schedule name.
	Name string `json:"name"`
	// Enabled reports whether the schedule is enabled.
	Enabled bool `json:"enabled"`
	// Kind is "cron" or "interval".
	Kind string `json:"kind"`
	// Expression is the cron or interval expression.
	Expression string `json:"expression"`
	// Timezone is the schedule timezone.
	Timezone string `json:"timezone"`
	// Overlap is "skip", "allow", or "replace".
	Overlap string `json:"overlap"`
	// Command is the single-command value, or nil when steps are used.
	Command *string `json:"command"`
	// Steps is the ordered multi-step list, or nil when absent.
	Steps []JobStep `json:"steps"`
	// Retries is the retry count.
	Retries int `json:"retries"`
	// PausedAt is the pause timestamp, or nil when not paused.
	PausedAt *string `json:"pausedAt"`
	// PausedBy is the actor that paused the schedule, or nil.
	PausedBy *string `json:"pausedBy"`
	// MissedRunPolicy is "skip" or "run_once".
	MissedRunPolicy string `json:"missedRunPolicy"`
	// RetryBackoffSeconds is the retry backoff in seconds.
	RetryBackoffSeconds int `json:"retryBackoffSeconds"`
	// TimeoutSeconds is the run timeout in seconds.
	TimeoutSeconds int `json:"timeoutSeconds"`
	// TTLSeconds is the run ttl in seconds.
	TTLSeconds int `json:"ttlSeconds"`
	// RowVersion is the optimistic-concurrency row version.
	RowVersion int `json:"rowVersion"`
	// Refusal is the latest scheduling refusal, or nil.
	Refusal *string `json:"refusal"`
	// NextRunAt is the next scheduled run time, or nil.
	NextRunAt *string `json:"nextRunAt"`
	// CreatedAt is the ISO 8601 creation time.
	CreatedAt string `json:"createdAt"`
	// UpdatedAt is the ISO 8601 update time.
	UpdatedAt string `json:"updatedAt"`
}

// JobRun is one recorded execution returned by jobs.listRuns.
type JobRun struct {
	// ID is the run id.
	ID string `json:"id"`
	// ScheduleID is the owning schedule id.
	ScheduleID string `json:"scheduleId"`
	// Status is "queued", "running", "success", "failed", or "skipped".
	Status string `json:"status"`
	// Trigger is "clock", "manual", or "webhook".
	Trigger string `json:"trigger"`
	// Actor is the triggering actor, or nil.
	Actor *string `json:"actor"`
	// ScheduledFor is the planned run time, or nil.
	ScheduledFor *string `json:"scheduledFor"`
	// Attempt is the attempt number, at least 1.
	Attempt int `json:"attempt"`
	// HasLogs reports whether logs are available for the run.
	HasLogs bool `json:"hasLogs"`
	// StartedAt is the start time, or nil.
	StartedAt *string `json:"startedAt"`
	// FinishedAt is the finish time, or nil.
	FinishedAt *string `json:"finishedAt"`
	// ExitCode is the container exit code, or nil.
	ExitCode *int `json:"exitCode"`
	// ContainerID is the run container id, or nil.
	ContainerID *string `json:"containerId"`
	// Error is the run error message, or nil.
	Error *string `json:"error"`
	// CreatedAt is the ISO 8601 creation time.
	CreatedAt string `json:"createdAt"`
}

// JobsList is the response of jobs.list.
type JobsList struct {
	// Jobs are the schedules visible to the caller.
	Jobs []JobSchedule `json:"jobs"`
}

// JobRuns is the response of jobs.listRuns.
type JobRuns struct {
	// Runs are the recorded executions of one schedule.
	Runs []JobRun `json:"runs"`
}

// AppJob is one durable app job returned by jobs.enqueue and jobs.get.
type AppJob struct {
	// ID is the job id.
	ID string `json:"id"`
	// ServiceID is the owning service id.
	ServiceID string `json:"serviceId"`
	// DeploymentID is the enqueueing deployment id, or nil.
	DeploymentID *string `json:"deploymentId"`
	// Status is "queued", "running", "succeeded", "failed", "cancelled", or "expired".
	Status string `json:"status"`
	// Command is the bounded one-shot command.
	Command string `json:"command"`
	// Result is the bounded outcome object, or nil.
	Result any `json:"result"`
	// Error is the bounded failure sentence, or nil.
	Error *string `json:"error"`
	// Attempt is the current attempt number, at least 1.
	Attempt int `json:"attempt"`
	// MaxAttempts is the attempt cap, at least 1.
	MaxAttempts int `json:"maxAttempts"`
	// TimeoutSeconds is the per-attempt timeout.
	TimeoutSeconds int `json:"timeoutSeconds"`
	// TTLSeconds is the row lifetime.
	TTLSeconds int `json:"ttlSeconds"`
	// CreatedAt is the ISO 8601 creation time.
	CreatedAt string `json:"createdAt"`
	// StartedAt is the start time, or nil.
	StartedAt *string `json:"startedAt"`
	// FinishedAt is the finish time, or nil.
	FinishedAt *string `json:"finishedAt"`
	// ExpiresAt is the TTL expiry time.
	ExpiresAt string `json:"expiresAt"`
}

// AppJobEnqueueBody is the input of jobs.enqueue. Nil optional fields are omitted.
type AppJobEnqueueBody struct {
	// Command is the bounded shell line, 1..1024 characters.
	Command string `json:"command"`
	// Payload is a JSON object, capped at 16 KiB serialized. Nil sends {}.
	Payload map[string]any `json:"payload"`
	// IdempotencyKey deduplicates enqueue per service, 1..200 characters.
	IdempotencyKey *string `json:"idempotencyKey,omitempty"`
	// TimeoutSeconds bounds one attempt, 1..3600. Nil uses the server default (60).
	TimeoutSeconds *int `json:"timeoutSeconds,omitempty"`
}

// FlagsQuery narrows flags.evaluate. Nil fields are omitted from the query.
type FlagsQuery struct {
	// Keys is a comma-separated list of flag keys, at most 1000 characters.
	Keys *string
	// SubjectID overrides the rollout subject, 1..256 characters.
	SubjectID *string
}

// JobRunsQuery bounds jobs.listRuns. Nil Limit defaults to 50.
type JobRunsQuery struct {
	// Limit is the maximum number of runs, 1..200.
	Limit *int
}

// LogsQuery selects one bounded page of log lines. Nil fields use server defaults.
type LogsQuery struct {
	// Limit is the maximum number of merged lines, 1..2000. Nil uses the server default (300).
	Limit *int
	// Since is the optional window start sent as an ISO 8601 UTC timestamp.
	Since *time.Time
}

// LogsStreamQuery selects a followed log stream. Nil fields use server defaults.
type LogsStreamQuery struct {
	// Tail is the number of lines replayed before following, 0..2000. Nil uses the server default (200); zero explicitly replays nothing.
	Tail *int
	// Since is the optional window start sent as an ISO 8601 UTC timestamp.
	Since *time.Time
}

func formatSince(value time.Time) string {
	return value.UTC().Format("2006-01-02T15:04:05.000Z")
}

var errNotObject = errors.New("runtime: expected JSON object")

func decodeObject(data []byte, dst any, required []string, nullable ...string) (map[string]json.RawMessage, error) {
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		return nil, err
	}
	if raw == nil {
		return nil, errNotObject
	}
	allowNull := make(map[string]bool, len(nullable))
	for _, key := range nullable {
		allowNull[key] = true
	}
	for _, key := range required {
		value, ok := raw[key]
		if !ok || (!allowNull[key] && strings.TrimSpace(string(value)) == "null") {
			return nil, fmt.Errorf("runtime: missing required field %q", key)
		}
	}
	if err := json.Unmarshal(data, dst); err != nil {
		return nil, err
	}
	return raw, nil
}

func decodeInfo(data []byte) (*Info, error) {
	var out Info
	if _, err := decodeObject(data, &out, []string{"protocolVersion", "minProtocolVersion", "maxProtocolVersion", "features"}); err != nil {
		return nil, err
	}
	if out.Features == nil {
		out.Features = []string{}
	}
	return &out, nil
}

func decodeWhoami(data []byte) (*Whoami, error) {
	var out Whoami
	if _, err := decodeObject(data, &out, []string{"workloadId", "serviceId", "deploymentId", "projectId", "environment", "node", "scopes", "protocolVersion"}); err != nil {
		return nil, err
	}
	if out.Scopes == nil {
		out.Scopes = []string{}
	}
	return &out, nil
}

func decodeService(data []byte) (Service, error) {
	var out Service
	if _, err := decodeObject(data, &out, []string{"name", "endpoint", "healthy", "replicas", "deploymentId"}, "deploymentId"); err != nil {
		return Service{}, err
	}
	return out, nil
}

func decodeServiceList(data []byte) (*ServiceList, error) {
	var envelope struct {
		Services json.RawMessage `json:"services"`
	}
	if _, err := decodeObject(data, &envelope, []string{"services"}); err != nil {
		return nil, err
	}
	var items []json.RawMessage
	if err := json.Unmarshal(envelope.Services, &items); err != nil {
		return nil, err
	}
	out := &ServiceList{Services: make([]Service, 0, len(items))}
	for _, item := range items {
		service, err := decodeService(item)
		if err != nil {
			return nil, err
		}
		out.Services = append(out.Services, service)
	}
	return out, nil
}

func decodeLogLine(data []byte) (LogLine, error) {
	var out LogLine
	if _, err := decodeObject(data, &out, []string{"id", "containerId", "containerName", "at", "stream", "level", "text"}); err != nil {
		return LogLine{}, err
	}
	return out, nil
}

func decodeLogsPage(data []byte) (*LogsPage, error) {
	var envelope struct {
		Lines     json.RawMessage `json:"lines"`
		Truncated bool            `json:"truncated"`
	}
	if _, err := decodeObject(data, &envelope, []string{"lines", "truncated"}); err != nil {
		return nil, err
	}
	var items []json.RawMessage
	if err := json.Unmarshal(envelope.Lines, &items); err != nil {
		return nil, err
	}
	out := &LogsPage{Lines: make([]LogLine, 0, len(items)), Truncated: envelope.Truncated}
	for _, item := range items {
		line, err := decodeLogLine(item)
		if err != nil {
			return nil, err
		}
		out.Lines = append(out.Lines, line)
	}
	return out, nil
}

func decodeContainerMetrics(data []byte) (ContainerMetrics, error) {
	var out ContainerMetrics
	if _, err := decodeObject(data, &out, []string{"containerId", "containerName", "cpuUsage", "memoryUsage", "memoryLimit", "at"}); err != nil {
		return ContainerMetrics{}, err
	}
	return out, nil
}

func decodeMetricsSnapshot(data []byte) (*MetricsSnapshot, error) {
	var envelope struct {
		Containers json.RawMessage `json:"containers"`
		At         string          `json:"at"`
	}
	if _, err := decodeObject(data, &envelope, []string{"containers", "at"}); err != nil {
		return nil, err
	}
	var items []json.RawMessage
	if err := json.Unmarshal(envelope.Containers, &items); err != nil {
		return nil, err
	}
	out := &MetricsSnapshot{Containers: make([]ContainerMetrics, 0, len(items)), At: envelope.At}
	for _, item := range items {
		container, err := decodeContainerMetrics(item)
		if err != nil {
			return nil, err
		}
		out.Containers = append(out.Containers, container)
	}
	return out, nil
}

func decodeConfigVariable(data []byte) (ConfigVariable, error) {
	var out ConfigVariable
	if _, err := decodeObject(data, &out, []string{"key", "source", "scope", "secret", "value"}, "value"); err != nil {
		return ConfigVariable{}, err
	}
	return out, nil
}

func decodeConfigSnapshot(data []byte) (*ConfigSnapshot, error) {
	var envelope struct {
		DeploymentID    string          `json:"deploymentId"`
		ServiceID       string          `json:"serviceId"`
		ProjectID       string          `json:"projectId"`
		Environment     string          `json:"environment"`
		EnvironmentID   string          `json:"environmentId"`
		EnvironmentName string          `json:"environmentName"`
		EnvironmentKind string          `json:"environmentKind"`
		Variables       json.RawMessage `json:"variables"`
		GeneratedAt     string          `json:"generatedAt"`
	}
	required := []string{"deploymentId", "serviceId", "projectId", "environment", "environmentId", "environmentName", "environmentKind", "variables", "generatedAt"}
	if _, err := decodeObject(data, &envelope, required); err != nil {
		return nil, err
	}
	var items []json.RawMessage
	if err := json.Unmarshal(envelope.Variables, &items); err != nil {
		return nil, err
	}
	out := &ConfigSnapshot{
		DeploymentID:    envelope.DeploymentID,
		ServiceID:       envelope.ServiceID,
		ProjectID:       envelope.ProjectID,
		Environment:     envelope.Environment,
		EnvironmentID:   envelope.EnvironmentID,
		EnvironmentName: envelope.EnvironmentName,
		EnvironmentKind: envelope.EnvironmentKind,
		Variables:       make([]ConfigVariable, 0, len(items)),
		GeneratedAt:     envelope.GeneratedAt,
	}
	for _, item := range items {
		variable, err := decodeConfigVariable(item)
		if err != nil {
			return nil, err
		}
		out.Variables = append(out.Variables, variable)
	}
	return out, nil
}

func decodeFlagEvaluation(data []byte) (FlagEvaluation, error) {
	var out FlagEvaluation
	required := []string{"key", "value", "kind", "source", "reason", "flagId", "scopeKind"}
	if _, err := decodeObject(data, &out, required, "flagId", "scopeKind"); err != nil {
		return FlagEvaluation{}, err
	}
	return out, nil
}

func decodeFlagsEvaluations(data []byte) (*FlagsEvaluations, error) {
	var envelope struct {
		Evaluations json.RawMessage `json:"evaluations"`
		GeneratedAt string          `json:"generatedAt"`
	}
	if _, err := decodeObject(data, &envelope, []string{"evaluations", "generatedAt"}); err != nil {
		return nil, err
	}
	var items []json.RawMessage
	if err := json.Unmarshal(envelope.Evaluations, &items); err != nil {
		return nil, err
	}
	out := &FlagsEvaluations{Evaluations: make([]FlagEvaluation, 0, len(items)), GeneratedAt: envelope.GeneratedAt}
	for _, item := range items {
		evaluation, err := decodeFlagEvaluation(item)
		if err != nil {
			return nil, err
		}
		out.Evaluations = append(out.Evaluations, evaluation)
	}
	return out, nil
}

func decodeJobStep(data []byte) (JobStep, error) {
	var out JobStep
	if _, err := decodeObject(data, &out, []string{"name", "image", "command", "timeoutSeconds"}, "image", "command", "timeoutSeconds"); err != nil {
		return JobStep{}, err
	}
	return out, nil
}

func decodeJobSchedule(data []byte) (JobSchedule, error) {
	var envelope struct {
		ID                  string          `json:"id"`
		ServiceID           string          `json:"serviceId"`
		Name                string          `json:"name"`
		Enabled             bool            `json:"enabled"`
		Kind                string          `json:"kind"`
		Expression          string          `json:"expression"`
		Timezone            string          `json:"timezone"`
		Overlap             string          `json:"overlap"`
		Command             *string         `json:"command"`
		Steps               json.RawMessage `json:"steps"`
		Retries             int             `json:"retries"`
		PausedAt            *string         `json:"pausedAt"`
		PausedBy            *string         `json:"pausedBy"`
		MissedRunPolicy     string          `json:"missedRunPolicy"`
		RetryBackoffSeconds int             `json:"retryBackoffSeconds"`
		TimeoutSeconds      int             `json:"timeoutSeconds"`
		TTLSeconds          int             `json:"ttlSeconds"`
		RowVersion          int             `json:"rowVersion"`
		Refusal             *string         `json:"refusal"`
		NextRunAt           *string         `json:"nextRunAt"`
		CreatedAt           string          `json:"createdAt"`
		UpdatedAt           string          `json:"updatedAt"`
	}
	required := []string{"id", "serviceId", "name", "enabled", "kind", "expression", "timezone", "overlap", "command", "steps", "retries", "pausedAt", "pausedBy", "missedRunPolicy", "retryBackoffSeconds", "timeoutSeconds", "ttlSeconds", "rowVersion", "refusal", "nextRunAt", "createdAt", "updatedAt"}
	nullable := []string{"command", "steps", "pausedAt", "pausedBy", "refusal", "nextRunAt"}
	if _, err := decodeObject(data, &envelope, required, nullable...); err != nil {
		return JobSchedule{}, err
	}
	out := JobSchedule{
		ID:                  envelope.ID,
		ServiceID:           envelope.ServiceID,
		Name:                envelope.Name,
		Enabled:             envelope.Enabled,
		Kind:                envelope.Kind,
		Expression:          envelope.Expression,
		Timezone:            envelope.Timezone,
		Overlap:             envelope.Overlap,
		Command:             envelope.Command,
		Retries:             envelope.Retries,
		PausedAt:            envelope.PausedAt,
		PausedBy:            envelope.PausedBy,
		MissedRunPolicy:     envelope.MissedRunPolicy,
		RetryBackoffSeconds: envelope.RetryBackoffSeconds,
		TimeoutSeconds:      envelope.TimeoutSeconds,
		TTLSeconds:          envelope.TTLSeconds,
		RowVersion:          envelope.RowVersion,
		Refusal:             envelope.Refusal,
		NextRunAt:           envelope.NextRunAt,
		CreatedAt:           envelope.CreatedAt,
		UpdatedAt:           envelope.UpdatedAt,
	}
	if strings.TrimSpace(string(envelope.Steps)) != "null" {
		var rawSteps []json.RawMessage
		if err := json.Unmarshal(envelope.Steps, &rawSteps); err != nil {
			return JobSchedule{}, err
		}
		out.Steps = make([]JobStep, 0, len(rawSteps))
		for _, item := range rawSteps {
			step, err := decodeJobStep(item)
			if err != nil {
				return JobSchedule{}, err
			}
			out.Steps = append(out.Steps, step)
		}
	}
	return out, nil
}

func decodeJobRun(data []byte) (JobRun, error) {
	var out JobRun
	required := []string{"id", "scheduleId", "status", "trigger", "actor", "scheduledFor", "attempt", "hasLogs", "startedAt", "finishedAt", "exitCode", "containerId", "error", "createdAt"}
	nullable := []string{"actor", "scheduledFor", "startedAt", "finishedAt", "exitCode", "containerId", "error"}
	if _, err := decodeObject(data, &out, required, nullable...); err != nil {
		return JobRun{}, err
	}
	if out.Attempt < 1 {
		return JobRun{}, fmt.Errorf("runtime: job run attempt must be at least 1, got %d", out.Attempt)
	}
	return out, nil
}

func decodeJobsList(data []byte) (*JobsList, error) {
	var envelope struct {
		Jobs json.RawMessage `json:"jobs"`
	}
	if _, err := decodeObject(data, &envelope, []string{"jobs"}); err != nil {
		return nil, err
	}
	var items []json.RawMessage
	if err := json.Unmarshal(envelope.Jobs, &items); err != nil {
		return nil, err
	}
	out := &JobsList{Jobs: make([]JobSchedule, 0, len(items))}
	for _, item := range items {
		schedule, err := decodeJobSchedule(item)
		if err != nil {
			return nil, err
		}
		out.Jobs = append(out.Jobs, schedule)
	}
	return out, nil
}

func decodeAppJob(data []byte) (*AppJob, error) {
	var envelope struct {
		ID             string          `json:"id"`
		ServiceID      string          `json:"serviceId"`
		DeploymentID   *string         `json:"deploymentId"`
		Status         string          `json:"status"`
		Command        string          `json:"command"`
		Result         json.RawMessage `json:"result"`
		Error          *string         `json:"error"`
		Attempt        int             `json:"attempt"`
		MaxAttempts    int             `json:"maxAttempts"`
		TimeoutSeconds int             `json:"timeoutSeconds"`
		TTLSeconds     int             `json:"ttlSeconds"`
		CreatedAt      string          `json:"createdAt"`
		StartedAt      *string         `json:"startedAt"`
		FinishedAt     *string         `json:"finishedAt"`
		ExpiresAt      string          `json:"expiresAt"`
	}
	required := []string{"id", "serviceId", "deploymentId", "status", "command", "result", "error", "attempt", "maxAttempts", "timeoutSeconds", "ttlSeconds", "createdAt", "startedAt", "finishedAt", "expiresAt"}
	nullable := []string{"deploymentId", "result", "error", "startedAt", "finishedAt"}
	if _, err := decodeObject(data, &envelope, required, nullable...); err != nil {
		return nil, err
	}
	if envelope.Attempt < 1 {
		return nil, fmt.Errorf("runtime: app job attempt must be at least 1, got %d", envelope.Attempt)
	}
	if envelope.MaxAttempts < 1 {
		return nil, fmt.Errorf("runtime: app job maxAttempts must be at least 1, got %d", envelope.MaxAttempts)
	}
	out := &AppJob{
		ID:             envelope.ID,
		ServiceID:      envelope.ServiceID,
		DeploymentID:   envelope.DeploymentID,
		Status:         envelope.Status,
		Command:        envelope.Command,
		Error:          envelope.Error,
		Attempt:        envelope.Attempt,
		MaxAttempts:    envelope.MaxAttempts,
		TimeoutSeconds: envelope.TimeoutSeconds,
		TTLSeconds:     envelope.TTLSeconds,
		CreatedAt:      envelope.CreatedAt,
		StartedAt:      envelope.StartedAt,
		FinishedAt:     envelope.FinishedAt,
		ExpiresAt:      envelope.ExpiresAt,
	}
	if strings.TrimSpace(string(envelope.Result)) != "null" {
		var result any
		if err := json.Unmarshal(envelope.Result, &result); err != nil {
			return nil, err
		}
		out.Result = result
	}
	return out, nil
}

func decodeJobRuns(data []byte) (*JobRuns, error) {
	var envelope struct {
		Runs json.RawMessage `json:"runs"`
	}
	if _, err := decodeObject(data, &envelope, []string{"runs"}); err != nil {
		return nil, err
	}
	var items []json.RawMessage
	if err := json.Unmarshal(envelope.Runs, &items); err != nil {
		return nil, err
	}
	out := &JobRuns{Runs: make([]JobRun, 0, len(items))}
	for _, item := range items {
		run, err := decodeJobRun(item)
		if err != nil {
			return nil, err
		}
		out.Runs = append(out.Runs, run)
	}
	return out, nil
}
