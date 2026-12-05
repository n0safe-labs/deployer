package datasources

import (
	"context"
	"strings"

	"github.com/hashicorp/terraform-plugin-framework/datasource"
	"github.com/hashicorp/terraform-plugin-framework/datasource/schema"
	"github.com/hashicorp/terraform-plugin-framework/types"

	"github.com/deployer/terraform-provider/internal/client"
)

var (
	_ datasource.DataSource              = (*servicesDataSource)(nil)
	_ datasource.DataSourceWithConfigure = (*servicesDataSource)(nil)
)

// NewServicesDataSource returns the deployer_services data source.
func NewServicesDataSource() datasource.DataSource {
	return &servicesDataSource{}
}

type servicesDataSource struct {
	client *client.Client
}

type servicesDataSourceModel struct {
	ProjectID types.String `tfsdk:"project_id"`
	Name      types.String `tfsdk:"name"`
	Services  types.List   `tfsdk:"services"`
}

func (d *servicesDataSource) Metadata(_ context.Context, req datasource.MetadataRequest, resp *datasource.MetadataResponse) {
	resp.TypeName = req.ProviderTypeName + "_services"
}

func (d *servicesDataSource) Schema(_ context.Context, _ datasource.SchemaRequest, resp *datasource.SchemaResponse) {
	resp.Schema = schema.Schema{
		Description: "Services the caller can see. Scope with project_id (read from the project detail) or leave it empty to collect GET /services.",
		Attributes: map[string]schema.Attribute{
			"project_id": schema.StringAttribute{
				Optional:    true,
				Description: "Only services in this project.",
			},
			"name": schema.StringAttribute{
				Optional:    true,
				Description: "Exact service name filter applied after the API read.",
			},
			"services": schema.ListNestedAttribute{
				Computed:     true,
				NestedObject: schema.NestedAttributeObject{Attributes: serviceRowAttributes()},
			},
		},
	}
}

func (d *servicesDataSource) Configure(_ context.Context, req datasource.ConfigureRequest, resp *datasource.ConfigureResponse) {
	d.client = clientFrom(req, resp)
}

func (d *servicesDataSource) Read(ctx context.Context, req datasource.ReadRequest, resp *datasource.ReadResponse) {
	var config servicesDataSourceModel
	resp.Diagnostics.Append(req.Config.Get(ctx, &config)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if d.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}

	var rows []serviceRowModel
	projectID := stringOrEmpty(config.ProjectID)
	if projectID != "" {
		detail, err := d.client.GetProject(ctx, projectID)
		if err != nil {
			resp.Diagnostics.AddError("Could not read the Deployer project", err.Error())
			return
		}
		if contains(detail.NotChecked, "services") {
			resp.Diagnostics.AddError("The project detail did not check services", "The API reported services as not checked, so an empty list would be a false answer.")
			return
		}
		for _, row := range detail.Services {
			rows = append(rows, flattenServiceRow(row, projectID))
		}
	} else {
		services, err := d.client.ListServices(ctx)
		if err != nil {
			resp.Diagnostics.AddError("Could not list Deployer services", err.Error())
			return
		}
		for _, row := range services {
			rows = append(rows, flattenServiceRow(row, ""))
		}
	}

	if !config.Name.IsNull() && !config.Name.IsUnknown() {
		name := config.Name.ValueString()
		filtered := make([]serviceRowModel, 0, len(rows))
		for _, row := range rows {
			if strings.EqualFold(row.Name.ValueString(), name) {
				filtered = append(filtered, row)
			}
		}
		rows = filtered
	}

	values, diags := flattenServiceRows(ctx, rows)
	resp.Diagnostics.Append(diags...)
	if resp.Diagnostics.HasError() {
		return
	}
	config.Services = values
	resp.Diagnostics.Append(resp.State.Set(ctx, &config)...)
}
