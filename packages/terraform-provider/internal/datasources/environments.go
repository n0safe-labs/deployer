package datasources

import (
	"context"

	"github.com/hashicorp/terraform-plugin-framework/datasource"
	"github.com/hashicorp/terraform-plugin-framework/datasource/schema"
	"github.com/hashicorp/terraform-plugin-framework/types"

	"github.com/deployer/terraform-provider/internal/client"
)

var (
	_ datasource.DataSource              = (*environmentsDataSource)(nil)
	_ datasource.DataSourceWithConfigure = (*environmentsDataSource)(nil)
)

// NewEnvironmentsDataSource returns the deployer_environments data source.
func NewEnvironmentsDataSource() datasource.DataSource {
	return &environmentsDataSource{}
}

type environmentsDataSource struct {
	client *client.Client
}

type environmentsDataSourceModel struct {
	ServiceID    types.String `tfsdk:"service_id"`
	Environments types.List   `tfsdk:"environments"`
}

func (d *environmentsDataSource) Metadata(_ context.Context, req datasource.MetadataRequest, resp *datasource.MetadataResponse) {
	resp.TypeName = req.ProviderTypeName + "_environments"
}

func (d *environmentsDataSource) Schema(_ context.Context, _ datasource.SchemaRequest, resp *datasource.SchemaResponse) {
	resp.Schema = schema.Schema{
		Description: "The project environments a service can be released into. The public API exposes environments through the service, not as a standalone CRUD surface; this data source is what a deployer_service_variable needs for environment_id.",
		Attributes: map[string]schema.Attribute{
			"service_id": schema.StringAttribute{Required: true},
			"environments": schema.ListNestedAttribute{
				Computed:     true,
				NestedObject: schema.NestedAttributeObject{Attributes: environmentAttributes()},
			},
		},
	}
}

func (d *environmentsDataSource) Configure(_ context.Context, req datasource.ConfigureRequest, resp *datasource.ConfigureResponse) {
	d.client = clientFrom(req, resp)
}

func (d *environmentsDataSource) Read(ctx context.Context, req datasource.ReadRequest, resp *datasource.ReadResponse) {
	var config environmentsDataSourceModel
	resp.Diagnostics.Append(req.Config.Get(ctx, &config)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if d.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}

	environments, err := d.client.ListServiceEnvironments(ctx, config.ServiceID.ValueString())
	if err != nil {
		resp.Diagnostics.AddError("Could not list the service environments", err.Error())
		return
	}
	models := make([]environmentModel, 0, len(environments))
	for _, env := range environments {
		models = append(models, flattenEnvironment(env, config.ServiceID.ValueString()))
	}
	values, diags := types.ListValueFrom(ctx, environmentObjectType(), models)
	resp.Diagnostics.Append(diags...)
	if resp.Diagnostics.HasError() {
		return
	}
	config.Environments = values
	resp.Diagnostics.Append(resp.State.Set(ctx, &config)...)
}
