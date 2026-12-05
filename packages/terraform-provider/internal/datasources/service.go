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
	_ datasource.DataSource              = (*serviceDataSource)(nil)
	_ datasource.DataSourceWithConfigure = (*serviceDataSource)(nil)
)

// NewServiceDataSource returns the deployer_service data source.
func NewServiceDataSource() datasource.DataSource {
	return &serviceDataSource{}
}

type serviceDataSource struct {
	client *client.Client
}

type serviceDataSourceModel struct {
	ID              types.String `tfsdk:"id"`
	ProjectID       types.String `tfsdk:"project_id"`
	GroupID         types.String `tfsdk:"group_id"`
	Name            types.String `tfsdk:"name"`
	Description     types.String `tfsdk:"description"`
	Type            types.String `tfsdk:"type"`
	ProviderID      types.String `tfsdk:"provider_id"`
	Port            types.Int64  `tfsdk:"port"`
	Active          types.Bool   `tfsdk:"active"`
	HealthCheckPath types.String `tfsdk:"health_check_path"`
	Source          types.String `tfsdk:"source"`
	SourceURL       types.String `tfsdk:"source_url"`
	Branch          types.String `tfsdk:"branch"`
	Image           types.String `tfsdk:"image"`
	BuilderID       types.String `tfsdk:"builder_id"`
	Replicas        types.Int64  `tfsdk:"replicas"`
	CreatedAt       types.String `tfsdk:"created_at"`
	UpdatedAt       types.String `tfsdk:"updated_at"`
	Domains         types.List   `tfsdk:"domains"`
}

func (d *serviceDataSource) Metadata(_ context.Context, req datasource.MetadataRequest, resp *datasource.MetadataResponse) {
	resp.TypeName = req.ProviderTypeName + "_service"
}

func (d *serviceDataSource) Schema(_ context.Context, _ datasource.SchemaRequest, resp *datasource.SchemaResponse) {
	resp.Schema = schema.Schema{
		Description: "One service by id, or by exact name (optionally narrowed with project_id).",
		Attributes: map[string]schema.Attribute{
			"id": schema.StringAttribute{
				Optional: true,
				Computed: true,
			},
			"project_id": schema.StringAttribute{
				Optional: true,
				Computed: true,
			},
			"group_id": schema.StringAttribute{
				Computed: true,
			},
			"name": schema.StringAttribute{
				Optional: true,
				Computed: true,
			},
			"description":       schema.StringAttribute{Computed: true},
			"type":              schema.StringAttribute{Computed: true},
			"provider_id":       schema.StringAttribute{Computed: true},
			"port":              schema.Int64Attribute{Computed: true},
			"active":            schema.BoolAttribute{Computed: true},
			"health_check_path": schema.StringAttribute{Computed: true},
			"source":            schema.StringAttribute{Computed: true},
			"source_url":        schema.StringAttribute{Computed: true},
			"branch":            schema.StringAttribute{Computed: true},
			"image":             schema.StringAttribute{Computed: true},
			"builder_id":        schema.StringAttribute{Computed: true},
			"replicas":          schema.Int64Attribute{Computed: true},
			"created_at":        schema.StringAttribute{Computed: true},
			"updated_at":        schema.StringAttribute{Computed: true},
			"domains": schema.ListNestedAttribute{
				Computed:     true,
				NestedObject: schema.NestedAttributeObject{Attributes: domainAttributes()},
			},
		},
	}
}

func (d *serviceDataSource) Configure(_ context.Context, req datasource.ConfigureRequest, resp *datasource.ConfigureResponse) {
	d.client = clientFrom(req, resp)
}

func (d *serviceDataSource) Read(ctx context.Context, req datasource.ReadRequest, resp *datasource.ReadResponse) {
	var config serviceDataSourceModel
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
	projectID := stringOrEmpty(config.ProjectID)
	if id == "" && name == "" {
		resp.Diagnostics.AddError("Missing service selector", "Set id or name.")
		return
	}
	if id == "" {
		rows, err := d.findServicesByName(ctx, name, projectID)
		if err != nil {
			resp.Diagnostics.AddError("Could not search Deployer services", err.Error())
			return
		}
		switch len(rows) {
		case 0:
			resp.Diagnostics.AddError("Service not found", fmt.Sprintf("No service named %q is visible to this token.", name))
			return
		case 1:
			id = rows[0].ID.ValueString()
		default:
			resp.Diagnostics.AddError("Service name is ambiguous", fmt.Sprintf("%d services are named %q; set project_id or use id.", len(rows), name))
			return
		}
	}

	detail, err := d.client.GetService(ctx, id)
	if err != nil {
		resp.Diagnostics.AddError("Could not read the Deployer service", err.Error())
		return
	}
	if len(detail.NotChecked) > 0 {
		resp.Diagnostics.AddWarning("The service detail is incomplete", "The API did not check: "+join(detail.NotChecked)+". The affected blocks may be empty without meaning there are no rows.")
	}
	service := detail.Service
	config.ID = types.StringValue(service.ID)
	config.ProjectID = types.StringValue(detail.Project.ID)
	config.Name = types.StringValue(service.Name)
	config.Description = tfutil.StringValue(service.Description)
	config.Type = types.StringValue(service.Type)
	config.ProviderID = types.StringValue(service.ProviderID)
	config.Port = tfutil.Int64Value(service.Port)
	config.Active = types.BoolValue(service.Active)
	config.HealthCheckPath = tfutil.StringValue(service.HealthCheckPath)
	config.SourceURL = tfutil.StringValue(service.SourceURL)
	config.Branch = tfutil.StringValue(service.Branch)
	config.Image = tfutil.StringValue(service.Image)
	config.BuilderID = types.StringValue(service.BuilderID)
	config.Replicas = types.Int64Value(service.Replicas)
	config.CreatedAt = types.StringValue(service.CreatedAt)
	config.UpdatedAt = types.StringValue(service.UpdatedAt)
	if service.ProviderID == "container-registry" {
		config.Source = types.StringValue("image")
	} else {
		config.Source = types.StringValue("git")
	}

	config.GroupID = types.StringNull()
	if groupID, ok, err := d.client.ServiceGroupID(ctx, service.ID); err == nil && ok {
		config.GroupID = types.StringValue(groupID)
	} else if err != nil {
		resp.Diagnostics.AddWarning("Could not read the service's group", err.Error())
	}

	domainModels := make([]domainModel, 0, len(detail.Domains))
	for _, domain := range detail.Domains {
		model, diags := flattenServiceDomain(ctx, domain, service.ID)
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

func (d *serviceDataSource) findServicesByName(ctx context.Context, name, projectID string) ([]serviceRowModel, error) {
	var rows []serviceRowModel
	if projectID != "" {
		detail, err := d.client.GetProject(ctx, projectID)
		if err != nil {
			return nil, err
		}
		if contains(detail.NotChecked, "services") {
			return nil, fmt.Errorf("the project detail did not check services")
		}
		for _, row := range detail.Services {
			if strings.EqualFold(row.Name, name) {
				rows = append(rows, flattenServiceRow(row, projectID))
			}
		}
		return rows, nil
	}
	services, err := d.client.ListServices(ctx)
	if err != nil {
		return nil, err
	}
	for _, row := range services {
		if strings.EqualFold(row.Name, name) {
			rows = append(rows, flattenServiceRow(row, ""))
		}
	}
	return rows, nil
}
