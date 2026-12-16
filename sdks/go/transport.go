package runtimesdk

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strings"
	"syscall"
	"time"
)

// RawResponse is one HTTP answer read fully from the Unix socket.
type RawResponse struct {
	Status  int
	Headers http.Header
	Body    []byte
}

func newUnixHTTPClient(socketPath string) *http.Client {
	dialer := &net.Dialer{}
	transport := &http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return dialer.DialContext(ctx, "unix", socketPath)
		},
		DisableCompression: true,
		Proxy:              nil,
	}
	return &http.Client{Transport: transport}
}

func errnoName(err error) string {
	var errno syscall.Errno
	if errors.As(err, &errno) {
		switch errno {
		case syscall.ENOENT:
			return "ENOENT"
		case syscall.EACCES:
			return "EACCES"
		case syscall.ECONNREFUSED:
			return "ECONNREFUSED"
		case syscall.ECONNRESET:
			return "ECONNRESET"
		case syscall.EPIPE:
			return "EPIPE"
		case syscall.ENOTSOCK:
			return "ENOTSOCK"
		case syscall.ETIMEDOUT:
			return "ETIMEDOUT"
		default:
			return fmt.Sprintf("ERRNO_%d", int(errno))
		}
	}
	return "UNKNOWN"
}

func transportError(err error, socketPath, path string) *Error {
	if errors.Is(err, context.DeadlineExceeded) {
		return &Error{
			Message:    fmt.Sprintf("Runtime request to %s timed out", path),
			Code:       "DEADLINE_EXCEEDED",
			Reason:     "timeout",
			Retryable:  false,
			SocketPath: socketPath,
		}
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return &Error{
			Message:    fmt.Sprintf("Runtime request to %s timed out", path),
			Code:       "DEADLINE_EXCEEDED",
			Reason:     "timeout",
			Retryable:  false,
			SocketPath: socketPath,
		}
	}
	name := errnoName(err)
	return &Error{
		Message:    fmt.Sprintf("Cannot reach runtime socket %s: %s", socketPath, err),
		Code:       name,
		Reason:     "network-error",
		Retryable:  true,
		Errno:      name,
		SocketPath: socketPath,
	}
}

// rawRequest performs one HTTP/1.1 request over a Unix socket and returns the
// response even for non-2xx statuses. Transport failures are *Error values.
func rawRequest(
	ctx context.Context,
	socketPath string,
	method string,
	path string,
	headers map[string]string,
	body []byte,
	timeout time.Duration,
) (*RawResponse, *Error) {
	if timeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, timeout)
		defer cancel()
	}
	var reader io.Reader
	if body != nil {
		reader = bytes.NewReader(body)
	}
	request, err := http.NewRequestWithContext(ctx, method, "http://deployer"+path, reader)
	if err != nil {
		return nil, &Error{
			Message:    fmt.Sprintf("Invalid runtime request %s %s: %v", method, path, err),
			Code:       "INVALID_ARGUMENT",
			Reason:     "invalid-request",
			SocketPath: socketPath,
		}
	}
	for key, value := range headers {
		request.Header.Set(key, value)
	}
	if body != nil && request.Header.Get("content-type") == "" {
		request.Header.Set("content-type", "application/json")
	}
	client := newUnixHTTPClient(socketPath)
	defer client.CloseIdleConnections()
	response, err := client.Do(request)
	if err != nil {
		return nil, transportError(err, socketPath, path)
	}
	defer response.Body.Close()
	payload, readErr := io.ReadAll(response.Body)
	if readErr != nil {
		return nil, transportError(readErr, socketPath, path)
	}
	return &RawResponse{
		Status:  response.StatusCode,
		Headers: response.Header,
		Body:    payload,
	}, nil
}

func isUnixSocket(path string) bool {
	info, err := os.Stat(path)
	if err != nil {
		return false
	}
	return info.Mode()&os.ModeSocket != 0
}

func readTokenFile(path string) string {
	payload, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(payload))
}
