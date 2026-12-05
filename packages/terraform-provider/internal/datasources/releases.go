package datasources

import (
	"context"

	"github.com/hashicorp/terraform-plugin-framework/datasource"
	"github.com/hashicorp/terraform-plugin-framework/datasource/schema"
	"github.com/hashicorp/terraform-plugin-framework/types"

	"github.com/deployer/terraform-provider/internal/client"
)

var (
	_ datasource.DataSource              = (*releasesDataSource)(nil)
	_ datasource.DataSourceWithConfigure = (*releasesDataSource)(nil)
)

// NewReleasesDataSource returns the deployer_releases data source.
func NewReleasesDataSource() datasource.DataSource {
	return &releasesDataSource{}
}

type releasesDataSource struct {
	client *client.Client
}

type releasesDataSourceModel struct {
	ServiceID   types.String `tfsdk:"service_id"`
	ProjectID   types.String `tfsdk:"project_id"`
	Status      types.String `tfsdk:"status"`
	Environment types.String `tfsdk:"environment"`
	Query       types.String `tfsdk:"query"`
	Releases    types.List   `tfsdk:"releases"`
}

func (d *releasesDataSource) Metadata(_ context.Context, req datasource.MetadataRequest, resp *datasource.MetadataResponse) {
	resp.TypeName = req.ProviderTypeName + "_releases"
}

func (d *releasesDataSource) Schema(_ context.Context, _ datasource.SchemaRequest, resp *datasource.SchemaResponse) {
	resp.Schema = schema.Schema{
		Description: "Releases from GET /releases, with every page collected. All filters are optional; without a filter the API returns the releases the caller can see.",
		Attributes: map[string]schema.Attribute{
			"service_id": schema.StringAttribute{Optional: true},
			"project_id": schema.StringAttribute{Optional: true},
			"status": schema.StringAttribute{
				Optional:    true,
				Description: "pending, awaiting_approval, queued, building, deploying, success, failed or cancelled.",
			},
			"environment": schema.StringAttribute{Optional: true},
			"query": schema.StringAttribute{
				Optional:    true,
				Description: "Matches service names server-side.",
			},
			"releases": schema.ListNestedAttribute{
				Computed:     true,
				NestedObject: schema.NestedAttributeObject{Attributes: releaseAttributes()},
			},
		},
	}
}

func (d *releasesDataSource) Configure(_ context.Context, req datasource.ConfigureRequest, resp *datasource.ConfigureResponse) {
	d.client = clientFrom(req, resp)
}

func (d *releasesDataSource) Read(ctx context.Context, req datasource.ReadRequest, resp *datasource.ReadResponse) {
	var config releasesDataSourceModel
	resp.Diagnostics.Append(req.Config.Get(ctx, &config)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if d.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}

	opts := client.ReleaseListOptions{
		ServiceID:   stringOrEmpty(config.ServiceID),
		ProjectID:   stringOrEmpty(config.ProjectID),
		Status:      stringOrEmpty(config.Status),
		Environment: stringOrEmpty(config.Environment),
		Query:       stringOrEmpty(config.Query),
	}
	releases, notChecked, err := d.client.ListReleasesWithMeta(ctx, opts)
	if err != nil {
		resp.Diagnostics.AddError("Could not list Deployer releases", err.Error())
		return
	}
	if len(notChecked) > 0 {
		resp.Diagnostics.AddWarning("The release list is incomplete", "The API did not check: "+join(notChecked)+". The list may omit rows rather than prove there are none.")
	}
	models := make([]releaseModel, 0, len(releases))
	for _, release := range releases {
		models = append(models, flattenRelease(release))
	}
	values, diags := types.ListValueFrom(ctx, releaseObjectType(), models)
	resp.Diagnostics.Append(diags...)
	if resp.Diagnostics.HasError() {
		return
	}
	config.Releases = values
	resp.Diagnostics.Append(resp.State.Set(ctx, &config)...)
}
