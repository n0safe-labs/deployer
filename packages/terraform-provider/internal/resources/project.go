package resources

import (
	"context"
	"fmt"

	"github.com/hashicorp/terraform-plugin-framework-validators/stringvalidator"
	"github.com/hashicorp/terraform-plugin-framework/path"
	"github.com/hashicorp/terraform-plugin-framework/resource"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema/planmodifier"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema/stringdefault"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema/stringplanmodifier"
	"github.com/hashicorp/terraform-plugin-framework/schema/validator"
	"github.com/hashicorp/terraform-plugin-framework/types"

	"github.com/deployer/terraform-provider/internal/client"
	"github.com/deployer/terraform-provider/internal/tfutil"
)

var (
	_ resource.Resource                = (*projectResource)(nil)
	_ resource.ResourceWithConfigure   = (*projectResource)(nil)
	_ resource.ResourceWithImportState = (*projectResource)(nil)
)

// NewProjectResource returns the deployer_project resource.
func NewProjectResource() resource.Resource {
	return &projectResource{}
}

type projectResource struct {
	client *client.Client
}

type projectModel struct {
	ID                     types.String `tfsdk:"id"`
	Name                   types.String `tfsdk:"name"`
	Description            types.String `tfsdk:"description"`
	BaseDomain             types.String `tfsdk:"base_domain"`
	DeletionPolicy         types.String `tfsdk:"deletion_policy"`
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

func (r *projectResource) Metadata(_ context.Context, req resource.MetadataRequest, resp *resource.MetadataResponse) {
	resp.TypeName = req.ProviderTypeName + "_project"
}

func (r *projectResource) Schema(_ context.Context, _ resource.SchemaRequest, resp *resource.SchemaResponse) {
	resp.Schema = schema.Schema{
		Description: "A Deployer project. The public API supports create and read; it has no project update or delete operation. Use deletion_policy = \"abandon\" when a destroy should only remove the resource from Terraform state.",
		Attributes: map[string]schema.Attribute{
			"id": schema.StringAttribute{
				Computed:    true,
				Description: "Project id.",
				PlanModifiers: []planmodifier.String{
					stringplanmodifier.UseStateForUnknown(),
				},
			},
			"name": schema.StringAttribute{
				Required:    true,
				Description: "Project name (1–100 characters).",
				Validators: []validator.String{
					stringvalidator.LengthBetween(1, 100),
				},
			},
			"description": schema.StringAttribute{
				Optional:    true,
				Computed:    true,
				Description: "Project description. Omitted keeps the stored value.",
				PlanModifiers: []planmodifier.String{
					UseStateUnlessChanged(),
				},
			},
			"base_domain": schema.StringAttribute{
				Optional:    true,
				Computed:    true,
				Description: "Base domain used for services in this project. Omitted keeps the stored value.",
				PlanModifiers: []planmodifier.String{
					UseStateUnlessChanged(),
				},
			},
			"deletion_policy": schema.StringAttribute{
				Optional:    true,
				Computed:    true,
				Default:     stringdefault.StaticString("error"),
				Description: "What destroy does. \"error\" (default) refuses because the public API has no project delete; \"abandon\" removes the resource from state and leaves the project in Deployer.",
				Validators: []validator.String{
					stringvalidator.OneOf("error", "abandon"),
				},
			},
			"archived": schema.BoolAttribute{
				Computed:    true,
				Description: "Whether the project is archived.",
			},
			"owner_id": schema.StringAttribute{
				Computed:    true,
				Description: "Owner user id.",
			},
			"services": schema.Int64Attribute{
				Computed:    true,
				Description: "Number of services in the project.",
			},
			"environments": schema.Int64Attribute{
				Computed:    true,
				Description: "Number of environments in the project.",
			},
			"members": schema.Int64Attribute{
				Computed:    true,
				Description: "Number of project members.",
			},
			"latest_release_id": schema.StringAttribute{
				Computed:    true,
				Description: "Id of the newest release, if any.",
			},
			"latest_release_status": schema.StringAttribute{
				Computed:    true,
				Description: "Status of the newest release, if any.",
			},
			"latest_release_created_at": schema.StringAttribute{
				Computed:    true,
				Description: "Creation instant of the newest release, if any.",
			},
			"created_at": schema.StringAttribute{
				Computed:    true,
				Description: "Creation instant.",
			},
			"updated_at": schema.StringAttribute{
				Computed:    true,
				Description: "Last update instant.",
			},
		},
	}
}

func (r *projectResource) Configure(_ context.Context, req resource.ConfigureRequest, resp *resource.ConfigureResponse) {
	if req.ProviderData == nil {
		return
	}
	data, ok := req.ProviderData.(*client.ProviderData)
	if !ok {
		resp.Diagnostics.AddError("Unexpected provider data", fmt.Sprintf("Expected *client.ProviderData, got %T", req.ProviderData))
		return
	}
	r.client = data.Client
}

func (r *projectResource) Create(ctx context.Context, req resource.CreateRequest, resp *resource.CreateResponse) {
	var plan projectModel
	resp.Diagnostics.Append(req.Plan.Get(ctx, &plan)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}

	body := map[string]any{"name": plan.Name.ValueString()}
	if !plan.Description.IsNull() && !plan.Description.IsUnknown() {
		body["description"] = plan.Description.ValueString()
	}
	if !plan.BaseDomain.IsNull() && !plan.BaseDomain.IsUnknown() {
		body["baseDomain"] = plan.BaseDomain.ValueString()
	}

	created, err := r.client.CreateProject(ctx, body)
	if err != nil {
		resp.Diagnostics.AddError("Could not create the Deployer project", err.Error())
		return
	}
	plan.ID = types.StringValue(created.ID)
	plan.Name = types.StringValue(created.Name)

	detail, err := r.client.GetProject(ctx, created.ID)
	if err != nil {
		resp.Diagnostics.Append(resp.State.Set(ctx, &plan)...)
		resp.Diagnostics.AddError("Project was created but could not be read back", err.Error())
		return
	}
	applyProject(&plan, detail.Project)
	resp.Diagnostics.Append(resp.State.Set(ctx, &plan)...)
}

func (r *projectResource) Read(ctx context.Context, req resource.ReadRequest, resp *resource.ReadResponse) {
	var state projectModel
	resp.Diagnostics.Append(req.State.Get(ctx, &state)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}
	if state.ID.IsNull() || state.ID.ValueString() == "" {
		resp.Diagnostics.AddError("Missing project id", "The project resource has no id in state.")
		return
	}

	detail, err := r.client.GetProject(ctx, state.ID.ValueString())
	if err != nil {
		if client.IsNotFound(err) {
			resp.State.RemoveResource(ctx)
			return
		}
		resp.Diagnostics.AddError("Could not read the Deployer project", err.Error())
		return
	}
	applyProject(&state, detail.Project)
	resp.Diagnostics.Append(resp.State.Set(ctx, &state)...)
}

func (r *projectResource) Update(ctx context.Context, req resource.UpdateRequest, resp *resource.UpdateResponse) {
	var plan, state projectModel
	resp.Diagnostics.Append(req.Plan.Get(ctx, &plan)...)
	resp.Diagnostics.Append(req.State.Get(ctx, &state)...)
	if resp.Diagnostics.HasError() {
		return
	}

	// deletion_policy is provider-local; a change to it needs no API write.
	if !plan.Name.Equal(state.Name) || !plan.Description.Equal(state.Description) || !plan.BaseDomain.Equal(state.BaseDomain) {
		resp.Diagnostics.AddError(
			"The public Deployer API has no project update operation",
			"Project name, description and base_domain are create-only in the public BFF contract. Import the project, or change it in Deployer and refresh; Terraform cannot update it. This provider will not silently ignore the change.",
		)
		return
	}

	plan.ID = state.ID
	plan.Archived = state.Archived
	plan.OwnerID = state.OwnerID
	plan.Services = state.Services
	plan.Environments = state.Environments
	plan.Members = state.Members
	plan.LatestReleaseID = state.LatestReleaseID
	plan.LatestReleaseStatus = state.LatestReleaseStatus
	plan.LatestReleaseCreatedAt = state.LatestReleaseCreatedAt
	plan.CreatedAt = state.CreatedAt
	plan.UpdatedAt = state.UpdatedAt
	resp.Diagnostics.Append(resp.State.Set(ctx, &plan)...)
}

func (r *projectResource) Delete(ctx context.Context, req resource.DeleteRequest, resp *resource.DeleteResponse) {
	var state projectModel
	resp.Diagnostics.Append(req.State.Get(ctx, &state)...)
	if resp.Diagnostics.HasError() {
		return
	}

	policy := "error"
	if !state.DeletionPolicy.IsNull() && !state.DeletionPolicy.IsUnknown() {
		policy = state.DeletionPolicy.ValueString()
	}
	if policy == "abandon" {
		resp.State.RemoveResource(ctx)
		return
	}
	resp.Diagnostics.AddError(
		"The public Deployer API has no project delete operation",
		"Set deletion_policy = \"abandon\" to remove this project from Terraform state without deleting it in Deployer, or remove the resource block and run terraform state rm. The provider will not claim a deletion that did not happen.",
	)
}

func (r *projectResource) ImportState(ctx context.Context, req resource.ImportStateRequest, resp *resource.ImportStateResponse) {
	resource.ImportStatePassthroughID(ctx, path.Root("id"), req, resp)
}

func applyProject(model *projectModel, project client.Project) {
	model.ID = types.StringValue(project.ID)
	model.Name = types.StringValue(project.Name)
	model.Description = tfutil.StringValue(project.Description)
	model.BaseDomain = tfutil.StringValue(project.BaseDomain)
	model.Archived = types.BoolValue(project.Archived)
	model.OwnerID = types.StringValue(project.OwnerID)
	model.Services = types.Int64Value(project.Services)
	model.Environments = types.Int64Value(project.Environments)
	model.Members = types.Int64Value(project.Members)
	if project.LatestRelease == nil {
		model.LatestReleaseID = types.StringNull()
		model.LatestReleaseStatus = types.StringNull()
		model.LatestReleaseCreatedAt = types.StringNull()
	} else {
		model.LatestReleaseID = types.StringValue(project.LatestRelease.ID)
		model.LatestReleaseStatus = types.StringValue(project.LatestRelease.Status)
		model.LatestReleaseCreatedAt = types.StringValue(project.LatestRelease.CreatedAt)
	}
	model.CreatedAt = types.StringValue(project.CreatedAt)
	model.UpdatedAt = types.StringValue(project.UpdatedAt)
}
