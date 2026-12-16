package runtimesdk

import (
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

type recordedRequest struct {
	Method        string
	Path          string
	Authorization string
}

type fakeServer struct {
	socketPath string
	mu         sync.Mutex
	requests   []recordedRequest
	server     *http.Server
	listener   net.Listener
	dir        string
	token      string
}

func startFakeServer(t *testing.T, token string) *fakeServer {
	t.Helper()
	dir, err := os.MkdirTemp("/tmp", "g05go")
	if err != nil {
		t.Fatalf("mkdirtemp: %v", err)
	}
	socketPath := filepath.Join(dir, "runtime.sock")
	listener, err := net.Listen("unix", socketPath)
	if err != nil {
		_ = os.RemoveAll(dir)
		t.Fatalf("listen unix: %v", err)
	}
	fake := &fakeServer{
		socketPath: socketPath,
		listener:   listener,
		dir:        dir,
		token:      token,
	}
	server := &http.Server{Handler: http.HandlerFunc(fake.handle)}
	fake.server = server
	go func() { _ = server.Serve(listener) }()
	t.Cleanup(func() {
		_ = server.Close()
		_ = listener.Close()
		_ = os.RemoveAll(dir)
	})
	return fake
}

func (f *fakeServer) lastAuthorization() string {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.requests) == 0 {
		return ""
	}
	return f.requests[len(f.requests)-1].Authorization
}

func (f *fakeServer) record(r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.requests = append(f.requests, recordedRequest{
		Method:        r.Method,
		Path:          r.URL.Path,
		Authorization: r.Header.Get("authorization"),
	})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	payload, _ := json.Marshal(value)
	w.Header().Set("content-type", "application/json")
	w.Header().Set("x-deployer-runtime-version", "1")
	w.Header().Set("x-request-id", "req_go_test")
	w.WriteHeader(status)
	_, _ = w.Write(payload)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{"code": code, "message": message})
}

var whoamiFixture = map[string]any{
	"workloadId":      "wl_conformance",
	"serviceId":       "svc_conformance",
	"deploymentId":    "dep_conformance",
	"projectId":       "prj_conformance",
	"environment":     "test",
	"node":            "node_conformance",
	"scopes":          []string{"identity", "discovery", "logs.read"},
	"protocolVersion": 1,
}

var logLine1 = map[string]any{
	"id":             "cur_1",
	"containerId":    "cid_conformance",
	"containerName":  "web",
	"at":             "2026-01-01T00:00:01.000Z",
	"stream":         "stdout",
	"level":          "info",
	"text":           "hello world",
}

var logLine2 = map[string]any{
	"id":             "cur_2",
	"containerId":    "cid_conformance",
	"containerName":  "web",
	"at":             "2026-01-01T00:00:02.000Z",
	"stream":         "stdout",
	"level":          "warn",
	"text":           "warn line",
}

var statusByCode = map[string]int{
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

func (f *fakeServer) handle(w http.ResponseWriter, r *http.Request) {
	f.record(r)
	path := r.URL.Path
	if path == "/api/v1/conformance/no-content" && r.Method == http.MethodGet {
		w.Header().Set("x-deployer-runtime-version", "1")
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if strings.HasPrefix(path, "/api/v1/conformance/errors/") && r.Method == http.MethodGet {
		code := path[strings.LastIndex(path, "/")+1:]
		status := statusByCode[code]
		if status == 0 {
			status = 500
		}
		writeError(w, status, code, code+" fixture")
		return
	}
	if path == "/api/v1/conformance/sse/basic" && r.Method == http.MethodGet {
		w.Header().Set("content-type", "text/event-stream")
		w.Header().Set("x-deployer-runtime-version", "1")
		w.WriteHeader(http.StatusOK)
		line1, _ := json.Marshal(logLine1)
		line2, _ := json.Marshal(logLine2)
		fmt.Fprint(w, ": keepalive\n\n")
		fmt.Fprintf(w, "event: message\nid: cur_1\ndata: %s\n\n", line1)
		fmt.Fprintf(w, "event: message\nid: cur_2\ndata: %s\n\n", line2)
		fmt.Fprint(w, "event: close\n\n\n")
		return
	}
	if path == "/api/v1/conformance/error-details" {
		w.Header().Set("content-type", "application/json")
		w.Header().Set("x-deployer-runtime-version", "1")
		w.Header().Set("x-request-id", "req_go_error")
		w.WriteHeader(429)
		payload, _ := json.Marshal(map[string]any{
			"code":    "RESOURCE_EXHAUSTED",
			"message": "quota exhausted for " + f.token,
			"reason":  "quota",
			"details": map[string]any{"limit": 1, "token": f.token},
		})
		_, _ = w.Write(payload)
		return
	}
	if path == "/api/v1/logs/emit" && r.Method == http.MethodPost {
		auth := r.Header.Get("authorization")
		if auth != "Bearer "+f.token && auth != "Bearer rotated-token" {
			writeError(w, 401, "UNAUTHENTICATED", "token rejected")
			return
		}
		var body any
		_ = json.NewDecoder(r.Body).Decode(&body)
		writeJSON(w, 201, map[string]any{"accepted": 1, "echo": body})
		return
	}
	if r.Header.Get("x-deployer-runtime-version") != "1" {
		writeError(w, 426, "FAILED_PRECONDITION", "runtime protocol version required")
		return
	}
	auth := r.Header.Get("authorization")
	if !strings.HasPrefix(auth, "Bearer ") {
		writeError(w, 401, "UNAUTHENTICATED", "A valid workload token is required")
		return
	}
	token := strings.TrimPrefix(auth, "Bearer ")
	if token != f.token && token != "rotated-token" && token != "tok_limited" {
		writeError(w, 401, "UNAUTHENTICATED", "token rejected")
		return
	}
	switch {
	case path == "/api/v1/meta" && r.Method == http.MethodGet:
		writeJSON(w, 200, map[string]any{
			"protocolVersion":    1,
			"minProtocolVersion": 1,
			"maxProtocolVersion": 1,
			"features":           []string{"identity", "discovery", "logs"},
		})
	case path == "/api/v1/meta/whoami" && r.Method == http.MethodGet:
		if token == "tok_limited" {
			writeError(w, 403, "PERMISSION_DENIED", "scope required")
			return
		}
		writeJSON(w, 200, whoamiFixture)
	case path == "/api/v1/discovery/services" && r.Method == http.MethodGet:
		if token == "tok_limited" {
			writeError(w, 403, "PERMISSION_DENIED", "scope required")
			return
		}
		writeJSON(w, 200, map[string]any{"services": []any{}})
	case path == "/api/v1/meta/deployment" && r.Method == http.MethodGet:
		writeJSON(w, 200, map[string]any{
			"deploymentId": "dep_conformance",
			"environment":  "test",
			"serviceId":    "svc_conformance",
			"projectId":    "prj_conformance",
			"image":        "ghcr.io/deployer/conformance:1",
		})
	default:
		writeError(w, 404, "NOT_FOUND", "Not found")
	}
}
