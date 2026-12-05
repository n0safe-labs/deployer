package datasources

import (
	"context"
	"fmt"
	"strings"

	"github.com/hashicorp/terraform-plugin-framework/datasource"
	"github.com/hashicorp/terraform-plugin-framework/datasource/schema"
	"github.com/hashicorp/terraform-plugin-framework/types"

	"github.com/deployer/terraform-provider/internal/client"
	"github.com/deployer/terraform-provider/internal/tfutil"
)

var (
	_ datasource.DataSource              = (*projectDataSource)(nil)
	_ datasource.DataSourceWithConfigure = (*projectDataSource)(nil)
)

// NewProjectDataSource returns the deployer_project data source.
func NewProjectDataSource() datasource.DataSource {
	return &projectDataSource{}
}

type projectDataSource struct {
	client *client.Client
}

type projectDataSourceModel struct {
	ID               types.String `tfsdk:"id"`
	Name             types.String `tfsdk:"name"`
	Description      types.String `tfsdk:"description"`
	BaseDomain       types.String `tfsdk:"base_domain"`
	Archived         types.Bool   `tfsdk:"archived"`
	OwnerID          types.String `tfsdk:"owner_id"`
	ServiceCount     types.Int64  `tfsdk:"service_count"`
	EnvironmentCount types.Int64  `tfsdk:"environment_count"`
	MemberCount      types.Int64  `tfsdk:"member_count"`
	CreatedAt        types.String `tfsdk:"created_at"`
	UpdatedAt        types.String `tfsdk:"updated_at"`
	Services         types.List   `tfsdk:"services"`
	Environments     types.List   `tfsdk:"environments"`
	Domains          types.List   `tfsdk:"domains"`
}

func (d *projectDataSource) Metadata(_ context.Context, req datasource.MetadataRequest, resp *datasource.MetadataResponse) {
	resp.TypeName = req.ProviderTypeName + "_project"
}

func (d *projectDataSource) Schema(_ context.Context, _ datasource.SchemaRequest, resp *datasource.SchemaResponse) {
	resp.Schema = schema.Schema{
		Description: "One project with the services, environments and domains the project detail endpoint returns. Set exactly one of id or name.",
		Attributes: map[string]schema.Attribute{
			"id": schema.StringAttribute{
				Optional: true,
				Computed: true,
			},
			"name": schema.StringAttribute{
				Optional: true,
				Computed: true,
			},
			"description":       schema.StringAttribute{Computed: true},
			"base_domain":       schema.StringAttribute{Computed: true},
			"archived":          schema.BoolAttribute{Computed: true},
			"owner_id":          schema.StringAttribute{Computed: true},
			"service_count":     schema.Int64Attribute{Computed: true},
			"environment_count": schema.Int64Attribute{Computed: true},
			"member_count":      schema.Int64Attribute{Computed: true},
			"created_at":        schema.StringAttribute{Computed: true},
			"updated_at":        schema.StringAttribute{Computed: true},
			"services": schema.ListNestedAttribute{
				Computed:     true,
				NestedObject: schema.NestedAttributeObject{Attributes: serviceRowAttributes()},
			},
			"environments": schema.ListNestedAttribute{
				Computed:     true,
				NestedObject: schema.NestedAttributeObject{Attributes: environmentAttributes()},
			},
			"domains": schema.ListNestedAttribute{
				Computed:     true,
				NestedObject: schema.NestedAttributeObject{Attributes: domainAttributes()},
			},
		},
	}
}

func (d *projectDataSource) Configure(_ context.Context, req datasource.ConfigureRequest, resp *datasource.ConfigureResponse) {
	d.client = clientFrom(req, resp)
}

func (d *projectDataSource) Read(ctx context.Context, req datasource.ReadRequest, resp *datasource.ReadResponse) {
	var config projectDataSourceModel
	resp.Diagnostics.Append(req.Config.Get(ctx, &config)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if d.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}

	id := stringOrEmpty(config.ID)
	name := stringOrEmpty(config.Name)
	if id == "" && name == "" {
		resp.Diagnostics.AddError("Missing project selector", "Set id or name.")
		return
	}
	if id == "" {
		projects, err := d.client.ListProjects(ctx, name)
		if err != nil {
			resp.Diagnostics.AddError("Could not search Deployer projects", err.Error())
			return
		}
		var matches []client.Project
		for _, project := range projects {
			if strings.EqualFold(project.Name, name) {
				matches = append(matches, project)
			}
		}
		switch len(matches) {
		case 0:
			resp.Diagnostics.AddError("Project not found", fmt.Sprintf("No project named %q is visible to this token.", name))
			return
		case 1:
			id = matches[0].ID
		default:
			resp.Diagnostics.AddError("Project name is ambiguous", fmt.Sprintf("%d projects are named %q; use id instead.", len(matches), name))
			return
		}
	}

	detail, err := d.client.GetProject(ctx, id)
	if err != nil {
		resp.Diagnostics.AddError("Could not read the Deployer project", err.Error())
		return
	}
	if len(detail.NotChecked) > 0 {
		resp.Diagnostics.AddWarning("The project detail is incomplete", "The API did not check: "+join(detail.NotChecked)+". The affected lists may be empty without meaning there are no rows.")
	}
	config.ID = types.StringValue(detail.Project.ID)
	config.Name = types.StringValue(detail.Project.Name)
	config.Description = tfutil.StringValue(detail.Project.Description)
	config.BaseDomain = tfutil.StringValue(detail.Project.BaseDomain)
	config.Archived = types.BoolValue(detail.Project.Archived)
	config.OwnerID = types.StringValue(detail.Project.OwnerID)
	config.ServiceCount = types.Int64Value(detail.Project.Services)
	config.EnvironmentCount = types.Int64Value(detail.Project.Environments)
	config.MemberCount = types.Int64Value(detail.Project.Members)
	config.CreatedAt = types.StringValue(detail.Project.CreatedAt)
	config.UpdatedAt = types.StringValue(detail.Project.UpdatedAt)

	serviceModels := make([]serviceRowModel, 0, len(detail.Services))
	for _, row := range detail.Services {
		serviceModels = append(serviceModels, flattenServiceRow(row, id))
	}
	services, diags := flattenServiceRows(ctx, serviceModels)
	resp.Diagnostics.Append(diags...)
	if resp.Diagnostics.HasError() {
		return
	}
	config.Services = services

	environmentModels := make([]environmentModel, 0, len(detail.Environments))
	for _, env := range detail.Environments {
		environmentModels = append(environmentModels, flattenEnvironment(env, ""))
	}
	environments, diags := types.ListValueFrom(ctx, environmentObjectType(), environmentModels)
	resp.Diagnostics.Append(diags...)
	if resp.Diagnostics.HasError() {
		return
	}
	config.Environments = environments

	domainModels := make([]domainModel, 0, len(detail.Domains))
	for _, domain := range detail.Domains {
		model, diags := flattenProjectDomain(ctx, domain, id)
		resp.Diagnostics.Append(diags...)
		if resp.Diagnostics.HasError() {
			return
		}
		domainModels = append(domainModels, model)
	}
	domains, diags := types.ListValueFrom(ctx, domainObjectType(), domainModels)
	resp.Diagnostics.Append(diags...)
	if resp.Diagnostics.HasError() {
		return
	}
	config.Domains = domains

	resp.Diagnostics.Append(resp.State.Set(ctx, &config)...)
}

func stringOrEmpty(value types.String) string {
	if value.IsNull() || value.IsUnknown() {
		return ""
	}
	return value.ValueString()
}
