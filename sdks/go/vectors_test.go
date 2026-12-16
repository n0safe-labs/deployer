package runtimesdk

import (
	"context"
	"testing"
)

func TestVectorRunnerUnaryErrorAuthSubset(t *testing.T) {
	fake := startFakeServer(t, "test-token")
	names := []string{
		"auth-whoami-success",
		"auth-missing-token",
		"auth-missing-scope",
		"unary-204",
		"error-invalid-argument",
		"error-not-found",
		"error-permission-denied",
		"error-unauthenticated",
		"sse-basic",
		"socket-enoent",
	}
	run, err := RunVectors(context.Background(), fake.socketPath, VectorRunOptions{
		Names:            names,
		IncludeFakeAgent: true,
	})
	if err != nil {
		t.Fatalf("run vectors: %v", err)
	}
	for _, result := range run.Results {
		if result.Status != "pass" {
			t.Errorf("vector %s (%s): %s", result.Name, result.Status, result.Reason)
		}
	}
	if run.Summary.Passed != len(names) || run.Summary.ExitCode() != 0 {
		t.Fatalf("unexpected summary: %+v results=%#v", run.Summary, run.Results)
	}
	if !run.OK() {
		t.Fatalf("expected OK run")
	}
}

func TestVectorRunnerSkipsFakeAgentVectorsByDefault(t *testing.T) {
	fake := startFakeServer(t, "test-token")
	run, err := RunVectors(context.Background(), fake.socketPath, VectorRunOptions{
		Names:            []string{"auth-whoami-success"},
		IncludeFakeAgent: false,
	})
	if err != nil {
		t.Fatalf("run vectors: %v", err)
	}
	if run.Summary.Skipped != 1 || run.Summary.ExitCode() != 2 || run.OK() {
		t.Fatalf("unexpected skip summary: %+v", run.Summary)
	}
}

func TestLoadVectorsFindsCheckedInFiles(t *testing.T) {
	vectors, err := LoadVectors(DefaultVectorsDir())
	if err != nil {
		t.Fatalf("load vectors: %v", err)
	}
	if len(vectors) < 100 {
		t.Fatalf("expected checked-in vectors, got %d", len(vectors))
	}
}
