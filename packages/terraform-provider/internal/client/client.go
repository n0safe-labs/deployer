package client

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

const (
	// DefaultTimeout is the per-request deadline when the provider config does
	// not set request_timeout.
	DefaultTimeout = 30 * time.Second

	// maxResponseBytes bounds how much of an error or success body is read. A
	// BFF list page is far smaller; the cap keeps a hostile/misconfigured
	// endpoint from exhausting provider memory.
	maxResponseBytes = 8 << 20

	// maxErrorDetailBytes bounds the diagnostic text taken from an error body.
	maxErrorDetailBytes = 2048
)

// ProviderData is handed to every resource and data source after Configure.
type ProviderData struct {
	Client *Client
}

// Config is everything needed to construct a Client.
type Config struct {
	Endpoint  string
	Token     string
	Headers   map[string]string
	Timeout   time.Duration
	UserAgent string
}

// Client is a small HTTP client for the public Deployer BFF API.
//
// It deliberately has no retry policy: Terraform may replay a read, but a
// replayed POST can start a second release. Callers decide when to retry.
type Client struct {
	baseURL    *url.URL
	token      string
	headers    http.Header
	httpClient *http.Client
	timeout    time.Duration
	userAgent  string
}

// New validates the endpoint and builds a client. The token is required: every
// mutating procedure this provider calls needs a credential.
func New(cfg Config) (*Client, error) {
	if strings.TrimSpace(cfg.Token) == "" {
		return nil, errors.New("token is required")
	}

	base, err := parseEndpoint(cfg.Endpoint)
	if err != nil {
		return nil, err
	}

	headers := make(http.Header, len(cfg.Headers)+3)
	for key, value := range cfg.Headers {
		canonical := http.CanonicalHeaderKey(strings.TrimSpace(key))
		if canonical == "" {
			return nil, fmt.Errorf("header name must not be empty")
		}
		if protectedHeader(canonical) {
			return nil, fmt.Errorf("header %q is managed by the provider and cannot be overridden", key)
		}
		headers.Set(canonical, value)
	}

	timeout := cfg.Timeout
	if timeout < 0 {
		return nil, errors.New("request_timeout must not be negative")
	}

	userAgent := cfg.UserAgent
	if userAgent == "" {
		userAgent = "terraform-provider-deployer/dev"
	}

	transport, ok := http.DefaultTransport.(*http.Transport)
	var cloned *http.Transport
	if ok {
		cloned = transport.Clone()
	} else {
		cloned = &http.Transport{Proxy: http.ProxyFromEnvironment}
	}
	transport = cloned
	transport.MaxIdleConns = 20
	transport.MaxIdleConnsPerHost = 10
	transport.IdleConnTimeout = 90 * time.Second

	return &Client{
		baseURL: base,
		token:   strings.TrimSpace(cfg.Token),
		headers: headers,
		httpClient: &http.Client{
			Transport: transport,
			// The request context owns the deadline. CheckRedirect refuses to
			// follow a redirect so a token cannot be forwarded to another host.
			CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		timeout:   timeout,
		userAgent: userAgent,
	}, nil
}

// Endpoint returns the normalized base URL, without a trailing slash.
func (c *Client) Endpoint() string {
	return strings.TrimRight(c.baseURL.String(), "/")
}

func parseEndpoint(raw string) (*url.URL, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, errors.New("endpoint is required")
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		return nil, fmt.Errorf("endpoint is not a valid URL: %w", err)
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return nil, fmt.Errorf("endpoint must use http or https, got %q", parsed.Scheme)
	}
	if parsed.Host == "" {
		return nil, errors.New("endpoint must include a host")
	}
	if parsed.User != nil {
		return nil, errors.New("endpoint must not contain credentials")
	}
	if parsed.RawQuery != "" || parsed.Fragment != "" {
		return nil, errors.New("endpoint must not contain a query string or fragment")
	}
	parsed.Path = strings.TrimRight(parsed.Path, "/")
	return parsed, nil
}

func protectedHeader(canonical string) bool {
	switch canonical {
	case "Authorization", "X-Api-Key", "Accept", "Content-Type", "User-Agent":
		return true
	default:
		return false
	}
}

func (c *Client) do(ctx context.Context, method, path string, query url.Values, body, out any) error {
	requestCtx := ctx
	cancel := func() {}
	if c.timeout > 0 {
		requestCtx, cancel = context.WithTimeout(ctx, c.timeout)
	}
	defer cancel()

	var reader io.Reader
	if body != nil {
		encoded, err := json.Marshal(body)
		if err != nil {
			return fmt.Errorf("encode request body: %w", err)
		}
		reader = bytes.NewReader(encoded)
	}

	target := *c.baseURL
	target.Path = strings.TrimRight(c.baseURL.Path, "/") + "/" + strings.TrimLeft(path, "/")
	target.RawQuery = query.Encode()

	req, err := http.NewRequestWithContext(requestCtx, method, target.String(), reader)
	if err != nil {
		return fmt.Errorf("build request: %w", err)
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", c.userAgent)
	req.Header.Set("Authorization", "Bearer "+c.token)
	if strings.HasPrefix(c.token, "dk_") {
		// Better Auth's API-key plugin reads x-api-key; bearer is also accepted.
		req.Header.Set("X-Api-Key", c.token)
	}
	for key, values := range c.headers {
		for _, value := range values {
			req.Header.Set(key, value)
		}
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return transportError(ctx, err, c.timeout)
	}
	defer func() { _ = resp.Body.Close() }()

	data, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))
	if err != nil {
		return fmt.Errorf("read response from %s %s: %w", method, requestPath(path), err)
	}

	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return newAPIError(method, requestPath(path), resp.StatusCode, data, c.token)
	}

	if out == nil || resp.StatusCode == http.StatusNoContent {
		return nil
	}
	if len(bytes.TrimSpace(data)) == 0 {
		return &InvalidResponseError{
			Message: fmt.Sprintf("Deployer API %s %s returned an empty body", method, requestPath(path)),
		}
	}
	if err := json.Unmarshal(data, out); err != nil {
		return &InvalidResponseError{
			Message: fmt.Sprintf("Deployer API %s %s returned JSON this provider could not decode: %v", method, requestPath(path), err),
			Body:    redact(string(data), c.token),
		}
	}
	return nil
}

func requestPath(path string) string {
	if path == "" {
		return "/"
	}
	if !strings.HasPrefix(path, "/") {
		return "/" + path
	}
	return path
}

func transportError(ctx context.Context, err error, timeout time.Duration) error {
	if errors.Is(ctx.Err(), context.DeadlineExceeded) || errors.Is(err, context.DeadlineExceeded) {
		if timeout > 0 {
			return &TimeoutError{Timeout: timeout}
		}
		return &TimeoutError{}
	}
	if errors.Is(ctx.Err(), context.Canceled) || errors.Is(err, context.Canceled) {
		return &CanceledError{}
	}
	return &NetworkError{Message: redact(err.Error(), "")}
}

var (
	bearerPattern = regexp.MustCompile(`(?i)\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]+`)
	apiKeyPattern = regexp.MustCompile(`(?i)(x-api-key|authorization)(["']?\s*[:=]\s*["']?)[^\s"',}&]+`)
	dkPattern     = regexp.MustCompile(`\bdk_[A-Za-z0-9._~+/=-]+`)
)

// redact removes a configured token and the common credential spellings from
// text that may be placed in a diagnostic. It never receives a request header
// value other than the token it is stripping.
func redact(value, token string) string {
	if token != "" {
		value = strings.ReplaceAll(value, token, "[redacted]")
	}
	value = bearerPattern.ReplaceAllString(value, "$1 [redacted]")
	value = apiKeyPattern.ReplaceAllString(value, "$1$2[redacted]")
	value = dkPattern.ReplaceAllString(value, "[redacted]")
	return value
}

func truncateDetail(value string) string {
	value = strings.TrimSpace(value)
	if len(value) > maxErrorDetailBytes {
		return value[:maxErrorDetailBytes] + "…"
	}
	return value
}
