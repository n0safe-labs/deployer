package runtime

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
)

// LogStream is an open SSE follow of the caller's logs. Next must be called
// sequentially; Close and Client.Close are safe from other goroutines.
type LogStream struct {
	client    *Client
	op        *activeOp
	ctx       context.Context
	reader    *bufio.Reader
	token     string
	requestID string
	mu        sync.Mutex
	closed    bool
}

// Stream opens GET /api/v1/logs/stream and returns an SSE stream. Validation,
// transport, non-2xx, protocol and content-type failures are returned
// immediately; log lines and stream events are read with LogStream.Next. An
// out-of-range Tail returns a plain validation error before any I/O.
func (l *LogsService) Stream(ctx context.Context, query LogsStreamQuery) (*LogStream, error) {
	values := url.Values{}
	if query.Tail != nil {
		tail := *query.Tail
		if tail < 0 || tail > 2000 {
			return nil, fmt.Errorf("runtime: LogsStreamQuery.Tail must be between 0 and 2000, got %d", tail)
		}
		values.Set("tail", strconv.Itoa(tail))
	}
	if query.Since != nil {
		values.Set("since", formatSince(*query.Since))
	}

	client := l.client
	token, rerr := client.ensureReady()
	if rerr != nil {
		return nil, rerr
	}
	if rerr := client.checkSocket(token); rerr != nil {
		return nil, rerr
	}
	reqCtx, op, ok := client.begin(ctx)
	if !ok {
		return nil, closedClientError()
	}
	req, err := client.newRequest(reqCtx, token, http.MethodGet, "/api/v1/logs/stream", values, "text/event-stream", nil)
	if err != nil {
		client.endOp(op)
		return nil, err
	}
	resp, err := client.httpClient.Do(req)
	if err != nil {
		mapped := client.mapTransportError(op, ctx, token, err)
		client.endOp(op)
		return nil, mapped
	}
	if !op.attach(resp.Body) {
		_ = resp.Body.Close()
		client.endOp(op)
		return nil, closedClientError()
	}
	fail := func(rerr *RuntimeError) (*LogStream, error) {
		op.detach()
		client.endOp(op)
		return nil, rerr
	}
	if op.isAborted() || client.isClosed() {
		return fail(closedClientError())
	}

	requestID := resp.Header.Get(requestIDHeader)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(resp.Body)
		if op.isAborted() || client.isClosed() {
			return fail(closedClientError())
		}
		if ctxErr := ctx.Err(); ctxErr != nil {
			if errors.Is(ctxErr, context.DeadlineExceeded) {
				return fail(callerDeadlineError())
			}
			return fail(abortedRequestError())
		}
		return fail(newHTTPError(resp.StatusCode, body, requestID, token))
	}
	actualVersion := resp.Header.Get(runtimeVersionHeader)
	if actualVersion != strconv.Itoa(ProtocolVersion) {
		return fail(newProtocolError(actualVersion, token))
	}
	if resp.StatusCode != http.StatusOK {
		return fail(newMalformedResponse(resp.StatusCode, requestID, token))
	}
	contentType := strings.ToLower(resp.Header.Get("Content-Type"))
	if !strings.HasPrefix(contentType, "text/event-stream") {
		return fail(newMalformedResponse(resp.StatusCode, requestID, token))
	}
	return &LogStream{
		client:    client,
		op:        op,
		ctx:       ctx,
		reader:    bufio.NewReader(resp.Body),
		token:     token,
		requestID: requestID,
	}, nil
}

// Close closes the underlying response body and cancels the stream. It is
// idempotent; after Close, Next returns (LogLine{}, false, nil).
func (s *LogStream) Close() error {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil
	}
	s.closed = true
	s.mu.Unlock()
	s.op.abort()
	s.client.endOp(s.op)
	return nil
}

func (s *LogStream) isClosed() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.closed
}

// Next returns the next log line. It returns (LogLine{}, false, nil) after a
// clean event: close or an explicit Close. An event: error frame, malformed
// frame or JSON, unexpected EOF, read failure, caller cancellation or client
// Close returns a typed *RuntimeError; the stream is closed before returning,
// so later Next calls return (LogLine{}, false, nil). The SDK never reconnects.
func (s *LogStream) Next() (LogLine, bool, error) {
	if s.isClosed() {
		return LogLine{}, false, nil
	}
	if s.op.isAborted() || s.client.isClosed() {
		_ = s.Close()
		return LogLine{}, false, closedClientError()
	}
	if err := s.ctx.Err(); err != nil {
		rerr := contextRuntimeError(s.ctx)
		_ = s.Close()
		return LogLine{}, false, rerr
	}

	var event string
	var dataLines []string
	hasEvent := false

	for {
		if s.isClosed() {
			return LogLine{}, false, nil
		}
		rawLine, err := s.reader.ReadString('\n')
		if err != nil {
			if s.isClosed() {
				return LogLine{}, false, nil
			}
			if s.op.isAborted() || s.client.isClosed() {
				_ = s.Close()
				return LogLine{}, false, closedClientError()
			}
			if ctxErr := s.ctx.Err(); ctxErr != nil {
				rerr := contextRuntimeError(s.ctx)
				_ = s.Close()
				return LogLine{}, false, rerr
			}
			var rerr *RuntimeError
			if errors.Is(err, io.EOF) {
				rerr = &RuntimeError{
					Kind:       KindNetwork,
					Message:    "The Deployer Runtime API stream ended before a close or error event.",
					Retryable:  true,
					SocketPath: s.client.socketPath,
				}
			} else {
				rerr = mapNetworkError(s.client.socketPath, s.token, err)
			}
			_ = s.Close()
			return LogLine{}, false, rerr
		}

		line := strings.TrimSuffix(rawLine, "\n")
		line = strings.TrimSuffix(line, "\r")
		if line == "" {
			if !hasEvent && len(dataLines) == 0 {
				continue
			}
			name := "message"
			if hasEvent && event != "" {
				name = event
			}
			payload := strings.Join(dataLines, "\n")
			switch name {
			case "close":
				_ = s.Close()
				return LogLine{}, false, nil
			case "error":
				rerr := newStreamError(payload, s.requestID, s.token)
				_ = s.Close()
				return LogLine{}, false, rerr
			case "message":
				if len(dataLines) == 0 {
					rerr := newMalformedResponse(200, s.requestID, s.token)
					_ = s.Close()
					return LogLine{}, false, rerr
				}
				logLine, derr := decodeLogLine([]byte(payload))
				if derr != nil {
					rerr := newMalformedResponse(200, s.requestID, s.token)
					_ = s.Close()
					return LogLine{}, false, rerr
				}
				return logLine, true, nil
			default:
				rerr := newMalformedResponse(200, s.requestID, s.token)
				_ = s.Close()
				return LogLine{}, false, rerr
			}
		}

		if strings.HasPrefix(line, ":") {
			continue
		}
		field := line
		value := ""
		if index := strings.IndexByte(line, ':'); index >= 0 {
			field = line[:index]
			value = line[index+1:]
			if strings.HasPrefix(value, " ") {
				value = value[1:]
			}
		}
		switch field {
		case "data":
			dataLines = append(dataLines, value)
		case "event":
			event = value
			hasEvent = true
		default:
			// id:, retry: and unknown fields are ignored.
		}
	}
}
