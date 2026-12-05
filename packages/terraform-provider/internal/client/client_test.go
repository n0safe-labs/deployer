package client

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func newTestClient(t *testing.T, endpoint, token string) *Client {
	t.Helper()
	client, err := New(Config{
		Endpoint:  endpoint,
		Token:     token,
		Headers:   map[string]string{"X-Custom": "present"},
		Timeout:   2 * time.Second,
		UserAgent: "terraform-provider-deployer/test",
	})
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	return client
}

func TestAuthHeaders(t *testing.T) {
	var seen http.Header
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = r.Header.Clone()
		if r.URL.Path != "/api/projects/abc" {
			t.Errorf("path = %q, want /api/projects/abc", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"project":{"id":"abc","name":"demo"},"services":[]}`))
	}))
	defer server.Close()

	client := newTestClient(t, server.URL+"/api/", "dk_live_secret")
	if _, err := client.GetProject(context.Background(), "abc"); err != nil {
		t.Fatalf("GetProject: %v", err)
	}

	if got := seen.Get("Authorization"); got != "Bearer dk_live_secret" {
		t.Fatalf("Authorization = %q", got)
	}
	if got := seen.Get("X-Api-Key"); got != "dk_live_secret" {
		t.Fatalf("X-Api-Key = %q", got)
	}
	if got := seen.Get("X-Custom"); got != "present" {
		t.Fatalf("X-Custom = %q", got)
	}
	if got := seen.Get("User-Agent"); got != "terraform-provider-deployer/test" {
		t.Fatalf("User-Agent = %q", got)
	}
	if got := seen.Get("Accept"); got != "application/json" {
		t.Fatalf("Accept = %q", got)
	}
}

func TestSessionTokenDoesNotSetAPIKeyHeader(t *testing.T) {
	var seen http.Header
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = r.Header.Clone()
		_, _ = w.Write([]byte(`{"project":{"id":"abc","name":"demo"},"services":[]}`))
	}))
	defer server.Close()

	client := newTestClient(t, server.URL, "session-token")
	if _, err := client.GetProject(context.Background(), "abc"); err != nil {
		t.Fatalf("GetProject: %v", err)
	}
	if got := seen.Get("X-Api-Key"); got != "" {
		t.Fatalf("X-Api-Key = %q, want empty for a session token", got)
	}
}

func TestEndpointValidation(t *testing.T) {
	cases := []string{
		"",
		"deployer.example.com",
		"ftp://deployer.example.com",
		"https://user:pass@deployer.example.com",
		"https://deployer.example.com?token=x",
		"https://deployer.example.com#fragment",
	}
	for _, endpoint := range cases {
		if _, err := New(Config{Endpoint: endpoint, Token: "dk_x"}); err == nil {
			t.Errorf("New(%q) accepted an invalid endpoint", endpoint)
		}
	}
}

func TestProtectedHeadersAreRejected(t *testing.T) {
	for _, header := range []string{"Authorization", "x-api-key", "Accept", "Content-Type", "User-Agent"} {
		if _, err := New(Config{Endpoint: "https://example.com", Token: "dk_x", Headers: map[string]string{header: "x"}}); err == nil {
			t.Errorf("header %q was accepted", header)
		}
	}
}

func TestNotFoundErrorIsNormalizedAndRedacted(t *testing.T) {
	const token = "dk_super_secret"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte(`{"defined":true,"code":"NOT_FOUND","message":"Project missing for token ` + token + `","data":{"statusCode":404,"code":"NOT_FOUND","message":"Project missing for token ` + token + `"}}`))
	}))
	defer server.Close()

	client := newTestClient(t, server.URL, token)
	_, err := client.GetProject(context.Background(), "missing")
	if err == nil {
		t.Fatal("expected an error")
	}
	if !IsNotFound(err) {
		t.Fatalf("IsNotFound(%v) = false", err)
	}
	var apiErr *APIError
	if !errors.As(err, &apiErr) {
		t.Fatalf("error type = %T", err)
	}
	if apiErr.Status != 404 || apiErr.Code != "NOT_FOUND" || !strings.Contains(apiErr.Message, "Project missing") {
		t.Fatalf("APIError = %+v", apiErr)
	}
	if strings.Contains(err.Error(), token) || strings.Contains(err.Error(), "dk_") {
		t.Fatalf("error leaked the token: %v", err)
	}
}

func TestPlainTextError(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte("Unauthorized"))
	}))
	defer server.Close()

	client := newTestClient(t, server.URL, "dk_x")
	_, err := client.ListProjects(context.Background(), "")
	if err == nil {
		t.Fatal("expected an error")
	}
	var apiErr *APIError
	if !errors.As(err, &apiErr) || apiErr.Status != 401 {
		t.Fatalf("error = %#v", err)
	}
	if !strings.Contains(err.Error(), "Unauthorized") {
		t.Fatalf("error did not keep the text: %v", err)
	}
}

func TestTimeout(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		time.Sleep(150 * time.Millisecond)
		_, _ = w.Write([]byte(`{}`))
	}))
	defer server.Close()

	client, err := New(Config{Endpoint: server.URL, Token: "dk_x", Timeout: 20 * time.Millisecond})
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	_, err = client.ListProjects(context.Background(), "")
	var timeoutErr *TimeoutError
	if !errors.As(err, &timeoutErr) {
		t.Fatalf("error = %T %v, want *TimeoutError", err, err)
	}
	if strings.Contains(err.Error(), "dk_x") {
		t.Fatalf("timeout error leaked the token: %v", err)
	}
}

func TestRedirectIsNotFollowed(t *testing.T) {
	var followups atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/other" {
			followups.Add(1)
			_, _ = w.Write([]byte(`{}`))
			return
		}
		http.Redirect(w, r, "/other", http.StatusFound)
	}))
	defer server.Close()

	client := newTestClient(t, server.URL, "dk_x")
	_, err := client.ListProjects(context.Background(), "")
	if err == nil {
		t.Fatal("expected a redirect status error")
	}
	if followups.Load() != 0 {
		t.Fatalf("provider followed the redirect %d times", followups.Load())
	}
	var apiErr *APIError
	if !errors.As(err, &apiErr) || apiErr.Status != http.StatusFound {
		t.Fatalf("error = %#v", err)
	}
}

func TestListProjectsCollectsEveryPage(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		offset := r.URL.Query().Get("offset")
		switch offset {
		case "0":
			_, _ = w.Write([]byte(`{"items":[{"id":"a","name":"A"},{"id":"b","name":"B"}],"total":3}`))
		case "2":
			_, _ = w.Write([]byte(`{"items":[{"id":"c","name":"C"}],"total":3}`))
		default:
			t.Errorf("unexpected offset %q", offset)
			_, _ = w.Write([]byte(`{"items":[],"total":3}`))
		}
	}))
	defer server.Close()

	client := newTestClient(t, server.URL, "dk_x")
	projects, err := client.ListProjects(context.Background(), "")
	if err != nil {
		t.Fatalf("ListProjects: %v", err)
	}
	if len(projects) != 3 {
		t.Fatalf("got %d projects, want 3", len(projects))
	}
	if projects[2].ID != "c" {
		t.Fatalf("last project = %+v", projects[2])
	}
}

func TestInvalidSuccessBody(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`not json`))
	}))
	defer server.Close()

	client := newTestClient(t, server.URL, "dk_x")
	_, err := client.GetProject(context.Background(), "abc")
	var invalid *InvalidResponseError
	if !errors.As(err, &invalid) {
		t.Fatalf("error = %T %v, want *InvalidResponseError", err, err)
	}
}

func TestResolveProjectGroupID(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/groups/sync" {
			t.Errorf("path = %s", r.URL.Path)
		}
		if r.Method != http.MethodPost {
			t.Errorf("method = %s", r.Method)
		}
		_, _ = w.Write([]byte(`{
			"groups":[{"id":"g1","parentId":null,"name":"Company","slug":"company","path":"company","projectId":null,"reserved":false,"depth":1,"services":0,"groups":1},
			          {"id":"g2","parentId":"g1","name":"Shop","slug":"shop","path":"company/shop","projectId":"p1","reserved":false,"depth":2,"services":0,"groups":0}],
			"services":[]
		}`))
	}))
	defer server.Close()

	client := newTestClient(t, server.URL, "dk_x")
	groupID, err := client.ResolveProjectGroupID(context.Background(), "p1")
	if err != nil {
		t.Fatalf("ResolveProjectGroupID: %v", err)
	}
	if groupID != "g2" {
		t.Fatalf("groupID = %q, want g2", groupID)
	}
}

func TestAPIErrorRetryability(t *testing.T) {
	cases := []struct {
		status int
		want   bool
	}{
		{429, true},
		{500, true},
		{503, true},
		{501, false},
		{400, false},
	}
	for _, tc := range cases {
		err := newAPIError(http.MethodGet, "/x", tc.status, []byte(fmt.Sprintf(`{"message":"x"}`)), "")
		if err.Retryable != tc.want {
			t.Errorf("status %d retryable = %v, want %v", tc.status, err.Retryable, tc.want)
		}
	}
}
