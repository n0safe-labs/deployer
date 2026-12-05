package datasources

import (
	"context"
	"fmt"

	"github.com/hashicorp/terraform-plugin-framework/datasource"
	"github.com/hashicorp/terraform-plugin-framework/datasource/schema"
	"github.com/hashicorp/terraform-plugin-framework/types"

	"github.com/deployer/terraform-provider/internal/client"
)

var (
	_ datasource.DataSource              = (*nodesDataSource)(nil)
	_ datasource.DataSourceWithConfigure = (*nodesDataSource)(nil)
)

// NewNodesDataSource returns the deployer_nodes data source.
func NewNodesDataSource() datasource.DataSource {
	return &nodesDataSource{}
}

type nodesDataSource struct {
	client *client.Client
}

type nodesDataSourceModel struct {
	NodeID types.String `tfsdk:"node_id"`
	Nodes  types.List   `tfsdk:"nodes"`
}

func (d *nodesDataSource) Metadata(_ context.Context, req datasource.MetadataRequest, resp *datasource.MetadataResponse) {
	resp.TypeName = req.ProviderTypeName + "_nodes"
}

func (d *nodesDataSource) Schema(_ context.Context, _ datasource.SchemaRequest, resp *datasource.SchemaResponse) {
	resp.Schema = schema.Schema{
		Description: "Fleet nodes. Without node_id this reads GET /fleet/overview; with node_id it reads the node detail endpoint and returns that one node.",
		Attributes: map[string]schema.Attribute{
			"node_id": schema.StringAttribute{
				Optional: true,
			},
			"nodes": schema.ListNestedAttribute{
				Computed:     true,
				NestedObject: schema.NestedAttributeObject{Attributes: nodeAttributes()},
			},
		},
	}
}

func (d *nodesDataSource) Configure(_ context.Context, req datasource.ConfigureRequest, resp *datasource.ConfigureResponse) {
	d.client = clientFrom(req, resp)
}

func (d *nodesDataSource) Read(ctx context.Context, req datasource.ReadRequest, resp *datasource.ReadResponse) {
	var config nodesDataSourceModel
	resp.Diagnostics.Append(req.Config.Get(ctx, &config)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if d.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}

	var nodes []client.FleetNode
	nodeID := stringOrEmpty(config.NodeID)
	if nodeID != "" {
		detail, err := d.client.GetFleetNode(ctx, nodeID)
		if err != nil {
			resp.Diagnostics.AddError("Could not read the Deployer node", err.Error())
			return
		}
		if detail.Node == nil {
			if contains(detail.NotChecked, "nodes") {
				resp.Diagnostics.AddError("The node detail did not check nodes", "The API reported nodes as not checked, so the missing node is not a 404.")
				return
			}
			resp.Diagnostics.AddError("Node not found", fmt.Sprintf("The fleet does not contain node %q.", nodeID))
			return
		}
		nodes = append(nodes, *detail.Node)
	} else {
		overview, err := d.client.GetFleetOverview(ctx)
		if err != nil {
			resp.Diagnostics.AddError("Could not read the Deployer fleet", err.Error())
			return
		}
		if contains(overview.NotChecked, "nodes") {
			resp.Diagnostics.AddError("The fleet overview did not check nodes", "The API reported nodes as not checked, so an empty node list would be a false answer.")
			return
		}
		nodes = overview.Nodes
	}

	models := make([]nodeModel, 0, len(nodes))
	for _, node := range nodes {
		model, diags := flattenNode(ctx, node)
		resp.Diagnostics.Append(diags...)
		if resp.Diagnostics.HasError() {
			return
		}
		models = append(models, model)
	}
	values, diags := types.ListValueFrom(ctx, nodeObjectType(), models)
	resp.Diagnostics.Append(diags...)
	if resp.Diagnostics.HasError() {
		return
	}
	config.Nodes = values
	resp.Diagnostics.Append(resp.State.Set(ctx, &config)...)
}
