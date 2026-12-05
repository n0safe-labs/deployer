package client

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
)

func segment(value string) string {
	return url.PathEscape(value)
}

// ── Projects ────────────────────────────────────────────────────────────────

func (c *Client) CreateProject(ctx context.Context, body any) (*ProjectCreated, error) {
	var out ProjectCreated
	if err := c.do(ctx, http.MethodPost, "/projects", nil, body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) GetProject(ctx context.Context, projectID string) (*ProjectDetail, error) {
	var out ProjectDetail
	path := "/projects/" + segment(projectID)
	if err := c.do(ctx, http.MethodGet, path, nil, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) ListProjectsPage(ctx context.Context, search string, limit, offset int64) (*ProjectList, error) {
	query := url.Values{}
	query.Set("limit", fmt.Sprintf("%d", limit))
	query.Set("offset", fmt.Sprintf("%d", offset))
	if search != "" {
		query.Set("search", search)
	}
	var out ProjectList
	if err := c.do(ctx, http.MethodGet, "/projects", query, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// ListProjects reads every page the caller can see.
func (c *Client) ListProjects(ctx context.Context, search string) ([]Project, error) {
	const pageSize int64 = 100
	var all []Project
	var offset int64
	for {
		page, err := c.ListProjectsPage(ctx, search, pageSize, offset)
		if err != nil {
			return nil, err
		}
		all = append(all, page.Items...)
		offset += int64(len(page.Items))
		if len(page.Items) == 0 || offset >= page.Total {
			return all, nil
		}
	}
}

func (c *Client) AddProjectDomain(ctx context.Context, projectID string, body any) (*DomainAdded, error) {
	var out DomainAdded
	path := "/projects/" + segment(projectID) + "/domains"
	if err := c.do(ctx, http.MethodPost, path, nil, body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) VerifyProjectDomain(ctx context.Context, projectID, domainID string) (*DomainVerified, error) {
	var out DomainVerified
	path := "/projects/" + segment(projectID) + "/domains/" + segment(domainID) + "/verify"
	if err := c.do(ctx, http.MethodPost, path, nil, map[string]any{}, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) RemoveProjectDomain(ctx context.Context, projectID, domainID string) (*Ack, error) {
	var out Ack
	path := "/projects/" + segment(projectID) + "/domains/" + segment(domainID)
	if err := c.do(ctx, http.MethodDelete, path, nil, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// ── Services ────────────────────────────────────────────────────────────────

func (c *Client) CreateService(ctx context.Context, body any) (*ProjectCreated, error) {
	var out ProjectCreated
	if err := c.do(ctx, http.MethodPost, "/services", nil, body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) GetService(ctx context.Context, serviceID string) (*ServiceDetail, error) {
	var out ServiceDetail
	path := "/services/" + segment(serviceID)
	if err := c.do(ctx, http.MethodGet, path, nil, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) ListServicesPage(ctx context.Context, limit, offset int64) (*ServiceList, error) {
	query := url.Values{}
	query.Set("limit", fmt.Sprintf("%d", limit))
	query.Set("offset", fmt.Sprintf("%d", offset))
	var out ServiceList
	if err := c.do(ctx, http.MethodGet, "/services", query, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) ListServices(ctx context.Context) ([]ServiceRow, error) {
	const pageSize int64 = 100
	var all []ServiceRow
	var offset int64
	for {
		page, err := c.ListServicesPage(ctx, pageSize, offset)
		if err != nil {
			return nil, err
		}
		all = append(all, page.Data...)
		offset += int64(len(page.Data))
		if len(page.Data) == 0 || offset >= page.Meta.Total {
			return all, nil
		}
	}
}

func (c *Client) UpdateService(ctx context.Context, serviceID string, body any) (*Ack, error) {
	var out Ack
	path := "/services/" + segment(serviceID)
	if err := c.do(ctx, http.MethodPatch, path, nil, body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) DeleteService(ctx context.Context, serviceID string) (*Ack, error) {
	var out Ack
	path := "/services/" + segment(serviceID)
	if err := c.do(ctx, http.MethodDelete, path, nil, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) ListServiceEnvironments(ctx context.Context, serviceID string) ([]Environment, error) {
	var out ServiceEnvironments
	path := "/services/" + segment(serviceID) + "/environments"
	if err := c.do(ctx, http.MethodGet, path, nil, nil, &out); err != nil {
		return nil, err
	}
	return out.Environments, nil
}

// ── Variables ───────────────────────────────────────────────────────────────

func (c *Client) ListServiceVariables(ctx context.Context, serviceID, environmentID string) (*VariablesView, error) {
	var out VariablesView
	path := "/services/" + segment(serviceID) + "/environments/" + segment(environmentID) + "/variables"
	if err := c.do(ctx, http.MethodGet, path, nil, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) CreateServiceVariable(ctx context.Context, serviceID, environmentID string, body any) (*Ack, error) {
	var out Ack
	path := "/services/" + segment(serviceID) + "/environments/" + segment(environmentID) + "/variables"
	if err := c.do(ctx, http.MethodPost, path, nil, body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) UpdateServiceVariable(ctx context.Context, serviceID, environmentID, variableID string, body any) (*Ack, error) {
	var out Ack
	path := "/services/" + segment(serviceID) + "/environments/" + segment(environmentID) + "/variables/" + segment(variableID)
	if err := c.do(ctx, http.MethodPatch, path, nil, body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) DeleteServiceVariable(ctx context.Context, serviceID, environmentID, variableID string) (*Ack, error) {
	var out Ack
	path := "/services/" + segment(serviceID) + "/environments/" + segment(environmentID) + "/variables/" + segment(variableID)
	if err := c.do(ctx, http.MethodDelete, path, nil, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// ── Service domains ─────────────────────────────────────────────────────────

func (c *Client) AttachServiceDomain(ctx context.Context, serviceID string, body any) (*ServiceDomainAttached, error) {
	var out ServiceDomainAttached
	path := "/services/" + segment(serviceID) + "/domains"
	if err := c.do(ctx, http.MethodPost, path, nil, body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) DetachServiceDomain(ctx context.Context, serviceID, mappingID string) (*Ack, error) {
	var out Ack
	path := "/services/" + segment(serviceID) + "/domains/" + segment(mappingID)
	if err := c.do(ctx, http.MethodDelete, path, nil, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// ── Releases ────────────────────────────────────────────────────────────────

type ReleaseListOptions struct {
	ServiceID   string
	ProjectID   string
	Status      string
	Environment string
	Query       string
}

func (c *Client) ListReleasesPage(ctx context.Context, opts ReleaseListOptions, limit, offset int64) (*ReleaseList, error) {
	query := url.Values{}
	query.Set("limit", fmt.Sprintf("%d", limit))
	query.Set("offset", fmt.Sprintf("%d", offset))
	if opts.ServiceID != "" {
		query.Set("serviceId", opts.ServiceID)
	}
	if opts.ProjectID != "" {
		query.Set("projectId", opts.ProjectID)
	}
	if opts.Status != "" {
		query.Set("status", opts.Status)
	}
	if opts.Environment != "" {
		query.Set("environment", opts.Environment)
	}
	if opts.Query != "" {
		query.Set("q", opts.Query)
	}
	var out ReleaseList
	if err := c.do(ctx, http.MethodGet, "/releases", query, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) ListReleases(ctx context.Context, opts ReleaseListOptions) ([]Release, error) {
	releases, _, err := c.ListReleasesWithMeta(ctx, opts)
	return releases, err
}

// ListReleasesWithMeta also returns the union of the envelope's notChecked
// sources, so a caller does not present an incomplete page as a definitive
// empty list.
func (c *Client) ListReleasesWithMeta(ctx context.Context, opts ReleaseListOptions) ([]Release, []string, error) {
	const pageSize int64 = 100
	var all []Release
	var notChecked []string
	seen := map[string]struct{}{}
	var offset int64
	for {
		page, err := c.ListReleasesPage(ctx, opts, pageSize, offset)
		if err != nil {
			return nil, nil, err
		}
		all = append(all, page.Items...)
		for _, source := range page.NotChecked {
			if _, ok := seen[source]; ok {
				continue
			}
			seen[source] = struct{}{}
			notChecked = append(notChecked, source)
		}
		offset += int64(len(page.Items))
		if len(page.Items) == 0 || offset >= page.Total {
			return all, notChecked, nil
		}
	}
}

func (c *Client) GetRelease(ctx context.Context, releaseID string) (*ReleaseDetail, error) {
	var out ReleaseDetail
	path := "/releases/run/" + segment(releaseID)
	if err := c.do(ctx, http.MethodGet, path, nil, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) TriggerRelease(ctx context.Context, body any) (*ReleaseTriggerResult, error) {
	var out ReleaseTriggerResult
	if err := c.do(ctx, http.MethodPost, "/releases", nil, body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) CancelRelease(ctx context.Context, releaseID string, body any) (*Ack, error) {
	var out Ack
	path := "/releases/run/" + segment(releaseID) + "/cancel"
	if body == nil {
		body = map[string]any{}
	}
	if err := c.do(ctx, http.MethodPost, path, nil, body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// ── Fleet ───────────────────────────────────────────────────────────────────

func (c *Client) GetFleetOverview(ctx context.Context) (*FleetOverview, error) {
	var out FleetOverview
	if err := c.do(ctx, http.MethodGet, "/fleet/overview", nil, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) GetFleetNode(ctx context.Context, nodeID string) (*FleetNodeDetail, error) {
	query := url.Values{}
	query.Set("nodeId", nodeID)
	var out FleetNodeDetail
	if err := c.do(ctx, http.MethodGet, "/fleet/node", query, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// ── Groups ──────────────────────────────────────────────────────────────────

func (c *Client) GetGroupTree(ctx context.Context) (*GroupTree, error) {
	var out GroupTree
	if err := c.do(ctx, http.MethodPost, "/groups/tree", nil, map[string]any{}, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// SyncGroups materializes the legacy-project tree groups. It is idempotent and
// is the only public way to obtain the project-backed group a service needs.
func (c *Client) SyncGroups(ctx context.Context) (*GroupTree, error) {
	var out GroupTree
	if err := c.do(ctx, http.MethodPost, "/groups/sync", nil, map[string]any{}, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) MoveService(ctx context.Context, serviceID, groupID string) (*GroupAck, error) {
	var out GroupAck
	body := MoveServiceInput{ServiceID: serviceID, GroupID: groupID}
	if err := c.do(ctx, http.MethodPost, "/groups/move-service", nil, body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// ResolveProjectGroupID returns the tree group backed by projectID, creating it
// with the idempotent sync when the project has no group yet.
func (c *Client) ResolveProjectGroupID(ctx context.Context, projectID string) (string, error) {
	tree, err := c.SyncGroups(ctx)
	if err != nil {
		return "", err
	}
	for _, group := range tree.Groups {
		if group.ProjectID != nil && *group.ProjectID == projectID {
			return group.ID, nil
		}
	}
	return "", fmt.Errorf("no project-backed group was found for project %s after sync", projectID)
}

// ServiceGroupID finds the group a service currently belongs to.
func (c *Client) ServiceGroupID(ctx context.Context, serviceID string) (string, bool, error) {
	tree, err := c.GetGroupTree(ctx)
	if err != nil {
		return "", false, err
	}
	for _, service := range tree.Services {
		if service.ID == serviceID && service.GroupID != nil {
			return *service.GroupID, true, nil
		}
	}
	return "", false, nil
}

// ── Access keys ─────────────────────────────────────────────────────────────

func (c *Client) ListAPIKeys(ctx context.Context) (*APIKeys, error) {
	var out APIKeys
	if err := c.do(ctx, http.MethodGet, "/access/keys", nil, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) CreateAPIKey(ctx context.Context, body any) (*APIKeyMinted, error) {
	var out APIKeyMinted
	if err := c.do(ctx, http.MethodPost, "/access/keys", nil, body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) RevokeAPIKey(ctx context.Context, keyID string) error {
	path := "/access/keys/" + segment(keyID)
	if err := c.do(ctx, http.MethodDelete, path, nil, nil, nil); err != nil {
		return err
	}
	return nil
}

// ── Helpers ─────────────────────────────────────────────────────────────────
