package datasources

import (
	"fmt"

	"github.com/hashicorp/terraform-plugin-framework/datasource"
	"github.com/hashicorp/terraform-plugin-framework/datasource/schema"
	"github.com/hashicorp/terraform-plugin-framework/types"

	"github.com/deployer/terraform-provider/internal/client"
)

func clientFrom(req datasource.ConfigureRequest, resp *datasource.ConfigureResponse) *client.Client {
	if req.ProviderData == nil {
		return nil
	}
	data, ok := req.ProviderData.(*client.ProviderData)
	if !ok {
		resp.Diagnostics.AddError("Unexpected provider data", fmt.Sprintf("Expected *client.ProviderData, got %T", req.ProviderData))
		return nil
	}
	return data.Client
}

func projectSummaryAttributes() map[string]schema.Attribute {
	return map[string]schema.Attribute{
		"id":                        schema.StringAttribute{Computed: true},
		"name":                      schema.StringAttribute{Computed: true},
		"description":               schema.StringAttribute{Computed: true},
		"base_domain":               schema.StringAttribute{Computed: true},
		"archived":                  schema.BoolAttribute{Computed: true},
		"owner_id":                  schema.StringAttribute{Computed: true},
		"services":                  schema.Int64Attribute{Computed: true},
		"environments":              schema.Int64Attribute{Computed: true},
		"members":                   schema.Int64Attribute{Computed: true},
		"latest_release_id":         schema.StringAttribute{Computed: true},
		"latest_release_status":     schema.StringAttribute{Computed: true},
		"latest_release_created_at": schema.StringAttribute{Computed: true},
		"created_at":                schema.StringAttribute{Computed: true},
		"updated_at":                schema.StringAttribute{Computed: true},
	}
}

func serviceRowAttributes() map[string]schema.Attribute {
	return map[string]schema.Attribute{
		"id":                        schema.StringAttribute{Computed: true},
		"project_id":                schema.StringAttribute{Computed: true},
		"name":                      schema.StringAttribute{Computed: true},
		"description":               schema.StringAttribute{Computed: true},
		"type":                      schema.StringAttribute{Computed: true},
		"provider_id":               schema.StringAttribute{Computed: true},
		"port":                      schema.Int64Attribute{Computed: true},
		"active":                    schema.BoolAttribute{Computed: true},
		"updated_at":                schema.StringAttribute{Computed: true},
		"latest_release_id":         schema.StringAttribute{Computed: true},
		"latest_release_status":     schema.StringAttribute{Computed: true},
		"latest_release_created_at": schema.StringAttribute{Computed: true},
	}
}

func environmentAttributes() map[string]schema.Attribute {
	return map[string]schema.Attribute{
		"id":               schema.StringAttribute{Computed: true},
		"service_id":       schema.StringAttribute{Computed: true},
		"name":             schema.StringAttribute{Computed: true},
		"slug":             schema.StringAttribute{Computed: true},
		"kind":             schema.StringAttribute{Computed: true},
		"description":      schema.StringAttribute{Computed: true},
		"active":           schema.BoolAttribute{Computed: true},
		"require_approval": schema.BoolAttribute{Computed: true},
		"status":           schema.StringAttribute{Computed: true},
	}
}

func domainAttributes() map[string]schema.Attribute {
	return map[string]schema.Attribute{
		"id":                  schema.StringAttribute{Computed: true},
		"kind":                schema.StringAttribute{Computed: true},
		"project_id":          schema.StringAttribute{Computed: true},
		"service_id":          schema.StringAttribute{Computed: true},
		"project_domain_id":   schema.StringAttribute{Computed: true},
		"domain":              schema.StringAttribute{Computed: true},
		"subdomain":           schema.StringAttribute{Computed: true},
		"base_path":           schema.StringAttribute{Computed: true},
		"url":                 schema.StringAttribute{Computed: true},
		"verification":        schema.StringAttribute{Computed: true},
		"verification_method": schema.StringAttribute{Computed: true},
		"verification_token":  schema.StringAttribute{Computed: true},
		"primary":             schema.BoolAttribute{Computed: true},
		"allowed_subdomains": schema.ListAttribute{
			ElementType: types.StringType,
			Computed:    true,
		},
		"verified_at":     schema.StringAttribute{Computed: true},
		"last_checked_at": schema.StringAttribute{Computed: true},
		"ssl_enabled":     schema.BoolAttribute{Computed: true},
	}
}

func releaseAttributes() map[string]schema.Attribute {
	return map[string]schema.Attribute{
		"id":           schema.StringAttribute{Computed: true},
		"name":         schema.StringAttribute{Computed: true},
		"service_id":   schema.StringAttribute{Computed: true},
		"service_name": schema.StringAttribute{Computed: true},
		"project_id":   schema.StringAttribute{Computed: true},
		"project_name": schema.StringAttribute{Computed: true},
		"environment":  schema.StringAttribute{Computed: true},
		"status":       schema.StringAttribute{Computed: true},
		"source":       schema.StringAttribute{Computed: true},
		"branch":       schema.StringAttribute{Computed: true},
		"commit":       schema.StringAttribute{Computed: true},
		"image":        schema.StringAttribute{Computed: true},
		"domain_url":   schema.StringAttribute{Computed: true},
		"triggered_by": schema.StringAttribute{Computed: true},
		"created_at":   schema.StringAttribute{Computed: true},
		"finished_at":  schema.StringAttribute{Computed: true},
		"duration_ms":  schema.Int64Attribute{Computed: true},
		"summary":      schema.StringAttribute{Computed: true},
		"in_flight":    schema.BoolAttribute{Computed: true},
		"can_cancel":   schema.BoolAttribute{Computed: true},
		"can_retry":    schema.BoolAttribute{Computed: true},
	}
}

func nodeAttributes() map[string]schema.Attribute {
	return map[string]schema.Attribute{
		"id":            schema.StringAttribute{Computed: true},
		"swarm_node_id": schema.StringAttribute{Computed: true},
		"name":          schema.StringAttribute{Computed: true},
		"hostname":      schema.StringAttribute{Computed: true},
		"server_url":    schema.StringAttribute{Computed: true},
		"presence":      schema.StringAttribute{Computed: true},
		"scheduling":    schema.StringAttribute{Computed: true},
		"role":          schema.StringAttribute{Computed: true},
		"is_master":     schema.BoolAttribute{Computed: true},
		"is_ingress":    schema.BoolAttribute{Computed: true},
		"platform_role": schema.StringAttribute{Computed: true},
		"labels": schema.MapAttribute{
			ElementType: types.StringType,
			Computed:    true,
		},
		"revoked":                  schema.BoolAttribute{Computed: true},
		"engine_state":             schema.StringAttribute{Computed: true},
		"last_seen_at":             schema.StringAttribute{Computed: true},
		"agent_version":            schema.StringAttribute{Computed: true},
		"cpu_usage":                schema.Float64Attribute{Computed: true},
		"memory_usage":             schema.Float64Attribute{Computed: true},
		"running_containers":       schema.Int64Attribute{Computed: true},
		"ceiling_cpu_millicores":   schema.Int64Attribute{Computed: true},
		"ceiling_memory_mb":        schema.Int64Attribute{Computed: true},
		"committed_cpu_millicores": schema.Int64Attribute{Computed: true},
		"committed_memory_mb":      schema.Int64Attribute{Computed: true},
		"committed_services":       schema.Int64Attribute{Computed: true},
	}
}
