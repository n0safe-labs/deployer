package runtimesdk

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"time"
)

// Vector is one checked-in language-neutral conformance vector.
type Vector struct {
	Name     string `json:"name"`
	Category string `json:"category"`
	Request  struct {
		Method  string            `json:"method"`
		Path    string            `json:"path"`
		Headers map[string]string `json:"headers"`
		Body    json.RawMessage   `json:"body"`
		Socket  string            `json:"socket"`
	} `json:"request"`
	Expect struct {
		Status       *int              `json:"status"`
		Headers      map[string]string `json:"headers"`
		JSON         json.RawMessage   `json:"json"`
		BodyContains string            `json:"bodyContains"`
		ErrorCode    string            `json:"errorCode"`
		SSE          *struct {
			Frames []struct {
				Event string          `json:"event"`
				ID    string          `json:"id"`
				Data  json.RawMessage `json:"data"`
			} `json:"frames"`
			MinComments int `json:"minComments"`
		} `json:"sse"`
	} `json:"expect"`
	Requires string `json:"requires"`
	File     string `json:"-"`
}

// VectorResult is the outcome for one vector.
type VectorResult struct {
	Name     string
	File     string
	Category string
	Status   string // pass | fail | skip | unavailable
	Reason   string
}

// VectorSummary counts outcomes; ExitCode matches the conformance CLI.
type VectorSummary struct {
	Total       int
	Passed      int
	Failed      int
	Skipped     int
	Unavailable int
}

// ExitCode is 1 on any failure, 2 on skips/unavailable, 0 otherwise.
func (s VectorSummary) ExitCode() int {
	if s.Failed > 0 {
		return 1
	}
	if s.Skipped > 0 || s.Unavailable > 0 {
		return 2
	}
	return 0
}

// VectorRun holds every result and the summary.
type VectorRun struct {
	Results []VectorResult
	Summary VectorSummary
}

// OK reports whether every selected vector passed.
func (r VectorRun) OK() bool {
	return r.Summary.ExitCode() == 0
}

// DefaultVectorsDir resolves protocol/vectors relative to this source file
// when run from the repository, otherwise relative to the current directory.
func DefaultVectorsDir() string {
	candidates := []string{
		filepath.Join("..", "..", "protocol", "vectors"),
		filepath.Join("protocol", "vectors"),
	}
	for _, candidate := range candidates {
		if info, err := os.Stat(candidate); err == nil && info.IsDir() {
			absolute, err := filepath.Abs(candidate)
			if err == nil {
				return absolute
			}
			return candidate
		}
	}
	return filepath.Join("..", "..", "protocol", "vectors")
}

// LoadVectors reads every *.json vector in directory in lexicographic order.
func LoadVectors(directory string) ([]Vector, error) {
	entries, err := os.ReadDir(directory)
	if err != nil {
		return nil, err
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		if !entry.IsDir() && strings.HasSuffix(entry.Name(), ".json") {
			names = append(names, entry.Name())
		}
	}
	sort.Strings(names)
	vectors := make([]Vector, 0, len(names))
	for _, name := range names {
		payload, err := os.ReadFile(filepath.Join(directory, name))
		if err != nil {
			return nil, err
		}
		var single Vector
		if err := json.Unmarshal(payload, &single); err != nil {
			return nil, fmt.Errorf("%s: %w", name, err)
		}
		single.File = name
		vectors = append(vectors, single)
	}
	return vectors, nil
}

// VectorRunOptions filters the runner and controls fake-agent fixture vectors.
type VectorRunOptions struct {
	Directory        string
	Names            []string
	Categories       []string
	IncludeFakeAgent bool
	Timeout          time.Duration
}

func (o VectorRunOptions) timeout() time.Duration {
	if o.Timeout > 0 {
		return o.Timeout
	}
	return 10 * time.Second
}

func vectorRequestPath(path string) string {
	if strings.HasPrefix(path, "/api/") {
		return path
	}
	if strings.HasPrefix(path, "/v1/") {
		return "/api" + path
	}
	return path
}

func buildVectorBody(raw json.RawMessage) ([]byte, error) {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "null" {
		return nil, nil
	}
	var text string
	if err := json.Unmarshal(raw, &text); err == nil {
		return []byte(text), nil
	}
	var repeat struct {
		Repeat struct {
			Char  string `json:"char"`
			Bytes int    `json:"bytes"`
		} `json:"repeat"`
	}
	if err := json.Unmarshal(raw, &repeat); err != nil {
		return nil, fmt.Errorf("unsupported vector body shape")
	}
	if repeat.Repeat.Char == "" || repeat.Repeat.Bytes <= 0 {
		return nil, fmt.Errorf("invalid repeat body")
	}
	charBytes := []byte(repeat.Repeat.Char)
	if repeat.Repeat.Bytes%len(charBytes) != 0 {
		return nil, fmt.Errorf("repeat.bytes must be divisible by UTF-8 length")
	}
	count := repeat.Repeat.Bytes / len(charBytes)
	return []byte(strings.Repeat(repeat.Repeat.Char, count)), nil
}

func matchesJSONSubset(expected, actual any) bool {
	switch want := expected.(type) {
	case []any:
		got, ok := actual.([]any)
		if !ok || len(got) != len(want) {
			return false
		}
		for index := range want {
			if !matchesJSONSubset(want[index], got[index]) {
				return false
			}
		}
		return true
	case map[string]any:
		got, ok := actual.(map[string]any)
		if !ok {
			return false
		}
		for key, value := range want {
			actualValue, present := got[key]
			if !present || !matchesJSONSubset(value, actualValue) {
				return false
			}
		}
		return true
	default:
		return reflect.DeepEqual(expected, actual)
	}
}

func headerMatches(expected string, actual string, present bool) bool {
	if !present {
		return false
	}
	if strings.HasSuffix(expected, "*") {
		return strings.HasPrefix(actual, strings.TrimSuffix(expected, "*"))
	}
	return actual == expected
}

func evaluateVector(vector Vector, response *RawResponse) string {
	if vector.Expect.Status != nil && response.Status != *vector.Expect.Status {
		return fmt.Sprintf("expected status %d, got %d", *vector.Expect.Status, response.Status)
	}
	for name, expected := range vector.Expect.Headers {
		actual := response.Headers.Get(name)
		if actual == "" {
			values := response.Headers.Values(name)
			if len(values) > 0 {
				actual = strings.Join(values, ", ")
			}
		}
		present := actual != "" || len(response.Headers.Values(name)) > 0
		if !headerMatches(expected, actual, present) {
			return fmt.Sprintf("header %s: expected %q, got %q", name, expected, actual)
		}
	}
	var parsed any
	parsedOK := false
	if len(vector.Expect.JSON) > 0 || vector.Expect.ErrorCode != "" {
		if err := json.Unmarshal(response.Body, &parsed); err == nil {
			parsedOK = true
		}
	}
	if len(vector.Expect.JSON) > 0 {
		if !parsedOK {
			return "response body was not JSON"
		}
		var expected any
		if err := json.Unmarshal(vector.Expect.JSON, &expected); err != nil {
			return "invalid expected JSON"
		}
		if !matchesJSONSubset(expected, parsed) {
			return "JSON body did not match expected subset"
		}
	}
	if vector.Expect.ErrorCode != "" {
		record, ok := parsed.(map[string]any)
		if !parsedOK || !ok {
			return fmt.Sprintf("expected errorCode %s, body was not JSON", vector.Expect.ErrorCode)
		}
		code, _ := record["code"].(string)
		if code != vector.Expect.ErrorCode {
			return fmt.Sprintf("expected errorCode %s, got %q", vector.Expect.ErrorCode, code)
		}
	}
	if vector.Expect.BodyContains != "" && !strings.Contains(string(response.Body), vector.Expect.BodyContains) {
		return fmt.Sprintf("body did not contain %q", vector.Expect.BodyContains)
	}
	if vector.Expect.SSE != nil {
		parser := NewSSEParser()
		events := parser.Feed(response.Body)
		events = append(events, parser.End()...)
		if len(events) != len(vector.Expect.SSE.Frames) {
			return fmt.Sprintf("expected %d SSE frames, got %d", len(vector.Expect.SSE.Frames), len(events))
		}
		for index, want := range vector.Expect.SSE.Frames {
			got := events[index]
			if want.Event != got.Event {
				return fmt.Sprintf("SSE frame %d: expected event %q, got %q", index, want.Event, got.Event)
			}
			if want.ID != "" && want.ID != got.ID {
				return fmt.Sprintf("SSE frame %d: expected id %q, got %q", index, want.ID, got.ID)
			}
			if len(want.Data) > 0 {
				var wantData any
				if err := json.Unmarshal(want.Data, &wantData); err != nil {
					return fmt.Sprintf("SSE frame %d: invalid expected data", index)
				}
				gotData := got.JSON()
				if !matchesJSONSubset(wantData, gotData) {
					return fmt.Sprintf("SSE frame %d: data did not match", index)
				}
			}
		}
		if parser.Comments() < vector.Expect.SSE.MinComments {
			return fmt.Sprintf("expected at least %d SSE comment(s), got %d", vector.Expect.SSE.MinComments, parser.Comments())
		}
	}
	return ""
}

// RunVectors executes checked-in vectors against a live Unix socket. The
// unary/error/auth/socket subset is supported (including SSE body assertions);
// fake-agent fixture vectors are skipped unless IncludeFakeAgent is true.
func RunVectors(ctx context.Context, socketPath string, options VectorRunOptions) (VectorRun, error) {
	directory := options.Directory
	if directory == "" {
		directory = DefaultVectorsDir()
	}
	vectors, err := LoadVectors(directory)
	if err != nil {
		return VectorRun{}, err
	}
	nameFilter := map[string]bool{}
	for _, name := range options.Names {
		nameFilter[name] = true
	}
	categoryFilter := map[string]bool{}
	for _, category := range options.Categories {
		categoryFilter[category] = true
	}
	run := VectorRun{Results: make([]VectorResult, 0)}
	for _, vector := range vectors {
		if len(nameFilter) > 0 && !nameFilter[vector.Name] {
			continue
		}
		if len(categoryFilter) > 0 && !categoryFilter[vector.Category] {
			continue
		}
		result := VectorResult{Name: vector.Name, File: vector.File, Category: vector.Category}
		if vector.Requires == "fake-agent" && !options.IncludeFakeAgent {
			result.Status = "skip"
			result.Reason = "requires-fake-agent"
			run.Results = append(run.Results, result)
			run.Summary.Total++
			run.Summary.Skipped++
			continue
		}
		targetSocket := socketPath
		cleanupDir := ""
		if vector.Request.Socket == "missing" {
			tempDir, tempErr := os.MkdirTemp("", "deployer-go-vectors-")
			if tempErr != nil {
				result.Status = "unavailable"
				result.Reason = tempErr.Error()
				run.Results = append(run.Results, result)
				run.Summary.Total++
				run.Summary.Unavailable++
				continue
			}
			cleanupDir = tempDir
			targetSocket = filepath.Join(tempDir, "missing.sock")
		}
		body, bodyErr := buildVectorBody(vector.Request.Body)
		if bodyErr != nil {
			result.Status = "fail"
			result.Reason = bodyErr.Error()
		} else {
			response, transportErr := rawRequest(
				ctx,
				targetSocket,
				strings.ToUpper(vector.Request.Method),
				vectorRequestPath(vector.Request.Path),
				vector.Request.Headers,
				body,
				options.timeout(),
			)
			if transportErr != nil {
				if vector.Request.Socket == "missing" &&
					vector.Expect.Status != nil && *vector.Expect.Status == 0 &&
					vector.Expect.ErrorCode != "" &&
					(transportErr.Errno == vector.Expect.ErrorCode || transportErr.Code == vector.Expect.ErrorCode) {
					result.Status = "pass"
				} else if vector.Request.Socket == "live" || vector.Request.Socket == "" {
					result.Status = "unavailable"
					result.Reason = transportErr.Message
				} else {
					result.Status = "fail"
					result.Reason = transportErr.Message
				}
			} else {
				failure := evaluateVector(vector, response)
				if failure == "" {
					result.Status = "pass"
				} else {
					result.Status = "fail"
					result.Reason = failure
				}
			}
		}
		if cleanupDir != "" {
			_ = os.RemoveAll(cleanupDir)
		}
		run.Results = append(run.Results, result)
		run.Summary.Total++
		switch result.Status {
		case "pass":
			run.Summary.Passed++
		case "fail":
			run.Summary.Failed++
		case "skip":
			run.Summary.Skipped++
		default:
			run.Summary.Unavailable++
		}
	}
	return run, nil
}
