package runtimesdk

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestWhoamiAndTokenFileRotation(t *testing.T) {
	fake := startFakeServer(t, "test-token")
	dir := t.TempDir()
	tokenPath := filepath.Join(dir, "token")
	if err := os.WriteFile(tokenPath, []byte("  test-token\n"), 0o600); err != nil {
		t.Fatalf("write token: %v", err)
	}
	client := New(Options{Env: map[string]string{
		"DEPLOYER_RUNTIME_SOCKET":     fake.socketPath,
		"DEPLOYER_RUNTIME_TOKEN_FILE": tokenPath,
	}})
	if !client.IsAvailable() {
		t.Fatalf("expected client to be available")
	}
	whoami, err := client.Whoami(context.Background())
	if err != nil {
		t.Fatalf("whoami: %v", err)
	}
	if whoami.WorkloadID != "wl_conformance" || whoami.ServiceID != "svc_conformance" {
		t.Fatalf("unexpected whoami: %+v", whoami)
	}
	if fake.lastAuthorization() != "Bearer test-token" {
		t.Fatalf("expected test-token auth, got %q", fake.lastAuthorization())
	}

	// Rotation is picked up per request, not captured at construction.
	if err := os.WriteFile(tokenPath, []byte("rotated-token\n"), 0o600); err != nil {
		t.Fatalf("rewrite token: %v", err)
	}
	if _, err := client.Whoami(context.Background()); err != nil {
		t.Fatalf("whoami after rotation: %v", err)
	}
	if fake.lastAuthorization() != "Bearer rotated-token" {
		t.Fatalf("expected rotated-token auth, got %q", fake.lastAuthorization())
	}
}

func TestInfoAndHasFeature(t *testing.T) {
	fake := startFakeServer(t, "test-token")
	client := New(Options{SocketPath: fake.socketPath, Token: "test-token"})
	info, err := client.Info(context.Background())
	if err != nil {
		t.Fatalf("info: %v", err)
	}
	if info.ProtocolVersion != 1 || info.MinProtocolVersion != 1 || info.MaxProtocolVersion != 1 {
		t.Fatalf("unexpected info: %+v", info)
	}
	has, err := client.HasFeature(context.Background(), "identity")
	if err != nil || !has {
		t.Fatalf("expected identity feature, got %v err=%v", has, err)
	}
	missing, err := client.HasFeature(context.Background(), "database")
	if err != nil || missing {
		t.Fatalf("expected database feature absent, got %v err=%v", missing, err)
	}
	deployment, err := client.Deployment(context.Background())
	if err != nil {
		t.Fatalf("deployment: %v", err)
	}
	if deployment.DeploymentID != "dep_conformance" {
		t.Fatalf("unexpected deployment: %+v", deployment)
	}
}

func TestMissingPlatformIsTyped(t *testing.T) {
	client := New(Options{Env: map[string]string{}})
	if client.IsAvailable() {
		t.Fatalf("default unconfigured client must not be available")
	}
	_, err := client.Call(context.Background(), "GET", "/api/v1/meta", CallOptions{})
	var sdkErr *Error
	if !errors.As(err, &sdkErr) {
		t.Fatalf("expected *Error, got %T", err)
	}
	if sdkErr.Reason != "missing-socket" || sdkErr.Code != "UNAVAILABLE" {
		t.Fatalf("unexpected error: %+v", sdkErr)
	}

	fake := startFakeServer(t, "test-token")
	missingToken := New(Options{
		SocketPath: fake.socketPath,
		TokenFile:  filepath.Join(t.TempDir(), "absent-token"),
	})
	if missingToken.IsAvailable() {
		t.Fatalf("missing token must make client unavailable")
	}
	_, err = missingToken.Call(context.Background(), "GET", "/api/v1/meta", CallOptions{})
	if !errors.As(err, &sdkErr) {
		t.Fatalf("expected *Error, got %T", err)
	}
	if sdkErr.Reason != "missing-token" {
		t.Fatalf("expected missing-token, got %q", sdkErr.Reason)
	}
}

func TestCanonicalErrorParsingRedactsToken(t *testing.T) {
	fake := startFakeServer(t, "test-token")
	client := New(Options{SocketPath: fake.socketPath, Token: "test-token", DisableAutoNegotiate: true})
	_, err := client.Call(context.Background(), "GET", "/api/v1/conformance/error-details", CallOptions{})
	var sdkErr *Error
	if !errors.As(err, &sdkErr) {
		t.Fatalf("expected *Error, got %T", err)
	}
	if sdkErr.Status != 429 || sdkErr.Code != "RESOURCE_EXHAUSTED" || sdkErr.Reason != "quota" {
		t.Fatalf("unexpected error fields: %+v", sdkErr)
	}
	if !sdkErr.Retryable || sdkErr.RequestID != "req_go_error" {
		t.Fatalf("unexpected retryable/request id: %+v", sdkErr)
	}
	if strings.Contains(sdkErr.Message, "test-token") || !strings.Contains(sdkErr.Message, "[REDACTED]") {
		t.Fatalf("token was not redacted: %q", sdkErr.Message)
	}
	details, ok := sdkErr.Details.(map[string]any)
	if !ok {
		t.Fatalf("details is not an object: %#v", sdkErr.Details)
	}
	if details["token"] != "[REDACTED]" {
		t.Fatalf("details token not redacted: %#v", details)
	}
}

func TestPostAnd204AndUnauthenticated(t *testing.T) {
	fake := startFakeServer(t, "test-token")
	client := New(Options{SocketPath: fake.socketPath, Token: "test-token", DisableAutoNegotiate: true})
	raw, err := client.Call(context.Background(), "POST", "/api/v1/logs/emit", CallOptions{
		Body: map[string]any{"level": "info", "message": "hello"},
	})
	if err != nil {
		t.Fatalf("emit: %v", err)
	}
	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("decode emit: %v", err)
	}
	echo, _ := decoded["echo"].(map[string]any)
	if echo["message"] != "hello" {
		t.Fatalf("unexpected echo: %#v", decoded)
	}

	none, err := client.Call(context.Background(), "GET", "/api/v1/conformance/no-content", CallOptions{})
	if err != nil || none != nil {
		t.Fatalf("204 should yield nil body and nil error, got %v / %v", none, err)
	}

	bad := New(Options{SocketPath: fake.socketPath, Token: "wrong", DisableAutoNegotiate: true})
	_, err = bad.Call(context.Background(), "GET", "/api/v1/meta", CallOptions{})
	var sdkErr *Error
	if !errors.As(err, &sdkErr) || sdkErr.Status != 401 || sdkErr.Code != "UNAUTHENTICATED" {
		t.Fatalf("expected 401 UNAUTHENTICATED, got %#v", err)
	}
}

func TestNetworkErrors(t *testing.T) {
	_, err := rawRequest(context.Background(), filepath.Join(t.TempDir(), "absent.sock"), "GET", "/api/v1/meta", nil, nil, time.Second)
	if err == nil || err.Errno != "ENOENT" {
		t.Fatalf("expected ENOENT transport error, got %#v", err)
	}

	dir := t.TempDir()
	stale := filepath.Join(dir, "stale.sock")
	listener, listenErr := net.Listen("unix", stale)
	if listenErr != nil {
		t.Fatalf("listen: %v", listenErr)
	}
	if unixListener, ok := listener.(*net.UnixListener); ok {
		unixListener.SetUnlinkOnClose(false)
	}
	_ = listener.Close()
	client := New(Options{SocketPath: stale, Token: "test-token", DisableAutoNegotiate: true})
	_, err = client.Call(context.Background(), "GET", "/api/v1/meta", CallOptions{})
	if err == nil {
		t.Fatalf("expected network error on stale socket")
	}
	var sdkErr *Error
	if errors.As(err, &sdkErr) && sdkErr.Errno == "" && sdkErr.Reason != "missing-socket" {
		t.Fatalf("expected network errno, got %+v", sdkErr)
	}
}

func TestStreamSSE(t *testing.T) {
	fake := startFakeServer(t, "test-token")
	client := New(Options{SocketPath: fake.socketPath, Token: "test-token", DisableAutoNegotiate: true})
	stream, err := client.Stream(context.Background(), "/api/v1/conformance/sse/basic", StreamOptions{})
	if err != nil {
		t.Fatalf("stream: %v", err)
	}
	defer stream.Close()
	events := make([]Event, 0)
	for {
		event, nextErr := stream.Next()
		if errors.Is(nextErr, io.EOF) {
			break
		}
		if nextErr != nil {
			t.Fatalf("next: %v", nextErr)
		}
		events = append(events, event)
	}
	if len(events) != 3 {
		t.Fatalf("expected 3 events, got %d: %#v", len(events), events)
	}
	if events[0].Event != "message" || events[0].ID != "cur_1" {
		t.Fatalf("unexpected first event: %#v", events[0])
	}
	if events[1].ID != "cur_2" {
		t.Fatalf("unexpected second event: %#v", events[1])
	}
	if events[2].Event != "close" {
		t.Fatalf("unexpected final event: %#v", events[2])
	}
	payload, ok := events[0].JSON().(map[string]any)
	if !ok || payload["text"] != "hello world" {
		t.Fatalf("unexpected first event data: %#v", events[0].JSON())
	}
}
