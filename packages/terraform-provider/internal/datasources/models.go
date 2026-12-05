package datasources

import (
	"context"

	"github.com/hashicorp/terraform-plugin-framework/attr"
	"github.com/hashicorp/terraform-plugin-framework/diag"
	"github.com/hashicorp/terraform-plugin-framework/types"

	"github.com/deployer/terraform-provider/internal/client"
	"github.com/deployer/terraform-provider/internal/tfutil"
)

type projectSummaryModel struct {
	ID                     types.String `tfsdk:"id"`
	Name                   types.String `tfsdk:"name"`
	Description            types.String `tfsdk:"description"`
	BaseDomain             types.String `tfsdk:"base_domain"`
	Archived               types.Bool   `tfsdk:"archived"`
	OwnerID                types.String `tfsdk:"owner_id"`
	Services               types.Int64  `tfsdk:"services"`
	Environments           types.Int64  `tfsdk:"environments"`
	Members                types.Int64  `tfsdk:"members"`
	LatestReleaseID        types.String `tfsdk:"latest_release_id"`
	LatestReleaseStatus    types.String `tfsdk:"latest_release_status"`
	LatestReleaseCreatedAt types.String `tfsdk:"latest_release_created_at"`
	CreatedAt              types.String `tfsdk:"created_at"`
	UpdatedAt              types.String `tfsdk:"updated_at"`
}

func projectSummaryAttrTypes() map[string]attr.Type {
	return map[string]attr.Type{
		"id":                        types.StringType,
		"name":                      types.StringType,
		"description":               types.StringType,
		"base_domain":               types.StringType,
		"archived":                  types.BoolType,
		"owner_id":                  types.StringType,
		"services":                  types.Int64Type,
		"environments":              types.Int64Type,
		"members":                   types.Int64Type,
		"latest_release_id":         types.StringType,
		"latest_release_status":     types.StringType,
		"latest_release_created_at": types.StringType,
		"created_at":                types.StringType,
		"updated_at":                types.StringType,
	}
}

func projectSummaryObjectType() types.ObjectType {
	return types.ObjectType{AttrTypes: projectSummaryAttrTypes()}
}

func flattenProject(project client.Project) projectSummaryModel {
	model := projectSummaryModel{
		ID:           types.StringValue(project.ID),
		Name:         types.StringValue(project.Name),
		Description:  tfutil.StringValue(project.Description),
		BaseDomain:   tfutil.StringValue(project.BaseDomain),
		Archived:     types.BoolValue(project.Archived),
		OwnerID:      types.StringValue(project.OwnerID),
		Services:     types.Int64Value(project.Services),
		Environments: types.Int64Value(project.Environments),
		Members:      types.Int64Value(project.Members),
		CreatedAt:    types.StringValue(project.CreatedAt),
		UpdatedAt:    types.StringValue(project.UpdatedAt),
	}
	if project.LatestRelease == nil {
		model.LatestReleaseID = types.StringNull()
		model.LatestReleaseStatus = types.StringNull()
		model.LatestReleaseCreatedAt = types.StringNull()
	} else {
		model.LatestReleaseID = types.StringValue(project.LatestRelease.ID)
		model.LatestReleaseStatus = types.StringValue(project.LatestRelease.Status)
		model.LatestReleaseCreatedAt = types.StringValue(project.LatestRelease.CreatedAt)
	}
	return model
}

func flattenProjects(ctx context.Context, projects []client.Project) (types.List, diag.Diagnostics) {
	models := make([]projectSummaryModel, 0, len(projects))
	for _, project := range projects {
		models = append(models, flattenProject(project))
	}
	return types.ListValueFrom(ctx, projectSummaryObjectType(), models)
}

type serviceRowModel struct {
	ID                     types.String `tfsdk:"id"`
	ProjectID              types.String `tfsdk:"project_id"`
	Name                   types.String `tfsdk:"name"`
	Description            types.String `tfsdk:"description"`
	Type                   types.String `tfsdk:"type"`
	ProviderID             types.String `tfsdk:"provider_id"`
	Port                   types.Int64  `tfsdk:"port"`
	Active                 types.Bool   `tfsdk:"active"`
	UpdatedAt              types.String `tfsdk:"updated_at"`
	LatestReleaseID        types.String `tfsdk:"latest_release_id"`
	LatestReleaseStatus    types.String `tfsdk:"latest_release_status"`
	LatestReleaseCreatedAt types.String `tfsdk:"latest_release_created_at"`
}

func serviceRowAttrTypes() map[string]attr.Type {
	return map[string]attr.Type{
		"id":                        types.StringType,
		"project_id":                types.StringType,
		"name":                      types.StringType,
		"description":               types.StringType,
		"type":                      types.StringType,
		"provider_id":               types.StringType,
		"port":                      types.Int64Type,
		"active":                    types.BoolType,
		"updated_at":                types.StringType,
		"latest_release_id":         types.StringType,
		"latest_release_status":     types.StringType,
		"latest_release_created_at": types.StringType,
	}
}

func serviceRowObjectType() types.ObjectType {
	return types.ObjectType{AttrTypes: serviceRowAttrTypes()}
}

func flattenServiceRow(row client.ServiceRow, projectID string) serviceRowModel {
	model := serviceRowModel{
		ID:          types.StringValue(row.ID),
		ProjectID:   types.StringNull(),
		Name:        types.StringValue(row.Name),
		Description: tfutil.StringValue(row.Description),
		Type:        types.StringValue(row.Type),
		ProviderID:  types.StringValue(row.ProviderID),
		Port:        tfutil.Int64Value(row.Port),
		Active:      types.BoolValue(row.Active),
		UpdatedAt:   types.StringValue(row.UpdatedAt),
	}
	if projectID != "" {
		model.ProjectID = types.StringValue(projectID)
	}
	if row.LatestRelease == nil {
		model.LatestReleaseID = types.StringNull()
		model.LatestReleaseStatus = types.StringNull()
		model.LatestReleaseCreatedAt = types.StringNull()
	} else {
		model.LatestReleaseID = types.StringValue(row.LatestRelease.ID)
		model.LatestReleaseStatus = types.StringValue(row.LatestRelease.Status)
		model.LatestReleaseCreatedAt = types.StringValue(row.LatestRelease.CreatedAt)
	}
	return model
}

func flattenServiceRows(ctx context.Context, rows []serviceRowModel) (types.List, diag.Diagnostics) {
	return types.ListValueFrom(ctx, serviceRowObjectType(), rows)
}

type environmentModel struct {
	ID              types.String `tfsdk:"id"`
	ServiceID       types.String `tfsdk:"service_id"`
	Name            types.String `tfsdk:"name"`
	Slug            types.String `tfsdk:"slug"`
	Kind            types.String `tfsdk:"kind"`
	Description     types.String `tfsdk:"description"`
	Active          types.Bool   `tfsdk:"active"`
	RequireApproval types.Bool   `tfsdk:"require_approval"`
	Status          types.String `tfsdk:"status"`
}

func environmentAttrTypes() map[string]attr.Type {
	return map[string]attr.Type{
		"id":               types.StringType,
		"service_id":       types.StringType,
		"name":             types.StringType,
		"slug":             types.StringType,
		"kind":             types.StringType,
		"description":      types.StringType,
		"active":           types.BoolType,
		"require_approval": types.BoolType,
		"status":           types.StringType,
	}
}

func environmentObjectType() types.ObjectType {
	return types.ObjectType{AttrTypes: environmentAttrTypes()}
}

func flattenEnvironment(env client.Environment, serviceID string) environmentModel {
	model := environmentModel{
		ID:              types.StringValue(env.ID),
		ServiceID:       types.StringNull(),
		Name:            types.StringValue(env.Name),
		Slug:            types.StringValue(env.Slug),
		Kind:            types.StringValue(env.Kind),
		Description:     tfutil.StringValue(env.Description),
		Active:          types.BoolValue(env.Active),
		RequireApproval: types.BoolValue(env.RequireApproval),
		Status:          types.StringValue(env.Status),
	}
	if serviceID != "" {
		model.ServiceID = types.StringValue(serviceID)
	}
	return model
}

type domainModel struct {
	ID                 types.String `tfsdk:"id"`
	Kind               types.String `tfsdk:"kind"`
	ProjectID          types.String `tfsdk:"project_id"`
	ServiceID          types.String `tfsdk:"service_id"`
	ProjectDomainID    types.String `tfsdk:"project_domain_id"`
	Domain             types.String `tfsdk:"domain"`
	Subdomain          types.String `tfsdk:"subdomain"`
	BasePath           types.String `tfsdk:"base_path"`
	URL                types.String `tfsdk:"url"`
	Verification       types.String `tfsdk:"verification"`
	VerificationMethod types.String `tfsdk:"verification_method"`
	VerificationToken  types.String `tfsdk:"verification_token"`
	Primary            types.Bool   `tfsdk:"primary"`
	AllowedSubdomains  types.List   `tfsdk:"allowed_subdomains"`
	VerifiedAt         types.String `tfsdk:"verified_at"`
	LastCheckedAt      types.String `tfsdk:"last_checked_at"`
	SSLEnabled         types.Bool   `tfsdk:"ssl_enabled"`
}

func domainAttrTypes() map[string]attr.Type {
	return map[string]attr.Type{
		"id":                  types.StringType,
		"kind":                types.StringType,
		"project_id":          types.StringType,
		"service_id":          types.StringType,
		"project_domain_id":   types.StringType,
		"domain":              types.StringType,
		"subdomain":           types.StringType,
		"base_path":           types.StringType,
		"url":                 types.StringType,
		"verification":        types.StringType,
		"verification_method": types.StringType,
		"verification_token":  types.StringType,
		"primary":             types.BoolType,
		"allowed_subdomains":  types.ListType{ElemType: types.StringType},
		"verified_at":         types.StringType,
		"last_checked_at":     types.StringType,
		"ssl_enabled":         types.BoolType,
	}
}

func domainObjectType() types.ObjectType {
	return types.ObjectType{AttrTypes: domainAttrTypes()}
}

func flattenProjectDomain(ctx context.Context, domain client.ProjectDomain, projectID string) (domainModel, diag.Diagnostics) {
	allowed, diags := tfutil.StringList(ctx, domain.AllowedSubdomains)
	return domainModel{
		ID:                 types.StringValue(domain.ID),
		Kind:               types.StringValue("project"),
		ProjectID:          types.StringValue(projectID),
		ServiceID:          types.StringNull(),
		ProjectDomainID:    types.StringValue(domain.ID),
		Domain:             types.StringValue(domain.Domain),
		Subdomain:          types.StringNull(),
		BasePath:           types.StringNull(),
		URL:                types.StringNull(),
		Verification:       types.StringValue(domain.Verification),
		VerificationMethod: types.StringValue(domain.VerificationMethod),
		VerificationToken:  types.StringValue(domain.VerificationToken),
		Primary:            types.BoolValue(domain.Primary),
		AllowedSubdomains:  allowed,
		VerifiedAt:         tfutil.StringValue(domain.VerifiedAt),
		LastCheckedAt:      tfutil.StringValue(domain.LastCheckedAt),
		SSLEnabled:         types.BoolNull(),
	}, diags
}

func flattenServiceDomain(ctx context.Context, domain client.ServiceDomain, serviceID string) (domainModel, diag.Diagnostics) {
	return domainModel{
		ID:                 types.StringValue(domain.ID),
		Kind:               types.StringValue("service"),
		ProjectID:          types.StringNull(),
		ServiceID:          types.StringValue(serviceID),
		ProjectDomainID:    types.StringValue(domain.ProjectDomainID),
		Domain:             types.StringValue(domain.Domain),
		Subdomain:          tfutil.StringValue(domain.Subdomain),
		BasePath:           tfutil.StringValue(domain.BasePath),
		URL:                types.StringValue(domain.URL),
		Verification:       types.StringNull(),
		VerificationMethod: types.StringNull(),
		VerificationToken:  types.StringNull(),
		Primary:            types.BoolValue(domain.Primary),
		AllowedSubdomains:  types.ListNull(types.StringType),
		VerifiedAt:         types.StringNull(),
		LastCheckedAt:      types.StringNull(),
		SSLEnabled:         types.BoolValue(domain.SSLEnabled),
	}, nil
}

type releaseModel struct {
	ID          types.String `tfsdk:"id"`
	Name        types.String `tfsdk:"name"`
	ServiceID   types.String `tfsdk:"service_id"`
	ServiceName types.String `tfsdk:"service_name"`
	ProjectID   types.String `tfsdk:"project_id"`
	ProjectName types.String `tfsdk:"project_name"`
	Environment types.String `tfsdk:"environment"`
	Status      types.String `tfsdk:"status"`
	Source      types.String `tfsdk:"source"`
	Branch      types.String `tfsdk:"branch"`
	Commit      types.String `tfsdk:"commit"`
	Image       types.String `tfsdk:"image"`
	DomainURL   types.String `tfsdk:"domain_url"`
	TriggeredBy types.String `tfsdk:"triggered_by"`
	CreatedAt   types.String `tfsdk:"created_at"`
	FinishedAt  types.String `tfsdk:"finished_at"`
	DurationMS  types.Int64  `tfsdk:"duration_ms"`
	Summary     types.String `tfsdk:"summary"`
	InFlight    types.Bool   `tfsdk:"in_flight"`
	CanCancel   types.Bool   `tfsdk:"can_cancel"`
	CanRetry    types.Bool   `tfsdk:"can_retry"`
}

func releaseAttrTypes() map[string]attr.Type {
	return map[string]attr.Type{
		"id":           types.StringType,
		"name":         types.StringType,
		"service_id":   types.StringType,
		"service_name": types.StringType,
		"project_id":   types.StringType,
		"project_name": types.StringType,
		"environment":  types.StringType,
		"status":       types.StringType,
		"source":       types.StringType,
		"branch":       types.StringType,
		"commit":       types.StringType,
		"image":        types.StringType,
		"domain_url":   types.StringType,
		"triggered_by": types.StringType,
		"created_at":   types.StringType,
		"finished_at":  types.StringType,
		"duration_ms":  types.Int64Type,
		"summary":      types.StringType,
		"in_flight":    types.BoolType,
		"can_cancel":   types.BoolType,
		"can_retry":    types.BoolType,
	}
}

func releaseObjectType() types.ObjectType {
	return types.ObjectType{AttrTypes: releaseAttrTypes()}
}

func flattenRelease(release client.Release) releaseModel {
	return releaseModel{
		ID:          types.StringValue(release.ID),
		Name:        types.StringValue(release.Name),
		ServiceID:   types.StringValue(release.ServiceID),
		ServiceName: tfutil.StringValue(release.ServiceName),
		ProjectID:   tfutil.StringValue(release.ProjectID),
		ProjectName: tfutil.StringValue(release.ProjectName),
		Environment: types.StringValue(release.Environment),
		Status:      types.StringValue(release.Status),
		Source:      types.StringValue(release.Source),
		Branch:      tfutil.StringValue(release.Branch),
		Commit:      tfutil.StringValue(release.Commit),
		Image:       tfutil.StringValue(release.Image),
		DomainURL:   tfutil.StringValue(release.DomainURL),
		TriggeredBy: tfutil.StringValue(release.TriggeredBy),
		CreatedAt:   types.StringValue(release.CreatedAt),
		FinishedAt:  tfutil.StringValue(release.FinishedAt),
		DurationMS:  tfutil.Int64Value(release.DurationMS),
		Summary:     tfutil.StringValue(release.Summary),
		InFlight:    types.BoolValue(release.InFlight),
		CanCancel:   types.BoolValue(release.CanCancel),
		CanRetry:    types.BoolValue(release.CanRetry),
	}
}

type nodeModel struct {
	ID                     types.String  `tfsdk:"id"`
	SwarmNodeID            types.String  `tfsdk:"swarm_node_id"`
	Name                   types.String  `tfsdk:"name"`
	Hostname               types.String  `tfsdk:"hostname"`
	ServerURL              types.String  `tfsdk:"server_url"`
	Presence               types.String  `tfsdk:"presence"`
	Scheduling             types.String  `tfsdk:"scheduling"`
	Role                   types.String  `tfsdk:"role"`
	IsMaster               types.Bool    `tfsdk:"is_master"`
	IsIngress              types.Bool    `tfsdk:"is_ingress"`
	PlatformRole           types.String  `tfsdk:"platform_role"`
	Labels                 types.Map     `tfsdk:"labels"`
	Revoked                types.Bool    `tfsdk:"revoked"`
	EngineState            types.String  `tfsdk:"engine_state"`
	LastSeenAt             types.String  `tfsdk:"last_seen_at"`
	AgentVersion           types.String  `tfsdk:"agent_version"`
	CPUUsage               types.Float64 `tfsdk:"cpu_usage"`
	MemoryUsage            types.Float64 `tfsdk:"memory_usage"`
	RunningContainers      types.Int64   `tfsdk:"running_containers"`
	CeilingCPUMillicores   types.Int64   `tfsdk:"ceiling_cpu_millicores"`
	CeilingMemoryMB        types.Int64   `tfsdk:"ceiling_memory_mb"`
	CommittedCPUMillicores types.Int64   `tfsdk:"committed_cpu_millicores"`
	CommittedMemoryMB      types.Int64   `tfsdk:"committed_memory_mb"`
	CommittedServices      types.Int64   `tfsdk:"committed_services"`
}

func nodeAttrTypes() map[string]attr.Type {
	return map[string]attr.Type{
		"id":                       types.StringType,
		"swarm_node_id":            types.StringType,
		"name":                     types.StringType,
		"hostname":                 types.StringType,
		"server_url":               types.StringType,
		"presence":                 types.StringType,
		"scheduling":               types.StringType,
		"role":                     types.StringType,
		"is_master":                types.BoolType,
		"is_ingress":               types.BoolType,
		"platform_role":            types.StringType,
		"labels":                   types.MapType{ElemType: types.StringType},
		"revoked":                  types.BoolType,
		"engine_state":             types.StringType,
		"last_seen_at":             types.StringType,
		"agent_version":            types.StringType,
		"cpu_usage":                types.Float64Type,
		"memory_usage":             types.Float64Type,
		"running_containers":       types.Int64Type,
		"ceiling_cpu_millicores":   types.Int64Type,
		"ceiling_memory_mb":        types.Int64Type,
		"committed_cpu_millicores": types.Int64Type,
		"committed_memory_mb":      types.Int64Type,
		"committed_services":       types.Int64Type,
	}
}

func nodeObjectType() types.ObjectType {
	return types.ObjectType{AttrTypes: nodeAttrTypes()}
}

func flattenNode(ctx context.Context, node client.FleetNode) (nodeModel, diag.Diagnostics) {
	labels, diags := types.MapValueFrom(ctx, types.StringType, node.Labels)
	return nodeModel{
		ID:                     types.StringValue(node.ID),
		SwarmNodeID:            tfutil.StringValue(node.SwarmNodeID),
		Name:                   types.StringValue(node.Name),
		Hostname:               tfutil.StringValue(node.Hostname),
		ServerURL:              tfutil.StringValue(node.ServerURL),
		Presence:               types.StringValue(node.Presence),
		Scheduling:             tfutil.StringValue(node.Scheduling),
		Role:                   tfutil.StringValue(node.Role),
		IsMaster:               types.BoolValue(node.IsMaster),
		IsIngress:              types.BoolValue(node.IsIngress),
		PlatformRole:           tfutil.StringValue(node.PlatformRole),
		Labels:                 labels,
		Revoked:                types.BoolValue(node.Revoked),
		EngineState:            tfutil.StringValue(node.EngineState),
		LastSeenAt:             tfutil.StringValue(node.LastSeenAt),
		AgentVersion:           tfutil.StringValue(node.AgentVersion),
		CPUUsage:               tfutil.Float64Value(node.CPUUsage),
		MemoryUsage:            tfutil.Float64Value(node.MemoryUsage),
		RunningContainers:      tfutil.Int64Value(node.RunningContainers),
		CeilingCPUMillicores:   tfutil.Int64Value(node.CeilingCPUMillicores),
		CeilingMemoryMB:        tfutil.Int64Value(node.CeilingMemoryMB),
		CommittedCPUMillicores: tfutil.Int64Value(node.CommittedCPUMillicores),
		CommittedMemoryMB:      tfutil.Int64Value(node.CommittedMemoryMB),
		CommittedServices:      tfutil.Int64Value(node.CommittedServices),
	}, diags
}
