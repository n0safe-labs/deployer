package datasources

import (
	"context"

	"github.com/hashicorp/terraform-plugin-framework/datasource"
	"github.com/hashicorp/terraform-plugin-framework/datasource/schema"
	"github.com/hashicorp/terraform-plugin-framework/types"

	"github.com/deployer/terraform-provider/internal/client"
)

var (
	_ datasource.DataSource              = (*domainsDataSource)(nil)
	_ datasource.DataSourceWithConfigure = (*domainsDataSource)(nil)
)

// NewDomainsDataSource returns the deployer_domains data source.
func NewDomainsDataSource() datasource.DataSource {
	return &domainsDataSource{}
}

type domainsDataSource struct {
	client *client.Client
}

type domainsDataSourceModel struct {
	ProjectID types.String `tfsdk:"project_id"`
	ServiceID types.String `tfsdk:"service_id"`
	Domains   types.List   `tfsdk:"domains"`
}

func (d *domainsDataSource) Metadata(_ context.Context, req datasource.MetadataRequest, resp *datasource.MetadataResponse) {
	resp.TypeName = req.ProviderTypeName + "_domains"
}

func (d *domainsDataSource) Schema(_ context.Context, _ datasource.SchemaRequest, resp *datasource.SchemaResponse) {
	resp.Schema = schema.Schema{
		Description: "Domains for one project or one service. The public API has no fleet-wide domain list, so set exactly one of project_id or service_id.",
		Attributes: map[string]schema.Attribute{
			"project_id": schema.StringAttribute{
				Optional:    true,
				Description: "Project domains (the project-owned domain rows).",
			},
			"service_id": schema.StringAttribute{
				Optional:    true,
				Description: "Domain mappings attached to this service.",
			},
			"domains": schema.ListNestedAttribute{
				Computed:     true,
				NestedObject: schema.NestedAttributeObject{Attributes: domainAttributes()},
			},
		},
	}
}

func (d *domainsDataSource) Configure(_ context.Context, req datasource.ConfigureRequest, resp *datasource.ConfigureResponse) {
	d.client = clientFrom(req, resp)
}

func (d *domainsDataSource) Read(ctx context.Context, req datasource.ReadRequest, resp *datasource.ReadResponse) {
	var config domainsDataSourceModel
	resp.Diagnostics.Append(req.Config.Get(ctx, &config)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if d.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}

	projectID := stringOrEmpty(config.ProjectID)
	serviceID := stringOrEmpty(config.ServiceID)
	if (projectID == "" && serviceID == "") || (projectID != "" && serviceID != "") {
		resp.Diagnostics.AddError("Set exactly one selector", "Set project_id for project-owned domains, or service_id for a service's domain mappings.")
		return
	}

	var models []domainModel
	if projectID != "" {
		detail, err := d.client.GetProject(ctx, projectID)
		if err != nil {
			resp.Diagnostics.AddError("Could not read the Deployer project", err.Error())
			return
		}
		if contains(detail.NotChecked, "domains") {
			resp.Diagnostics.AddError("The project detail did not check domains", "The API reported domains as not checked, so an empty list would be a false answer.")
			return
		}
		for _, domain := range detail.Domains {
			model, diags := flattenProjectDomain(ctx, domain, projectID)
			resp.Diagnostics.Append(diags...)
			if resp.Diagnostics.HasError() {
				return
			}
			models = append(models, model)
		}
	} else {
		detail, err := d.client.GetService(ctx, serviceID)
		if err != nil {
			resp.Diagnostics.AddError("Could not read the Deployer service", err.Error())
			return
		}
		if contains(detail.NotChecked, "domains") {
			resp.Diagnostics.AddError("The service detail did not check domains", "The API reported domains as not checked, so an empty list would be a false answer.")
			return
		}
		for _, domain := range detail.Domains {
			model, diags := flattenServiceDomain(ctx, domain, serviceID)
			resp.Diagnostics.Append(diags...)
			if resp.Diagnostics.HasError() {
				return
			}
			models = append(models, model)
		}
	}

	values, diags := types.ListValueFrom(ctx, domainObjectType(), models)
	resp.Diagnostics.Append(diags...)
	if resp.Diagnostics.HasError() {
		return
	}
	config.Domains = values
	resp.Diagnostics.Append(resp.State.Set(ctx, &config)...)
}
