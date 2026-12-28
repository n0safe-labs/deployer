package runtime

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

const (
	lineJSON1 = `{"id":"c1:t1:0","containerId":"c1","containerName":"web.1","at":"2026-01-01T00:00:00.000000000Z","stream":"stdout","level":"info","text":"héllo ✓"}`
	lineJSON2 = `{"id":"c1:t2:1","containerId":"c1","containerName":"web.1","at":"2026-01-01T00:00:01.000000000Z","stream":"stderr","level":"warn","text":"second line"}`
	lineJSON3 = `{"id":"c1:t3:2","containerId":"c1","containerName":"web.1","at":"2026-01-01T00:00:02.000000000Z","stream":"stderr","level":"error","text":"third line"}`
)

func writeErrorResponse(w http.ResponseWriter, status int, requestID, body string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Request-Id", requestID)
	w.WriteHeader(status)
	_, _ = io.WriteString(w, body)
}

func TestSSEIncrementalFragmentedParsing(t *testing.T) {
	resetRuntimeEnv(t)
	splitLine := "data: {\"id\":\"c1:t4:3\",\"containerId\":\"c1\",\"containerName\":\"web.1\",\"at\":\"2026-01-01T00:00:03.000000000Z\",\"stream\":\"stdout\",\"level\":\"info\",\ndata: \"text\":\"split data\"}\n\n"
	payload := ": \n\n" +
		": keep-alive\r\n\r\n" +
		"id: 1\nretry: 15000\n" +
		"data: " + lineJSON1 + "\r\n\r\n" +
		"event: message\r\n" +
		"data: " + lineJSON2 + "\r\n\r\n" +
		"data: " + lineJSON3 + "\n\n" +
		splitLine +
		"event: close\n" +
		"data: optional\n\n"
	fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
		flusher := startSSE(w, "req-sse")
		for i := 0; i < len(payload); i += 13 {
			end := i + 13
			if end > len(payload) {
				end = len(payload)
			}
			if _, err := io.WriteString(w, payload[i:end]); err != nil {
				return
			}
			if flusher != nil {
				flusher.Flush()
			}
			if i%65 == 0 {
				time.Sleep(time.Millisecond)
			}
		}
	})
	client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
	stream, err := client.Logs.Stream(context.Background(), LogsStreamQuery{})
	if err != nil {
		t.Fatalf("Logs.Stream: %v", err)
	}
	defer stream.Close()

	wantIDs := []string{"c1:t1:0", "c1:t2:1", "c1:t3:2", "c1:t4:3"}
	wantTexts := []string{"héllo ✓", "second line", "third line", "split data"}
	wantStreams := []string{"stdout", "stderr", "stderr", "stdout"}
	wantLevels := []string{"info", "warn", "error", "info"}
	for i := range wantIDs {
		line, ok, err := stream.Next()
		if err != nil || !ok {
			t.Fatalf("Next %d: ok=%v err=%v", i, ok, err)
		}
		if line.ID != wantIDs[i] || line.Text != wantTexts[i] || line.Stream != wantStreams[i] || line.Level != wantLevels[i] {
			t.Fatalf("Next %d unexpected line: %+v", i, line)
		}
		if line.ContainerID != "c1" || line.ContainerName != "web.1" || !strings.HasPrefix(line.At, "2026-01-01T00:00:0") {
			t.Fatalf("Next %d unexpected metadata: %+v", i, line)
		}
	}
	if _, ok, err := stream.Next(); err != nil || ok {
		t.Fatalf("expected clean close event, ok=%v err=%v", ok, err)
	}
	if _, ok, err := stream.Next(); err != nil || ok {
		t.Fatalf("expected false,nil after close event, ok=%v err=%v", ok, err)
	}
	requests := fs.requestsSnapshot()
	if len(requests) != 1 || requests[0].path != "/api/v1/logs/stream" || requests[0].header.Get("Accept") != "text/event-stream" {
		t.Fatalf("unexpected stream request: %+v", requests)
	}
}

func TestSSEEventError(t *testing.T) {
	resetRuntimeEnv(t)
	payload := fmt.Sprintf(`{"defined":false,"code":"INTERNAL_SERVER_ERROR","message":"boom %s and Bearer leakme123","data":{"statusCode":500,"code":"INTERNAL_SERVER_ERROR","message":"data boom","orpcCode":"INTERNAL_SERVER_ERROR","detail":"Authorization: Bearer %s"},"requestId":"body-req-9"}`, testToken, testToken)
	fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
		startSSE(w, "hdr-req-9")
		_, _ = io.WriteString(w, "event: error\ndata: "+payload+"\n\n")
	})
	client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
	stream, err := client.Logs.Stream(context.Background(), LogsStreamQuery{})
	if err != nil {
		t.Fatalf("Logs.Stream: %v", err)
	}
	defer stream.Close()

	line, ok, err := stream.Next()
	if ok || line.Text != "" {
		t.Fatalf("expected no log line, got %+v ok=%v", line, ok)
	}
	rerr := runtimeErr(t, err)
	if rerr.Kind != KindHTTP || rerr.Status != 200 || rerr.Code != "INTERNAL_SERVER_ERROR" || rerr.ORPCCode != "INTERNAL_SERVER_ERROR" || rerr.RequestID != "body-req-9" || rerr.Retryable {
		t.Fatalf("unexpected stream error: %+v", rerr)
	}
	if !strings.Contains(rerr.Message, "[REDACTED]") {
		t.Fatalf("expected redacted message, got %q", rerr.Message)
	}
	detailsText := fmt.Sprintf("%v", rerr.Details)
	for _, leaked := range []string{testToken, "leakme123"} {
		if strings.Contains(rerr.Message, leaked) || strings.Contains(detailsText, leaked) {
			t.Fatalf("stream error leaked %q: message=%q details=%v", leaked, rerr.Message, rerr.Details)
		}
	}
	if _, ok, err := stream.Next(); err != nil || ok {
		t.Fatalf("expected false,nil after stream error, ok=%v err=%v", ok, err)
	}
}

func TestSSEAbruptEOF(t *testing.T) {
	resetRuntimeEnv(t)
	fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
		startSSE(w, "req-eof")
		_, _ = io.WriteString(w, "data: "+lineJSON1+"\n\n")
	})
	client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
	stream, err := client.Logs.Stream(context.Background(), LogsStreamQuery{})
	if err != nil {
		t.Fatalf("Logs.Stream: %v", err)
	}
	defer stream.Close()

	line, ok, err := stream.Next()
	if err != nil || !ok || line.ID != "c1:t1:0" || line.Text != "héllo ✓" {
		t.Fatalf("unexpected first line: %+v ok=%v err=%v", line, ok, err)
	}
	_, ok, err = stream.Next()
	if ok {
		t.Fatal("expected no clean end on abrupt EOF")
	}
	rerr := runtimeErr(t, err)
	if rerr.Kind != KindNetwork || !rerr.Retryable || !strings.Contains(rerr.Message, "before a close or error event") {
		t.Fatalf("unexpected EOF error: %+v", rerr)
	}
}

func TestSSEMalformedFrames(t *testing.T) {
	cases := []struct {
		name  string
		frame string
	}{
		{"malformed-json", "data: not-json\n\n"},
		{"missing-field", "data: {\"id\":\"only-id\"}\n\n"},
	}
	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			resetRuntimeEnv(t)
			fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
				startSSE(w, "req-malformed")
				_, _ = io.WriteString(w, tc.frame)
			})
			client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
			stream, err := client.Logs.Stream(context.Background(), LogsStreamQuery{})
			if err != nil {
				t.Fatalf("Logs.Stream: %v", err)
			}
			defer stream.Close()
			_, ok, err := stream.Next()
			if ok {
				t.Fatal("expected no log line for malformed frame")
			}
			rerr := runtimeErr(t, err)
			if rerr.Kind != KindHTTP || rerr.Status != 200 || rerr.Code != "MALFORMED_RESPONSE" || rerr.Retryable {
				t.Fatalf("unexpected malformed frame error: %+v", rerr)
			}
			if _, ok, err := stream.Next(); err != nil || ok {
				t.Fatalf("expected false,nil after malformed frame error, ok=%v err=%v", ok, err)
			}
		})
	}
}

func TestStreamOpenErrors(t *testing.T) {
	t.Run("forbidden403", func(t *testing.T) {
		resetRuntimeEnv(t)
		fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
			writeErrorResponse(w, 403, "hdr-403", `{"defined":true,"code":"FORBIDDEN","message":"Workload token lacks required scope: logs.read","data":{"statusCode":403,"code":"FORBIDDEN","message":"Workload token lacks required scope: logs.read","orpcCode":"FORBIDDEN"}}`)
		})
		client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
		stream, err := client.Logs.Stream(context.Background(), LogsStreamQuery{})
		if stream != nil {
			t.Fatal("expected nil stream on 403")
		}
		rerr := runtimeErr(t, err)
		if rerr.Kind != KindHTTP || rerr.Status != 403 || rerr.Code != "FORBIDDEN" || rerr.Retryable {
			t.Fatalf("unexpected error: %+v", rerr)
		}
	})

	t.Run("badGateway502", func(t *testing.T) {
		resetRuntimeEnv(t)
		fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
			writeErrorResponse(w, 502, "hdr-502", `{"defined":true,"code":"BAD_GATEWAY","message":"Could not follow logs for deployment 'dep': engine failed","data":{"statusCode":502,"code":"BAD_GATEWAY","message":"Could not follow logs for deployment 'dep': engine failed","orpcCode":"BAD_GATEWAY"}}`)
		})
		client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
		stream, err := client.Logs.Stream(context.Background(), LogsStreamQuery{})
		if stream != nil {
			t.Fatal("expected nil stream on 502")
		}
		rerr := runtimeErr(t, err)
		if rerr.Kind != KindHTTP || rerr.Status != 502 || rerr.Code != "BAD_GATEWAY" || !rerr.Retryable {
			t.Fatalf("unexpected error: %+v", rerr)
		}
	})

	t.Run("wrongContentType", func(t *testing.T) {
		resetRuntimeEnv(t)
		fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("X-Deployer-Runtime-Version", "1")
			w.Header().Set("X-Request-Id", "hdr-ct")
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, `{}`)
		})
		client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
		stream, err := client.Logs.Stream(context.Background(), LogsStreamQuery{})
		if stream != nil {
			t.Fatal("expected nil stream on wrong content type")
		}
		rerr := runtimeErr(t, err)
		if rerr.Kind != KindHTTP || rerr.Status != 200 || rerr.Code != "MALFORMED_RESPONSE" || rerr.Retryable {
			t.Fatalf("unexpected error: %+v", rerr)
		}
	})
}

func TestTimeoutBeforeHeadersAndSSEOutlivesTimeout(t *testing.T) {
	t.Run("headers-timeout", func(t *testing.T) {
		resetRuntimeEnv(t)
		fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
			select {
			case <-r.Context().Done():
			case <-time.After(time.Second):
			}
		})
		timeout := 40 * time.Millisecond
		client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken, Timeout: &timeout})
		start := time.Now()
		_, err := client.Info(context.Background())
		rerr := runtimeErr(t, err)
		if rerr.Kind != KindTimeout || rerr.Retryable || rerr.Timeout != timeout || rerr.Status != 0 {
			t.Fatalf("unexpected timeout error: %+v", rerr)
		}
		if elapsed := time.Since(start); elapsed > time.Second {
			t.Fatalf("timeout took too long: %v", elapsed)
		}
	})

	t.Run("sse-not-cut", func(t *testing.T) {
		resetRuntimeEnv(t)
		fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
			startSSE(w, "req-slow-sse")
			select {
			case <-r.Context().Done():
				return
			case <-time.After(150 * time.Millisecond):
			}
			_, _ = io.WriteString(w, "data: "+lineJSON1+"\n\n")
			_, _ = io.WriteString(w, "event: close\n\n")
		})
		timeout := 30 * time.Millisecond
		client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken, Timeout: &timeout})
		stream, err := client.Logs.Stream(context.Background(), LogsStreamQuery{})
		if err != nil {
			t.Fatalf("Logs.Stream: %v", err)
		}
		defer stream.Close()
		line, ok, err := stream.Next()
		if err != nil || !ok || line.Text != "héllo ✓" {
			t.Fatalf("expected line after header timeout window, got line=%+v ok=%v err=%v", line, ok, err)
		}
		if _, ok, err := stream.Next(); err != nil || ok {
			t.Fatalf("expected clean close, ok=%v err=%v", ok, err)
		}
	})
}

func TestClientCloseAbortsInFlight(t *testing.T) {
	t.Run("stream", func(t *testing.T) {
		resetRuntimeEnv(t)
		handlerDone := make(chan struct{})
		fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
			startSSE(w, "req-stream")
			<-r.Context().Done()
			close(handlerDone)
		})
		client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
		stream, err := client.Logs.Stream(context.Background(), LogsStreamQuery{})
		if err != nil {
			t.Fatalf("Logs.Stream: %v", err)
		}
		defer stream.Close()
		nextErr := make(chan error, 1)
		go func() {
			_, _, err := stream.Next()
			nextErr <- err
		}()
		time.Sleep(20 * time.Millisecond)
		if err := client.Close(); err != nil {
			t.Fatalf("Close: %v", err)
		}
		select {
		case err := <-nextErr:
			rerr := runtimeErr(t, err)
			if rerr.Kind != KindAborted || rerr.Retryable {
				t.Fatalf("unexpected Next error after Close: %+v", rerr)
			}
		case <-time.After(2 * time.Second):
			t.Fatal("Next did not unblock after client.Close")
		}
		waitClosed(t, handlerDone)
		if client.IsAvailable() {
			t.Fatal("closed client should not be available")
		}
		if err := client.Close(); err != nil {
			t.Fatalf("second Close: %v", err)
		}
		_, err = client.Info(context.Background())
		rerr := runtimeErr(t, err)
		if rerr.Kind != KindAborted || rerr.Retryable {
			t.Fatalf("unexpected error after Close: %+v", rerr)
		}
	})

	t.Run("blocking-unary", func(t *testing.T) {
		resetRuntimeEnv(t)
		entered := make(chan struct{})
		done := make(chan struct{})
		fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
			close(entered)
			<-r.Context().Done()
			close(done)
		})
		client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
		callErr := make(chan error, 1)
		go func() {
			_, err := client.Info(context.Background())
			callErr <- err
		}()
		waitClosed(t, entered)
		if err := client.Close(); err != nil {
			t.Fatalf("Close: %v", err)
		}
		select {
		case err := <-callErr:
			rerr := runtimeErr(t, err)
			if rerr.Kind != KindAborted || rerr.Retryable {
				t.Fatalf("unexpected Info error after Close: %+v", rerr)
			}
		case <-time.After(2 * time.Second):
			t.Fatal("Info did not unblock after client.Close")
		}
		waitClosed(t, done)
	})
}

func TestStreamCloseAndContextCancel(t *testing.T) {
	t.Run("early-close", func(t *testing.T) {
		resetRuntimeEnv(t)
		done := make(chan struct{})
		fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
			startSSE(w, "req-early")
			<-r.Context().Done()
			close(done)
		})
		client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
		stream, err := client.Logs.Stream(context.Background(), LogsStreamQuery{})
		if err != nil {
			t.Fatalf("Logs.Stream: %v", err)
		}
		if err := stream.Close(); err != nil {
			t.Fatalf("stream.Close: %v", err)
		}
		if err := stream.Close(); err != nil {
			t.Fatalf("second stream.Close: %v", err)
		}
		waitClosed(t, done)
		if _, ok, err := stream.Next(); ok || err != nil {
			t.Fatalf("expected false,nil after Close, ok=%v err=%v", ok, err)
		}
	})

	t.Run("context-cancel", func(t *testing.T) {
		resetRuntimeEnv(t)
		done := make(chan struct{})
		fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
			startSSE(w, "req-cancel")
			<-r.Context().Done()
			close(done)
		})
		client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
		ctx, cancel := context.WithCancel(context.Background())
		stream, err := client.Logs.Stream(ctx, LogsStreamQuery{})
		if err != nil {
			t.Fatalf("Logs.Stream: %v", err)
		}
		defer stream.Close()
		nextErr := make(chan error, 1)
		go func() {
			_, _, err := stream.Next()
			nextErr <- err
		}()
		time.Sleep(20 * time.Millisecond)
		cancel()
		select {
		case err := <-nextErr:
			rerr := runtimeErr(t, err)
			if rerr.Kind != KindAborted || rerr.Retryable {
				t.Fatalf("unexpected Next error after cancel: %+v", rerr)
			}
		case <-time.After(2 * time.Second):
			t.Fatal("Next did not unblock after context cancel")
		}
		waitClosed(t, done)
		if _, ok, err := stream.Next(); ok || err != nil {
			t.Fatalf("expected false,nil after canceled stream error, ok=%v err=%v", ok, err)
		}
	})
}

func TestStreamPreCanceledContext(t *testing.T) {
	resetRuntimeEnv(t)
	fs := startServer(t, func(w http.ResponseWriter, r *http.Request) {
		writeJSONResponse(w, 200, infoJSON)
	})
	client := newTestClient(t, Options{SocketPath: fs.socketPath, Token: testToken})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	stream, err := client.Logs.Stream(ctx, LogsStreamQuery{})
	if stream != nil {
		t.Fatal("expected nil stream for canceled context")
	}
	rerr := runtimeErr(t, err)
	if rerr.Kind != KindAborted || rerr.Retryable {
		t.Fatalf("unexpected error: %+v", rerr)
	}
}
