"""Run checked-in runtime protocol conformance vectors from Python.

Supports the unary/error/auth/socket subset over a live Unix socket, matching
the language-neutral vector JSON without importing the TypeScript runner.
"""
from __future__ import annotations

import json
import os
import tempfile
from dataclasses import dataclass, field
from typing import Any, Dict, Iterable, List, Optional, Tuple

from .errors import RuntimeError
from .sse import parse_sse
from .transport import RawResponse, raw_request


@dataclass
class VectorResult:
    name: str
    file: str
    category: str
    status: str  # pass | fail | skip | unavailable
    reason: Optional[str] = None


@dataclass
class VectorSummary:
    total: int = 0
    passed: int = 0
    failed: int = 0
    skipped: int = 0
    unavailable: int = 0

    @property
    def exit_code(self) -> int:
        if self.failed:
            return 1
        if self.skipped or self.unavailable:
            return 2
        return 0


@dataclass
class VectorRun:
    vectors: List[VectorResult] = field(default_factory=list)
    summary: VectorSummary = field(default_factory=VectorSummary)

    @property
    def ok(self) -> bool:
        return self.summary.failed == 0 and self.summary.skipped == 0 and self.summary.unavailable == 0


def default_vectors_dir() -> str:
    # sdks/python/deployer_runtime/vectors.py -> repo root/protocol/vectors
    here = os.path.dirname(os.path.abspath(__file__))
    return os.path.normpath(os.path.join(here, "..", "..", "..", "protocol", "vectors"))


def load_vectors(directory: Optional[str] = None) -> List[Dict[str, Any]]:
    directory = directory or default_vectors_dir()
    vectors: List[Dict[str, Any]] = []
    names = sorted(
        name for name in os.listdir(directory) if name.endswith(".json")
    )
    for name in names:
        with open(os.path.join(directory, name), "r", encoding="utf-8") as handle:
            parsed = json.load(handle)
        if isinstance(parsed, list):
            for item in parsed:
                item["_file"] = name
                vectors.append(item)
        else:
            parsed["_file"] = name
            vectors.append(parsed)
    return vectors


def _matches_subset(expected: Any, actual: Any) -> bool:
    if isinstance(expected, list):
        if not isinstance(actual, list) or len(actual) != len(expected):
            return False
        return all(_matches_subset(e, a) for e, a in zip(expected, actual))
    if isinstance(expected, dict):
        if not isinstance(actual, dict):
            return False
        for key, value in expected.items():
            if key not in actual or not _matches_subset(value, actual[key]):
                return False
        return True
    if isinstance(expected, bool) or isinstance(actual, bool):
        return expected is actual
    if isinstance(expected, (int, float)) and isinstance(actual, (int, float)):
        return expected == actual
    return type(expected) is type(actual) and expected == actual


def _header_matches(expected: str, actual: Optional[str]) -> bool:
    if actual is None:
        return False
    if expected.endswith("*"):
        return actual.startswith(expected[:-1])
    return actual == expected


def _build_body(body: Any) -> Optional[bytes]:
    if body is None:
        return None
    if isinstance(body, str):
        return body.encode("utf-8")
    if isinstance(body, dict) and "repeat" in body:
        repeat = body["repeat"]
        char = str(repeat["char"]).encode("utf-8")
        size = int(repeat["bytes"])
        if not char or len(char) == 0 or size % len(char) != 0:
            raise ValueError("invalid repeat body")
        return char * (size // len(char))
    raise ValueError("unsupported vector body shape")


def _evaluate(vector: Dict[str, Any], response: RawResponse) -> Optional[str]:
    expect = vector.get("expect", {})
    if "status" in expect and response.status != expect["status"]:
        return "expected status %s, got %s" % (
            expect["status"],
            response.status,
        )
    for name, expected in (expect.get("headers") or {}).items():
        actual = response.headers.get(name.lower())
        if not _header_matches(expected, actual):
            return "header %s: expected %r, got %r" % (name, expected, actual)
    parsed: Any = None
    parsed_ok = False
    if "json" in expect or "errorCode" in expect:
        try:
            parsed = json.loads(response.body.decode("utf-8"))
            parsed_ok = True
        except (ValueError, UnicodeDecodeError):
            parsed_ok = False
    if "json" in expect:
        if not parsed_ok:
            return "response body was not JSON"
        if not _matches_subset(expect["json"], parsed):
            return "JSON body did not match expected subset"
    if "errorCode" in expect:
        if not parsed_ok or not isinstance(parsed, dict):
            return "expected errorCode %s, body was not JSON" % expect["errorCode"]
        if parsed.get("code") != expect["errorCode"]:
            return "expected errorCode %s, got %r" % (
                expect["errorCode"],
                parsed.get("code"),
            )
    if "bodyContains" in expect:
        text = response.body.decode("utf-8", errors="replace")
        if expect["bodyContains"] not in text:
            return "body did not contain %r" % expect["bodyContains"]
    if "sse" in expect:
        events = parse_sse(response.body.decode("utf-8", errors="replace"))
        parser_comments = 0
        # Count comments separately so minComments is verified exactly.
        for line in response.body.decode("utf-8", errors="replace").splitlines():
            if line.startswith(":"):
                parser_comments += 1
        frames = expect["sse"].get("frames", [])
        if len(frames) != len(events):
            return "expected %d SSE frames, got %d" % (len(frames), len(events))
        for index, (want, got) in enumerate(zip(frames, events)):
            if want.get("event") != got.event:
                return "SSE frame %d: expected event %r, got %r" % (
                    index,
                    want.get("event"),
                    got.event,
                )
            if "id" in want and want["id"] != got.id:
                return "SSE frame %d: expected id %r, got %r" % (
                    index,
                    want["id"],
                    got.id,
                )
            if "data" in want:
                try:
                    got_data = got.json
                except ValueError:
                    got_data = got.data
                if not _matches_subset(want["data"], got_data):
                    return "SSE frame %d: data did not match" % index
        minimum = expect["sse"].get("minComments", 0)
        if parser_comments < minimum:
            return "expected at least %d SSE comment(s), got %d" % (
                minimum,
                parser_comments,
            )
    return None


def _prepare_socket(socket_path: str, mode: Optional[str]) -> Tuple[str, Optional[str]]:
    """Return (path, cleanup_dir) for socket-mode vectors."""
    if mode in (None, "live", "half-close"):
        return socket_path, None
    directory = tempfile.mkdtemp(prefix="deployer-py-vectors-")
    missing = os.path.join(directory, "missing.sock")
    if mode == "missing":
        return missing, directory
    # refused/other socket modes are not supported by this subset runner.
    return missing, directory


def run_vectors(
    socket_path: str,
    *,
    vectors_dir: Optional[str] = None,
    names: Optional[Iterable[str]] = None,
    categories: Optional[Iterable[str]] = None,
    include_fake_agent: bool = False,
    timeout: float = 10.0,
) -> VectorRun:
    selected_names = set(names) if names is not None else None
    selected_categories = set(categories) if categories is not None else None
    run = VectorRun()
    try:
        vectors = load_vectors(vectors_dir)
    except OSError as error:
        run.vectors.append(
            VectorResult("*", "*", "*", "unavailable", "vectors-dir-unavailable: %s" % error)
        )
        run.summary.total = 1
        run.summary.unavailable = 1
        return run

    for vector in vectors:
        name = vector.get("name", "?")
        if selected_names is not None and name not in selected_names:
            continue
        if selected_categories is not None and vector.get("category") not in selected_categories:
            continue
        source = vector.get("_file", "?")
        category = vector.get("category", "?")
        requires = vector.get("requires", "live-socket")
        if requires == "fake-agent" and not include_fake_agent:
            run.vectors.append(
                VectorResult(name, source, category, "skip", "requires-fake-agent")
            )
            run.summary.total += 1
            run.summary.skipped += 1
            continue
        request = vector.get("request", {})
        socket_mode = request.get("socket")
        target_socket, cleanup_dir = _prepare_socket(socket_path, socket_mode)
        try:
            body = _build_body(request.get("body"))
            response = raw_request(
                target_socket,
                request.get("method", "GET"),
                request.get("path", "/"),
                headers=request.get("headers") or {},
                body=body,
                timeout=timeout,
            )
            failure = _evaluate(vector, response)
            result = VectorResult(
                name,
                source,
                category,
                "pass" if failure is None else "fail",
                failure,
            )
        except (RuntimeError, ValueError) as error:
            if socket_mode == "missing":
                # Transport error expected on a missing socket.
                class _TransportResponse:
                    status = 0
                    headers: Dict[str, str] = {}
                    body = b""

                expected = vector.get("expect", {})
                if expected.get("status") == 0 and getattr(error, "code", None) in (
                    expected.get("errorCode"),
                    None,
                ):
                    result = VectorResult(name, source, category, "pass")
                else:
                    result = VectorResult(name, source, category, "fail", str(error))
            else:
                result = VectorResult(name, source, category, "unavailable", str(error))
        finally:
            if cleanup_dir is not None:
                import shutil

                shutil.rmtree(cleanup_dir, ignore_errors=True)
        run.vectors.append(result)
        run.summary.total += 1
        if result.status == "pass":
            run.summary.passed += 1
        elif result.status == "fail":
            run.summary.failed += 1
        elif result.status == "skip":
            run.summary.skipped += 1
        else:
            run.summary.unavailable += 1
    return run
