package client

import "encoding/json"

// The types below mirror the wire shapes of the public BFF OpenAPI document.
// They intentionally model only the fields this provider reads or writes; extra
// JSON properties from newer API versions are ignored.

type PaginationMeta struct {
	Total   int64 `json:"total"`
	Limit   int64 `json:"limit"`
	HasMore bool  `json:"hasMore"`
	Offset  int64 `json:"offset"`
}

type LatestRelease struct {
	ID        string `json:"id"`
	Status    string `json:"status"`
	CreatedAt string `json:"createdAt"`
}

type Project struct {
	ID            string         `json:"id"`
	Name          string         `json:"name"`
	Description   *string        `json:"description"`
	BaseDomain    *string        `json:"baseDomain"`
	Archived      bool           `json:"archived"`
	OwnerID       string         `json:"ownerId"`
	Services      int64          `json:"services"`
	Environments  int64          `json:"environments"`
	Members       int64          `json:"members"`
	LatestRelease *LatestRelease `json:"latestRelease"`
	CreatedAt     string         `json:"createdAt"`
	UpdatedAt     string         `json:"updatedAt"`
}

type ProjectList struct {
	Items []Project `json:"items"`
	Total int64     `json:"total"`
}

type ProjectDetail struct {
	Project       Project         `json:"project"`
	ViewerID      string          `json:"viewerId"`
	ViewerIsOwner bool            `json:"viewerIsOwner"`
	Services      []ServiceRow    `json:"services"`
	Environments  []Environment   `json:"environments"`
	Domains       []ProjectDomain `json:"domains"`
	NotChecked    []string        `json:"notChecked"`
	GeneratedAt   string          `json:"generatedAt"`
}

type ServiceRow struct {
	ID            string         `json:"id"`
	Name          string         `json:"name"`
	Description   *string        `json:"description"`
	Type          string         `json:"type"`
	ProviderID    string         `json:"providerId"`
	Port          *int64         `json:"port"`
	Active        bool           `json:"active"`
	UpdatedAt     string         `json:"updatedAt"`
	LatestRelease *LatestRelease `json:"latestRelease"`
}

type Environment struct {
	ID              string  `json:"id"`
	Name            string  `json:"name"`
	Slug            string  `json:"slug"`
	Kind            string  `json:"kind"`
	Description     *string `json:"description"`
	Active          bool    `json:"active"`
	RequireApproval bool    `json:"requireApproval"`
	Status          string  `json:"status"`
}

type ProjectDomain struct {
	ID                 string   `json:"id"`
	Domain             string   `json:"domain"`
	Verification       string   `json:"verification"`
	VerificationMethod string   `json:"verificationMethod"`
	VerificationToken  string   `json:"verificationToken"`
	Primary            bool     `json:"primary"`
	AllowedSubdomains  []string `json:"allowedSubdomains"`
	VerifiedAt         *string  `json:"verifiedAt"`
	LastCheckedAt      *string  `json:"lastCheckedAt"`
}

type ServiceList struct {
	Data []ServiceRow   `json:"data"`
	Meta PaginationMeta `json:"meta"`
}

type ServiceDetail struct {
	Project struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"project"`
	Service           Service            `json:"service"`
	Domains           []ServiceDomain    `json:"domains"`
	AttachableDomains []AttachableDomain `json:"attachableDomains"`
	Releases          []ServiceRelease   `json:"releases"`
	ReleasesTotal     int64              `json:"releasesTotal"`
	Impact            json.RawMessage    `json:"impact"`
	NotChecked        []string           `json:"notChecked"`
	GeneratedAt       string             `json:"generatedAt"`
}

type AttachableDomain struct {
	ID     string `json:"id"`
	Domain string `json:"domain"`
}

type ServiceRelease struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Environment string  `json:"environment"`
	Status      string  `json:"status"`
	Branch      *string `json:"branch"`
	Commit      *string `json:"commit"`
	URL         *string `json:"url"`
	CreatedAt   string  `json:"createdAt"`
}

type ServiceDomain struct {
	ID              string  `json:"id"`
	ProjectDomainID string  `json:"projectDomainId"`
	Domain          string  `json:"domain"`
	Subdomain       *string `json:"subdomain"`
	BasePath        *string `json:"basePath"`
	URL             string  `json:"url"`
	Primary         bool    `json:"primary"`
	SSLEnabled      bool    `json:"sslEnabled"`
}

type Service struct {
	ID                     string         `json:"id"`
	Name                   string         `json:"name"`
	Description            *string        `json:"description"`
	Type                   string         `json:"type"`
	ProviderID             string         `json:"providerId"`
	BuilderID              string         `json:"builderId"`
	Port                   *int64         `json:"port"`
	Active                 bool           `json:"active"`
	HealthCheckPath        *string        `json:"healthCheckPath"`
	SourceURL              *string        `json:"sourceUrl"`
	Branch                 *string        `json:"branch"`
	Image                  *string        `json:"image"`
	ProviderConfig         map[string]any `json:"providerConfig"`
	BuilderConfig          map[string]any `json:"builderConfig"`
	Replicas               int64          `json:"replicas"`
	ResourceLimits         map[string]any `json:"resourceLimits"`
	RestartPolicy          *RestartPolicy `json:"restartPolicy"`
	HealthCheckInterval    *int64         `json:"healthCheckInterval"`
	HealthCheckTimeout     *int64         `json:"healthCheckTimeout"`
	HealthCheckRetries     *int64         `json:"healthCheckRetries"`
	HealthCheckMethod      *string        `json:"healthCheckMethod"`
	HealthCheckScheme      *string        `json:"healthCheckScheme"`
	HealthCheckPort        *int64         `json:"healthCheckPort"`
	HealthCheckStartPeriod *int64         `json:"healthCheckStartPeriod"`
	HealthCheckExpected    *int64         `json:"healthCheckExpectedStatus"`
	HealthCheckCommand     *string        `json:"healthCheckCommand"`
	ParentID               *string        `json:"parentId"`
	CreatedAt              string         `json:"createdAt"`
	UpdatedAt              string         `json:"updatedAt"`
}

type RestartPolicy struct {
	Condition    *string  `json:"condition"`
	MaxAttempts  *int64   `json:"maxAttempts"`
	DelaySeconds *float64 `json:"delaySeconds"`
}

type ServiceEnvironments struct {
	Environments []Environment `json:"environments"`
}

type Variable struct {
	ID          string  `json:"id"`
	ServiceID   *string `json:"serviceId"`
	Key         string  `json:"key"`
	IsSecret    bool    `json:"isSecret"`
	Value       *string `json:"value"`
	Masked      string  `json:"masked"`
	HasValue    bool    `json:"hasValue"`
	Description *string `json:"description"`
	PreviewOnly bool    `json:"previewOnly"`
}

type VariablesView struct {
	Project struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"project"`
	Environment Environment `json:"environment"`
	Variables   []Variable  `json:"variables"`
	GeneratedAt string      `json:"generatedAt"`
}

type Release struct {
	ID                string  `json:"id"`
	Name              string  `json:"name"`
	ServiceID         string  `json:"serviceId"`
	ServiceName       *string `json:"serviceName"`
	ProjectID         *string `json:"projectId"`
	ProjectName       *string `json:"projectName"`
	Environment       string  `json:"environment"`
	Status            string  `json:"status"`
	Source            string  `json:"source"`
	Branch            *string `json:"branch"`
	Commit            *string `json:"commit"`
	PullRequestNumber *int64  `json:"pullRequestNumber"`
	FileName          *string `json:"fileName"`
	Image             *string `json:"image"`
	ImageDigest       *string `json:"imageDigest"`
	DomainURL         *string `json:"domainUrl"`
	AccessURL         *string `json:"accessUrl"`
	TriggeredBy       *string `json:"triggeredBy"`
	CreatedAt         string  `json:"createdAt"`
	FinishedAt        *string `json:"finishedAt"`
	DurationMS        *int64  `json:"durationMs"`
	ProgressPercent   *int64  `json:"progressPercent"`
	Summary           *string `json:"summary"`
	InFlight          bool    `json:"inFlight"`
	CanCancel         bool    `json:"canCancel"`
	CanRetry          bool    `json:"canRetry"`
}

type ReleaseList struct {
	Items   []Release `json:"items"`
	Total   int64     `json:"total"`
	Service *struct {
		ID   string  `json:"id"`
		Name *string `json:"name"`
	} `json:"service"`
	NotChecked  []string `json:"notChecked"`
	GeneratedAt string   `json:"generatedAt"`
}

type ReleaseDetail struct {
	Release
	RepositoryURL  *string  `json:"repositoryUrl"`
	HealthCheckURL *string  `json:"healthCheckUrl"`
	ErrorMessage   *string  `json:"errorMessage"`
	ETASeconds     *int64   `json:"etaSeconds"`
	ContainerID    *string  `json:"containerId"`
	NotChecked     []string `json:"notChecked"`
}

type ReleaseTriggerResult struct {
	ReleaseID string `json:"releaseId"`
	Status    string `json:"status"`
	Message   string `json:"message"`
}

type Ack struct {
	OK      bool    `json:"ok"`
	Message *string `json:"message"`
}

type GroupAck struct {
	OK bool `json:"ok"`
}

type ProjectCreated struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type DomainAdded struct {
	ID           string `json:"id"`
	Domain       string `json:"domain"`
	Method       string `json:"method"`
	RecordName   string `json:"recordName"`
	RecordValue  string `json:"recordValue"`
	Instructions string `json:"instructions"`
}

type DomainVerified struct {
	Verified bool   `json:"verified"`
	Message  string `json:"message"`
}

type ServiceDomainAttached struct {
	ID      string  `json:"id"`
	URL     string  `json:"url"`
	Warning *string `json:"warning"`
}

type FleetOverview struct {
	Nodes             []FleetNode     `json:"nodes"`
	Cluster           json.RawMessage `json:"cluster"`
	PendingAdmissions *int64          `json:"pendingAdmissions"`
	NotChecked        []string        `json:"notChecked"`
	GeneratedAt       string          `json:"generatedAt"`
}

type FleetNodeDetail struct {
	Node        *FleetNode      `json:"node"`
	Cluster     json.RawMessage `json:"cluster"`
	Tasks       []FleetTask     `json:"tasks"`
	MovingTasks *int64          `json:"movingTasks"`
	Allocation  json.RawMessage `json:"allocation"`
	Metrics     []FleetMetric   `json:"metrics"`
	WindowMins  int64           `json:"metricsWindowMinutes"`
	NotChecked  []string        `json:"notChecked"`
	GeneratedAt string          `json:"generatedAt"`
}

type FleetTask struct {
	ID           string  `json:"id"`
	ServiceName  string  `json:"serviceName"`
	Image        string  `json:"image"`
	Slot         *int64  `json:"slot"`
	State        string  `json:"state"`
	DesiredState string  `json:"desiredState"`
	Error        *string `json:"error"`
	UpdatedAt    *string `json:"updatedAt"`
}

type FleetMetric struct {
	At          string   `json:"at"`
	CPUUsage    *float64 `json:"cpuUsage"`
	MemoryUsage *float64 `json:"memoryUsage"`
}

type FleetNode struct {
	ID                     string            `json:"id"`
	SwarmNodeID            *string           `json:"swarmNodeId"`
	Name                   string            `json:"name"`
	Hostname               *string           `json:"hostname"`
	ServerURL              *string           `json:"serverUrl"`
	Presence               string            `json:"presence"`
	Scheduling             *string           `json:"scheduling"`
	Role                   *string           `json:"role"`
	IsMaster               bool              `json:"isMaster"`
	IsIngress              bool              `json:"isIngress"`
	PlatformRole           *string           `json:"platformRole"`
	Labels                 map[string]string `json:"labels"`
	Revoked                bool              `json:"revoked"`
	EngineState            *string           `json:"engineState"`
	LastSeenAt             *string           `json:"lastSeenAt"`
	AgentVersion           *string           `json:"agentVersion"`
	CPUUsage               *float64          `json:"cpuUsage"`
	MemoryUsage            *float64          `json:"memoryUsage"`
	RunningContainers      *int64            `json:"runningContainers"`
	CeilingCPUMillicores   *int64            `json:"ceilingCpuMillicores"`
	CeilingMemoryMB        *int64            `json:"ceilingMemoryMb"`
	CommittedCPUMillicores *int64            `json:"committedCpuMillicores"`
	CommittedMemoryMB      *int64            `json:"committedMemoryMb"`
	CommittedServices      *int64            `json:"committedServices"`
	Actions                []FleetNodeAction `json:"actions"`
}

type FleetNodeAction struct {
	Action  string  `json:"action"`
	Allowed bool    `json:"allowed"`
	Reason  *string `json:"reason"`
}

type APIKey struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Prefix      *string  `json:"prefix"`
	Role        string   `json:"role"`
	RoleLabel   string   `json:"roleLabel"`
	Permissions []string `json:"permissions"`
	State       string   `json:"state"`
	ExpiresAt   *string  `json:"expiresAt"`
	CreatedAt   string   `json:"createdAt"`
	LastUsedAt  *string  `json:"lastUsedAt"`
}

type APIKeys struct {
	Items          []APIKey     `json:"items"`
	GrantableRoles []RoleOption `json:"grantableRoles"`
	MaxExpiryDays  int64        `json:"maxExpiryDays"`
	NotChecked     []string     `json:"notChecked"`
}

type RoleOption struct {
	Name  string `json:"name"`
	Label string `json:"label"`
	Rank  int64  `json:"rank"`
}

type APIKeyMinted struct {
	APIKey APIKey `json:"apiKey"`
	Key    string `json:"key"`
}

type GroupTree struct {
	Groups   []GroupNode    `json:"groups"`
	Services []GroupService `json:"services"`
}

type GroupNode struct {
	ID          string  `json:"id"`
	ParentID    *string `json:"parentId"`
	Name        string  `json:"name"`
	Slug        string  `json:"slug"`
	Path        string  `json:"path"`
	Description *string `json:"description"`
	ProjectID   *string `json:"projectId"`
	Reserved    bool    `json:"reserved"`
	Depth       int64   `json:"depth"`
	Services    int64   `json:"services"`
	Groups      int64   `json:"groups"`
}

type GroupService struct {
	ID         string  `json:"id"`
	GroupID    *string `json:"groupId"`
	Slug       string  `json:"slug"`
	Name       string  `json:"name"`
	Type       string  `json:"type"`
	ProviderID string  `json:"providerId"`
	Port       *int64  `json:"port"`
	ProjectID  *string `json:"projectId"`
}

type MoveServiceInput struct {
	ServiceID string `json:"serviceId"`
	GroupID   string `json:"groupId"`
}
