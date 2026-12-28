"""Typed response models and query parameter normalization for runtime.v1."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, TypeAlias

Since: TypeAlias = datetime | str | int | float


@dataclass
class LogsQuery:
    """Input for ``logs.query``; omitted fields are not sent on the wire."""

    limit: int | None = None
    since: Since | None = None


@dataclass
class LogsStreamQuery:
    """Input for ``logs.stream``; omitted fields are not sent on the wire."""

    tail: int | None = None
    since: Since | None = None


@dataclass
class FlagsQuery:
    """Input for ``flags.evaluate``; omitted fields are not sent on the wire."""

    keys: str | list[str] | tuple[str, ...] | None = None
    subject_id: str | None = None


@dataclass
class JobRunsQuery:
    """Input for ``jobs.list_runs``; ``limit`` defaults to 50."""

    limit: int | None = None


@dataclass(frozen=True)
class RuntimeInfo:
    """Protocol range and advertised features reported by ``meta.info``."""

    protocol_version: int
    min_protocol_version: int
    max_protocol_version: int
    features: list[str]


@dataclass(frozen=True)
class RuntimeWhoami:
    """Identity and scopes derived from the presented workload token."""

    workload_id: str
    service_id: str
    deployment_id: str
    project_id: str
    environment: str
    node: str
    scopes: list[str]
    protocol_version: int


@dataclass(frozen=True)
class RuntimeService:
    """One service row from the node's mesh directory."""

    name: str
    endpoint: str
    healthy: bool
    replicas: int
    deployment_id: str | None


@dataclass(frozen=True)
class DiscoveryServices:
    """The full service directory returned by ``discovery.list``."""

    services: list[RuntimeService]


@dataclass(frozen=True)
class RuntimeLogLine:
    """One parsed log line, shared by pages and streamed events."""

    id: str
    container_id: str
    container_name: str
    at: str
    stream: str
    level: str
    text: str


@dataclass(frozen=True)
class RuntimeLogsPage:
    """One bounded page of log lines returned by ``logs.query``."""

    lines: list[RuntimeLogLine]
    truncated: bool


@dataclass(frozen=True)
class RuntimeContainerMetrics:
    """One container's resource sample within a metrics snapshot."""

    container_id: str
    container_name: str
    cpu_usage: int | float
    memory_usage: int | float
    memory_limit: int | float
    at: str


@dataclass(frozen=True)
class RuntimeMetricsSnapshot:
    """The deployment's resource snapshot returned by ``metrics.snapshot``."""

    containers: list[RuntimeContainerMetrics]
    at: str


@dataclass(frozen=True)
class RuntimeConfigVariable:
    """One resolved variable in the workload's config snapshot."""

    key: str
    source: str
    scope: str
    secret: bool
    value: str | None


@dataclass(frozen=True)
class RuntimeConfigSnapshot:
    """The resolved configuration returned by ``config.get``."""

    deployment_id: str
    service_id: str
    project_id: str
    environment: str
    environment_id: str
    environment_name: str
    environment_kind: str
    variables: list[RuntimeConfigVariable]
    generated_at: str


@dataclass(frozen=True)
class RuntimeFlagEvaluation:
    """One evaluated feature flag, including its source and reason."""

    key: str
    value: Any
    kind: str
    source: str
    reason: str
    flag_id: str | None
    scope_kind: str | None


@dataclass(frozen=True)
class RuntimeFlagsEvaluations:
    """The flag evaluations returned by ``flags.evaluate``."""

    evaluations: list[RuntimeFlagEvaluation]
    generated_at: str


@dataclass(frozen=True)
class RuntimeJobStep:
    """One ordered step of a multi-step job schedule."""

    name: str
    image: str | None
    command: str | None
    timeout_seconds: int | None


@dataclass(frozen=True)
class RuntimeJobSchedule:
    """One job schedule definition returned by ``jobs.list``."""

    id: str
    service_id: str
    name: str
    enabled: bool
    kind: str
    expression: str
    timezone: str
    overlap: str
    command: str | None
    steps: list[RuntimeJobStep] | None
    retries: int
    paused_at: str | None
    paused_by: str | None
    missed_run_policy: str
    retry_backoff_seconds: int
    timeout_seconds: int
    ttl_seconds: int
    row_version: int
    refusal: str | None
    next_run_at: str | None
    created_at: str
    updated_at: str


@dataclass(frozen=True)
class RuntimeJobRun:
    """One recorded execution returned by ``jobs.list_runs``."""

    id: str
    schedule_id: str
    status: str
    trigger: str
    actor: str | None
    scheduled_for: str | None
    attempt: int
    has_logs: bool
    started_at: str | None
    finished_at: str | None
    exit_code: int | None
    container_id: str | None
    error: str | None
    created_at: str


@dataclass(frozen=True)
class RuntimeJobs:
    """The schedule list returned by ``jobs.list``."""

    jobs: list[RuntimeJobSchedule]


@dataclass(frozen=True)
class RuntimeJobRuns:
    """The run list returned by ``jobs.list_runs``."""

    runs: list[RuntimeJobRun]

@dataclass(frozen=True)
class RuntimeAppJob:
    """One durable app job returned by ``jobs.enqueue`` / ``jobs.get``."""

    id: str
    service_id: str
    deployment_id: str | None
    status: str
    command: str
    result: Any
    error: str | None
    attempt: int
    max_attempts: int
    timeout_seconds: int
    ttl_seconds: int
    created_at: str
    started_at: str | None
    finished_at: str | None
    expires_at: str


def _require_mapping(value: Any, owner: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValueError(f"{owner} must be a JSON object.")
    return value


def _get(obj: dict[str, Any], key: str, owner: str) -> Any:
    if key not in obj:
        raise ValueError(f"missing required field {key!r} in {owner}.")
    return obj[key]


def _require_str(obj: dict[str, Any], key: str, owner: str) -> str:
    value = _get(obj, key, owner)
    if not isinstance(value, str):
        raise ValueError(f"field {key!r} in {owner} must be a string.")
    return value


def _require_bool(obj: dict[str, Any], key: str, owner: str) -> bool:
    value = _get(obj, key, owner)
    if not isinstance(value, bool):
        raise ValueError(f"field {key!r} in {owner} must be a boolean.")
    return value


def _require_int(
    obj: dict[str, Any],
    key: str,
    owner: str,
    *,
    minimum: int | None = None,
) -> int:
    value = _get(obj, key, owner)
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"field {key!r} in {owner} must be an integer.")
    if minimum is not None and value < minimum:
        raise ValueError(f"field {key!r} in {owner} must be at least {minimum}.")
    return value


def _require_number(
    obj: dict[str, Any],
    key: str,
    owner: str,
    *,
    minimum: int | None = None,
) -> int | float:
    value = _get(obj, key, owner)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"field {key!r} in {owner} must be a number.")
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError(f"field {key!r} in {owner} must be finite.")
    if minimum is not None and value < minimum:
        raise ValueError(f"field {key!r} in {owner} must be at least {minimum}.")
    return value


def _require_list(obj: dict[str, Any], key: str, owner: str) -> list[Any]:
    value = _get(obj, key, owner)
    if not isinstance(value, list):
        raise ValueError(f"field {key!r} in {owner} must be an array.")
    return value


def _require_str_list(obj: dict[str, Any], key: str, owner: str) -> list[str]:
    values = _require_list(obj, key, owner)
    if not all(isinstance(item, str) for item in values):
        raise ValueError(f"field {key!r} in {owner} must contain only strings.")
    return list(values)


def _require_nullable_str(obj: dict[str, Any], key: str, owner: str) -> str | None:
    value = _get(obj, key, owner)
    if value is not None and not isinstance(value, str):
        raise ValueError(f"field {key!r} in {owner} must be a string or null.")
    return value


def _require_nullable_int(
    obj: dict[str, Any],
    key: str,
    owner: str,
    *,
    minimum: int | None = None,
) -> int | None:
    value = _get(obj, key, owner)
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"field {key!r} in {owner} must be an integer or null.")
    if minimum is not None and value < minimum:
        raise ValueError(f"field {key!r} in {owner} must be at least {minimum}.")
    return value


def _require_enum(
    obj: dict[str, Any], key: str, owner: str, allowed: tuple[str, ...]
) -> str:
    value = _require_str(obj, key, owner)
    if value not in allowed:
        raise ValueError(
            f"field {key!r} in {owner} must be one of {', '.join(allowed)}."
        )
    return value


def _require_nullable_enum(
    obj: dict[str, Any],
    key: str,
    owner: str,
    allowed: tuple[str, ...],
) -> str | None:
    value = _require_nullable_str(obj, key, owner)
    if value is not None and value not in allowed:
        raise ValueError(
            f"field {key!r} in {owner} must be one of {', '.join(allowed)} or null."
        )
    return value


def _require_flag_value(obj: dict[str, Any], key: str, owner: str) -> Any:
    value = _get(obj, key, owner)
    if isinstance(value, (bool, str)):
        return value
    if isinstance(value, (int, float)):
        if isinstance(value, float) and not math.isfinite(value):
            raise ValueError(f"field {key!r} in {owner} must be finite.")
        return value
    if isinstance(value, (dict, list)):
        return value
    raise ValueError(
        f"field {key!r} in {owner} must be a boolean, string, number, object, or array."
    )


def parse_runtime_info(data: Any) -> RuntimeInfo:
    """Parse and validate ``runtimeInfoSchema`` from decoded JSON."""
    obj = _require_mapping(data, "runtime info")
    return RuntimeInfo(
        protocol_version=_require_int(obj, "protocolVersion", "runtime info"),
        min_protocol_version=_require_int(obj, "minProtocolVersion", "runtime info"),
        max_protocol_version=_require_int(obj, "maxProtocolVersion", "runtime info"),
        features=_require_str_list(obj, "features", "runtime info"),
    )


def parse_runtime_whoami(data: Any) -> RuntimeWhoami:
    """Parse and validate ``runtimeWhoamiSchema`` from decoded JSON."""
    obj = _require_mapping(data, "runtime whoami")
    return RuntimeWhoami(
        workload_id=_require_str(obj, "workloadId", "runtime whoami"),
        service_id=_require_str(obj, "serviceId", "runtime whoami"),
        deployment_id=_require_str(obj, "deploymentId", "runtime whoami"),
        project_id=_require_str(obj, "projectId", "runtime whoami"),
        environment=_require_str(obj, "environment", "runtime whoami"),
        node=_require_str(obj, "node", "runtime whoami"),
        scopes=_require_str_list(obj, "scopes", "runtime whoami"),
        protocol_version=_require_int(obj, "protocolVersion", "runtime whoami"),
    )


def parse_runtime_service(data: Any) -> RuntimeService:
    """Parse and validate ``runtimeServiceSchema`` from decoded JSON."""
    obj = _require_mapping(data, "runtime service")
    deployment_id = _get(obj, "deploymentId", "runtime service")
    if deployment_id is not None and not isinstance(deployment_id, str):
        raise ValueError("field 'deploymentId' in runtime service must be a string or null.")
    return RuntimeService(
        name=_require_str(obj, "name", "runtime service"),
        endpoint=_require_str(obj, "endpoint", "runtime service"),
        healthy=_require_bool(obj, "healthy", "runtime service"),
        replicas=_require_int(obj, "replicas", "runtime service", minimum=0),
        deployment_id=deployment_id,
    )


def parse_discovery_services(data: Any) -> DiscoveryServices:
    """Parse and validate the ``discovery.list`` response wrapper."""
    obj = _require_mapping(data, "discovery services")
    items = _require_list(obj, "services", "discovery services")
    return DiscoveryServices(
        services=[parse_runtime_service(item) for item in items],
    )


def parse_runtime_log_line(data: Any) -> RuntimeLogLine:
    """Parse and validate one ``runtimeLogLineSchema`` object."""
    obj = _require_mapping(data, "runtime log line")
    return RuntimeLogLine(
        id=_require_str(obj, "id", "runtime log line"),
        container_id=_require_str(obj, "containerId", "runtime log line"),
        container_name=_require_str(obj, "containerName", "runtime log line"),
        at=_require_str(obj, "at", "runtime log line"),
        stream=_require_str(obj, "stream", "runtime log line"),
        level=_require_str(obj, "level", "runtime log line"),
        text=_require_str(obj, "text", "runtime log line"),
    )


def parse_runtime_logs_page(data: Any) -> RuntimeLogsPage:
    """Parse and validate ``runtimeLogsPageSchema`` from decoded JSON."""
    obj = _require_mapping(data, "runtime logs page")
    lines = _require_list(obj, "lines", "runtime logs page")
    return RuntimeLogsPage(
        lines=[parse_runtime_log_line(item) for item in lines],
        truncated=_require_bool(obj, "truncated", "runtime logs page"),
    )


def parse_runtime_container_metrics(data: Any) -> RuntimeContainerMetrics:
    """Parse and validate one ``runtimeContainerMetricsSchema`` object."""
    obj = _require_mapping(data, "runtime container metrics")
    return RuntimeContainerMetrics(
        container_id=_require_str(obj, "containerId", "runtime container metrics"),
        container_name=_require_str(obj, "containerName", "runtime container metrics"),
        cpu_usage=_require_number(obj, "cpuUsage", "runtime container metrics", minimum=0),
        memory_usage=_require_number(
            obj, "memoryUsage", "runtime container metrics", minimum=0
        ),
        memory_limit=_require_number(
            obj, "memoryLimit", "runtime container metrics", minimum=0
        ),
        at=_require_str(obj, "at", "runtime container metrics"),
    )


def parse_runtime_metrics_snapshot(data: Any) -> RuntimeMetricsSnapshot:
    """Parse and validate ``runtimeMetricsSnapshotSchema`` from decoded JSON."""
    obj = _require_mapping(data, "runtime metrics snapshot")
    items = _require_list(obj, "containers", "runtime metrics snapshot")
    return RuntimeMetricsSnapshot(
        containers=[parse_runtime_container_metrics(item) for item in items],
        at=_require_str(obj, "at", "runtime metrics snapshot"),
    )


_CONFIG_SOURCES = (
    "project",
    "dependency",
    "environment",
    "group",
    "service",
    "preview",
)
_CONFIG_SCOPES = ("build", "runtime", "both")
_FLAG_KINDS = ("boolean", "string", "number", "json")
_FLAG_SOURCES = ("flag", "fallback")
_FLAG_REASONS = (
    "matched",
    "rollout_excluded",
    "unknown",
    "disabled",
    "kind_mismatch",
)
_FLAG_SCOPE_KINDS = ("platform", "project", "environment", "service")
_JOB_KINDS = ("cron", "interval")
_JOB_OVERLAPS = ("skip", "allow", "replace")
_JOB_MISSED_RUN_POLICIES = ("skip", "run_once")
_JOB_RUN_STATUSES = ("queued", "running", "success", "failed", "skipped")
_JOB_RUN_TRIGGERS = ("clock", "manual", "webhook")
_APP_JOB_STATUSES = (
    "queued",
    "running",
    "succeeded",
    "failed",
    "cancelled",
    "expired",
)


def parse_runtime_config_variable(data: Any) -> RuntimeConfigVariable:
    """Parse and validate one ``runtimeConfigVariableSchema`` object."""
    obj = _require_mapping(data, "runtime config variable")
    return RuntimeConfigVariable(
        key=_require_str(obj, "key", "runtime config variable"),
        source=_require_enum(
            obj, "source", "runtime config variable", _CONFIG_SOURCES
        ),
        scope=_require_enum(obj, "scope", "runtime config variable", _CONFIG_SCOPES),
        secret=_require_bool(obj, "secret", "runtime config variable"),
        value=_require_nullable_str(obj, "value", "runtime config variable"),
    )


def parse_runtime_config_snapshot(data: Any) -> RuntimeConfigSnapshot:
    """Parse and validate ``runtimeConfigSnapshotSchema`` from decoded JSON."""
    owner = "runtime config snapshot"
    obj = _require_mapping(data, owner)
    variables = _require_list(obj, "variables", owner)
    return RuntimeConfigSnapshot(
        deployment_id=_require_str(obj, "deploymentId", owner),
        service_id=_require_str(obj, "serviceId", owner),
        project_id=_require_str(obj, "projectId", owner),
        environment=_require_str(obj, "environment", owner),
        environment_id=_require_str(obj, "environmentId", owner),
        environment_name=_require_str(obj, "environmentName", owner),
        environment_kind=_require_str(obj, "environmentKind", owner),
        variables=[parse_runtime_config_variable(item) for item in variables],
        generated_at=_require_str(obj, "generatedAt", owner),
    )


def parse_runtime_flag_evaluation(data: Any) -> RuntimeFlagEvaluation:
    """Parse and validate one ``runtimeFlagEvaluationSchema`` object."""
    owner = "runtime flag evaluation"
    obj = _require_mapping(data, owner)
    return RuntimeFlagEvaluation(
        key=_require_str(obj, "key", owner),
        value=_require_flag_value(obj, "value", owner),
        kind=_require_enum(obj, "kind", owner, _FLAG_KINDS),
        source=_require_enum(obj, "source", owner, _FLAG_SOURCES),
        reason=_require_enum(obj, "reason", owner, _FLAG_REASONS),
        flag_id=_require_nullable_str(obj, "flagId", owner),
        scope_kind=_require_nullable_enum(
            obj, "scopeKind", owner, _FLAG_SCOPE_KINDS
        ),
    )


def parse_runtime_flags_evaluations(data: Any) -> RuntimeFlagsEvaluations:
    """Parse and validate ``runtimeFlagsEvaluationsSchema`` from decoded JSON."""
    owner = "runtime flags evaluations"
    obj = _require_mapping(data, owner)
    evaluations = _require_list(obj, "evaluations", owner)
    return RuntimeFlagsEvaluations(
        evaluations=[parse_runtime_flag_evaluation(item) for item in evaluations],
        generated_at=_require_str(obj, "generatedAt", owner),
    )


def parse_runtime_job_step(data: Any) -> RuntimeJobStep:
    """Parse and validate one ``runtimeJobStepSchema`` object."""
    owner = "runtime job step"
    obj = _require_mapping(data, owner)
    return RuntimeJobStep(
        name=_require_str(obj, "name", owner),
        image=_require_nullable_str(obj, "image", owner),
        command=_require_nullable_str(obj, "command", owner),
        timeout_seconds=_require_nullable_int(obj, "timeoutSeconds", owner),
    )


def parse_runtime_job_schedule(data: Any) -> RuntimeJobSchedule:
    """Parse and validate one ``runtimeJobScheduleSchema`` object."""
    owner = "runtime job schedule"
    obj = _require_mapping(data, owner)
    steps_raw = _get(obj, "steps", owner)
    if steps_raw is not None and not isinstance(steps_raw, list):
        raise ValueError("field 'steps' in runtime job schedule must be an array or null.")
    steps = (
        None
        if steps_raw is None
        else [parse_runtime_job_step(item) for item in steps_raw]
    )
    return RuntimeJobSchedule(
        id=_require_str(obj, "id", owner),
        service_id=_require_str(obj, "serviceId", owner),
        name=_require_str(obj, "name", owner),
        enabled=_require_bool(obj, "enabled", owner),
        kind=_require_enum(obj, "kind", owner, _JOB_KINDS),
        expression=_require_str(obj, "expression", owner),
        timezone=_require_str(obj, "timezone", owner),
        overlap=_require_enum(obj, "overlap", owner, _JOB_OVERLAPS),
        command=_require_nullable_str(obj, "command", owner),
        steps=steps,
        retries=_require_int(obj, "retries", owner),
        paused_at=_require_nullable_str(obj, "pausedAt", owner),
        paused_by=_require_nullable_str(obj, "pausedBy", owner),
        missed_run_policy=_require_enum(
            obj, "missedRunPolicy", owner, _JOB_MISSED_RUN_POLICIES
        ),
        retry_backoff_seconds=_require_int(obj, "retryBackoffSeconds", owner),
        timeout_seconds=_require_int(obj, "timeoutSeconds", owner),
        ttl_seconds=_require_int(obj, "ttlSeconds", owner),
        row_version=_require_int(obj, "rowVersion", owner),
        refusal=_require_nullable_str(obj, "refusal", owner),
        next_run_at=_require_nullable_str(obj, "nextRunAt", owner),
        created_at=_require_str(obj, "createdAt", owner),
        updated_at=_require_str(obj, "updatedAt", owner),
    )


def parse_runtime_job_run(data: Any) -> RuntimeJobRun:
    """Parse and validate one ``runtimeJobRunSchema`` object."""
    owner = "runtime job run"
    obj = _require_mapping(data, owner)
    return RuntimeJobRun(
        id=_require_str(obj, "id", owner),
        schedule_id=_require_str(obj, "scheduleId", owner),
        status=_require_enum(obj, "status", owner, _JOB_RUN_STATUSES),
        trigger=_require_enum(obj, "trigger", owner, _JOB_RUN_TRIGGERS),
        actor=_require_nullable_str(obj, "actor", owner),
        scheduled_for=_require_nullable_str(obj, "scheduledFor", owner),
        attempt=_require_int(obj, "attempt", owner, minimum=1),
        has_logs=_require_bool(obj, "hasLogs", owner),
        started_at=_require_nullable_str(obj, "startedAt", owner),
        finished_at=_require_nullable_str(obj, "finishedAt", owner),
        exit_code=_require_nullable_int(obj, "exitCode", owner),
        container_id=_require_nullable_str(obj, "containerId", owner),
        error=_require_nullable_str(obj, "error", owner),
        created_at=_require_str(obj, "createdAt", owner),
    )


def parse_runtime_jobs(data: Any) -> RuntimeJobs:
    """Parse and validate the ``jobs.list`` response wrapper."""
    owner = "runtime jobs"
    obj = _require_mapping(data, owner)
    items = _require_list(obj, "jobs", owner)
    return RuntimeJobs(jobs=[parse_runtime_job_schedule(item) for item in items])


def parse_runtime_job_runs(data: Any) -> RuntimeJobRuns:
    """Parse and validate the ``jobs.listRuns`` response wrapper."""
    owner = "runtime job runs"
    obj = _require_mapping(data, owner)
    items = _require_list(obj, "runs", owner)
    return RuntimeJobRuns(runs=[parse_runtime_job_run(item) for item in items])


def parse_runtime_app_job(data: Any) -> RuntimeAppJob:
    """Parse and validate one ``runtimeAppJobSchema`` object."""
    owner = "runtime app job"
    obj = _require_mapping(data, owner)
    return RuntimeAppJob(
        id=_require_str(obj, "id", owner),
        service_id=_require_str(obj, "serviceId", owner),
        deployment_id=_require_nullable_str(obj, "deploymentId", owner),
        status=_require_enum(obj, "status", owner, _APP_JOB_STATUSES),
        command=_require_str(obj, "command", owner),
        result=_get(obj, "result", owner),
        error=_require_nullable_str(obj, "error", owner),
        attempt=_require_int(obj, "attempt", owner, minimum=1),
        max_attempts=_require_int(obj, "maxAttempts", owner, minimum=1),
        timeout_seconds=_require_int(obj, "timeoutSeconds", owner),
        ttl_seconds=_require_int(obj, "ttlSeconds", owner),
        created_at=_require_str(obj, "createdAt", owner),
        started_at=_require_nullable_str(obj, "startedAt", owner),
        finished_at=_require_nullable_str(obj, "finishedAt", owner),
        expires_at=_require_str(obj, "expiresAt", owner),
    )


def _validate_limit(limit: Any) -> int:
    if isinstance(limit, bool) or not isinstance(limit, int):
        raise ValueError("limit must be an integer between 1 and 2000.")
    if limit < 1 or limit > 2000:
        raise ValueError("limit must be an integer between 1 and 2000.")
    return limit


def _validate_tail(tail: Any) -> int:
    if isinstance(tail, bool) or not isinstance(tail, int):
        raise ValueError("tail must be an integer between 0 and 2000.")
    if tail < 0 or tail > 2000:
        raise ValueError("tail must be an integer between 0 and 2000.")
    return tail


def _format_since(value: Any) -> str:
    if isinstance(value, bool):
        raise ValueError(
            "since must be a datetime, an ISO-8601 string, or epoch seconds."
        )
    if isinstance(value, datetime):
        dt = value
    elif isinstance(value, str):
        text = value.strip()
        if not text:
            raise ValueError(
                "since must be a datetime, an ISO-8601 string, or epoch seconds."
            )
        if text.endswith(("Z", "z")):
            text = text[:-1] + "+00:00"
        try:
            dt = datetime.fromisoformat(text)
        except ValueError:
            raise ValueError(
                "since must be a valid ISO-8601 date-time string."
            ) from None
    elif isinstance(value, (int, float)):
        if isinstance(value, float) and not math.isfinite(value):
            raise ValueError("since epoch seconds must be finite.")
        try:
            dt = datetime.fromtimestamp(value, tz=timezone.utc)
        except (OverflowError, OSError, ValueError):
            raise ValueError("since epoch seconds are out of range.") from None
    else:
        raise ValueError(
            "since must be a datetime, an ISO-8601 string, or epoch seconds."
        )

    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    return dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def logs_query_params(query: LogsQuery | None) -> list[tuple[str, str]]:
    """Validate a LogsQuery and return its ordered wire query parameters."""
    if query is None:
        return []
    if not isinstance(query, LogsQuery):
        raise ValueError("query must be a LogsQuery or None.")
    params: list[tuple[str, str]] = []
    if query.limit is not None:
        params.append(("limit", str(_validate_limit(query.limit))))
    if query.since is not None:
        params.append(("since", _format_since(query.since)))
    return params


def logs_stream_query_params(query: LogsStreamQuery | None) -> list[tuple[str, str]]:
    """Validate a LogsStreamQuery and return its ordered wire query parameters."""
    if query is None:
        return []
    if not isinstance(query, LogsStreamQuery):
        raise ValueError("query must be a LogsStreamQuery or None.")
    params: list[tuple[str, str]] = []
    if query.tail is not None:
        params.append(("tail", str(_validate_tail(query.tail))))
    if query.since is not None:
        params.append(("since", _format_since(query.since)))
    return params


def _validate_flags_keys(value: Any) -> str:
    if isinstance(value, str):
        keys = value
    elif isinstance(value, (list, tuple)):
        if not all(isinstance(item, str) for item in value):
            raise ValueError("keys must contain only strings.")
        keys = ",".join(value)
    else:
        raise ValueError("keys must be a string, a list/tuple of strings, or None.")
    if len(keys) > 1000:
        raise ValueError("keys must be at most 1000 characters.")
    return keys


def _validate_subject_id(value: Any) -> str:
    if not isinstance(value, str):
        raise ValueError("subject_id must be a string.")
    if len(value) < 1 or len(value) > 256:
        raise ValueError("subject_id must be between 1 and 256 characters.")
    return value


def flags_query_params(query: FlagsQuery | None) -> list[tuple[str, str]]:
    """Validate a FlagsQuery and return its ordered wire query parameters."""
    if query is None:
        return []
    if not isinstance(query, FlagsQuery):
        raise ValueError("query must be a FlagsQuery or None.")
    params: list[tuple[str, str]] = []
    if query.keys is not None:
        params.append(("keys", _validate_flags_keys(query.keys)))
    if query.subject_id is not None:
        params.append(("subjectId", _validate_subject_id(query.subject_id)))
    return params


def _validate_job_runs_limit(limit: Any) -> int:
    if isinstance(limit, bool) or not isinstance(limit, int):
        raise ValueError("limit must be an integer between 1 and 200.")
    if limit < 1 or limit > 200:
        raise ValueError("limit must be an integer between 1 and 200.")
    return limit


def job_runs_query_params(query: JobRunsQuery | None) -> list[tuple[str, str]]:
    """Validate a JobRunsQuery and return its ordered wire query parameters."""
    if query is None:
        limit = 50
    else:
        if not isinstance(query, JobRunsQuery):
            raise ValueError("query must be a JobRunsQuery or None.")
        limit = 50 if query.limit is None else query.limit
    return [("limit", str(_validate_job_runs_limit(limit)))]

def app_job_enqueue_body(
    command: Any,
    payload: Any = None,
    idempotency_key: Any = None,
    timeout_seconds: Any = None,
) -> dict[str, Any]:
    """Validate enqueue inputs and build the ``jobs.enqueue`` JSON body."""
    if not isinstance(command, str):
        raise ValueError("command must be a non-empty string of at most 1024 characters.")
    trimmed = command.strip()
    if len(trimmed) < 1 or len(trimmed) > 1024:
        raise ValueError("command must be a non-empty string of at most 1024 characters.")
    if payload is None:
        payload_value: dict[str, Any] = {}
    elif isinstance(payload, dict):
        payload_value = payload
    else:
        raise ValueError("payload must be a JSON object.")
    try:
        encoded = json.dumps(
            payload_value, separators=(",", ":"), ensure_ascii=False
        ).encode("utf-8")
    except (TypeError, ValueError):
        raise ValueError("payload must be JSON serializable.") from None
    if len(encoded) > 16 * 1024:
        raise ValueError("payload must serialize to at most 16384 bytes of JSON.")
    body: dict[str, Any] = {"command": trimmed, "payload": payload_value}
    if idempotency_key is not None:
        if not isinstance(idempotency_key, str):
            raise ValueError("idempotency_key must be a string of 1..200 characters.")
        key = idempotency_key.strip()
        if len(key) < 1 or len(key) > 200:
            raise ValueError("idempotency_key must be a string of 1..200 characters.")
        body["idempotencyKey"] = key
    if timeout_seconds is not None:
        if (
            isinstance(timeout_seconds, bool)
            or not isinstance(timeout_seconds, int)
            or timeout_seconds < 1
            or timeout_seconds > 3600
        ):
            raise ValueError("timeout_seconds must be an integer between 1 and 3600.")
        body["timeoutSeconds"] = timeout_seconds
    return body
