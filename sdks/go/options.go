// Package runtime is a standard-library-only client for the Deployer Runtime
// API v1 over a Unix domain socket.
package runtime

import (
	"errors"
	"os"
	"strconv"
	"strings"
	"time"
)

const (
	// DefaultSocketPath is where the node agent mounts the runtime Unix socket.
	DefaultSocketPath = "/run/deployer-runtime/runtime.sock"
	// DefaultTokenFile is the fallback file read when no token option or environment variable is set.
	DefaultTokenFile = "/run/deployer-runtime/token"
	// DefaultTimeout bounds the wait for response headers unless overridden.
	DefaultTimeout = 30 * time.Second
	// ProtocolVersion is the runtime protocol major this SDK speaks.
	ProtocolVersion = 1
	// SDKVersion is this SDK's semantic version.
	SDKVersion = "0.1.0"
)

// Options configures a Client. Zero values fall back to the environment and
// then to the package defaults. A whitespace-only string option is treated as
// unset, matching the TypeScript SDK's trimmed option handling, except that Go
// callers get the zero-value fallback rather than a constructor error.
type Options struct {
	// SocketPath overrides DEPLOYER_RUNTIME_SOCKET.
	SocketPath string
	// Token overrides DEPLOYER_RUNTIME_TOKEN.
	Token string
	// TokenFile overrides the default token file read per request.
	TokenFile string
	// Timeout bounds the wait for response headers. Nil means DefaultTimeout; a
	// pointer to zero disables the deadline; negative values are rejected.
	Timeout *time.Duration
}

type resolvedOptions struct {
	socketPath       string
	socketConfigured bool
	token            string
	tokenFile        string
	timeout          time.Duration
	protocolDeclared string
	protocolValid    bool
	protocolVersion  int
}

func envTrimmed(key string) string {
	return strings.TrimSpace(os.Getenv(key))
}

func resolveOptions(opts Options) (resolvedOptions, error) {
	var out resolvedOptions

	explicitSocket := strings.TrimSpace(opts.SocketPath)
	envSocket := envTrimmed("DEPLOYER_RUNTIME_SOCKET")
	switch {
	case explicitSocket != "":
		out.socketPath = explicitSocket
		out.socketConfigured = true
	case envSocket != "":
		out.socketPath = envSocket
		out.socketConfigured = true
	default:
		out.socketPath = DefaultSocketPath
	}

	explicitToken := strings.TrimSpace(opts.Token)
	envToken := envTrimmed("DEPLOYER_RUNTIME_TOKEN")
	if explicitToken != "" {
		out.token = explicitToken
	} else if envToken != "" {
		out.token = envToken
	}

	explicitTokenFile := strings.TrimSpace(opts.TokenFile)
	if explicitTokenFile != "" {
		out.tokenFile = explicitTokenFile
	} else {
		out.tokenFile = DefaultTokenFile
	}

	if opts.Timeout != nil {
		if *opts.Timeout < 0 {
			return resolvedOptions{}, errors.New("runtime: Timeout must not be negative")
		}
		out.timeout = *opts.Timeout
	} else {
		out.timeout = DefaultTimeout
	}

	out.protocolDeclared = envTrimmed("DEPLOYER_RUNTIME_PROTOCOL")
	if out.protocolDeclared == "" {
		out.protocolVersion = ProtocolVersion
		out.protocolValid = true
	} else if version, ok := parseLeadingInt(out.protocolDeclared); ok && version == ProtocolVersion {
		out.protocolVersion = version
		out.protocolValid = true
	} else {
		if version, ok := parseLeadingInt(out.protocolDeclared); ok {
			out.protocolVersion = version
		}
		out.protocolValid = false
	}
	return out, nil
}

// parseLeadingInt mirrors JavaScript Number.parseInt(value, 10): optional sign,
// one or more leading decimal digits, and anything after them is ignored.
func parseLeadingInt(value string) (int, bool) {
	index := 0
	if index < len(value) && (value[index] == '+' || value[index] == '-') {
		index++
	}
	start := index
	for index < len(value) && value[index] >= '0' && value[index] <= '9' {
		index++
	}
	if index == start {
		return 0, false
	}
	parsed, err := strconv.Atoi(value[:index])
	if err != nil {
		return 0, false
	}
	return parsed, true
}

func readTokenFile(path string) string {
	data, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(data))
}
