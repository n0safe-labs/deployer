"""Deployer Runtime API v1 Python SDK (standard library only)."""
from .client import (
    DEFAULT_SOCKET_PATH,
    DEFAULT_TIMEOUT_SECONDS,
    DEFAULT_TOKEN_FILE,
    RuntimeClient,
)
from .errors import (
    PlatformAbsentError,
    RUNTIME_PROTOCOL_VERSION,
    RuntimeAPIError,
    RuntimeError,
    RuntimeHttpError,
    RuntimeNetworkError,
    RuntimeTimeoutError,
    parse_http_error,
)
from .sse import SseEvent, SseParser, iter_response_sse, parse_sse
from .transport import (
    RawResponse,
    UnixHTTPConnection,
    is_unix_socket,
    raw_request,
    read_token_file,
    request_json,
)
from .vectors import (
    VectorResult,
    VectorRun,
    VectorSummary,
    default_vectors_dir,
    load_vectors,
    run_vectors,
)

__version__ = "1.0.0"

__all__ = [
    "DEFAULT_SOCKET_PATH",
    "DEFAULT_TIMEOUT_SECONDS",
    "DEFAULT_TOKEN_FILE",
    "PlatformAbsentError",
    "RUNTIME_PROTOCOL_VERSION",
    "RawResponse",
    "RuntimeAPIError",
    "RuntimeClient",
    "RuntimeError",
    "RuntimeHttpError",
    "RuntimeNetworkError",
    "RuntimeTimeoutError",
    "SseEvent",
    "SseParser",
    "UnixHTTPConnection",
    "VectorResult",
    "VectorRun",
    "VectorSummary",
    "__version__",
    "default_vectors_dir",
    "is_unix_socket",
    "iter_response_sse",
    "load_vectors",
    "parse_http_error",
    "parse_sse",
    "raw_request",
    "read_token_file",
    "request_json",
    "run_vectors",
]
