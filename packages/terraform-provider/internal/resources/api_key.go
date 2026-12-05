package resources

import (
	"context"
	"fmt"

	"github.com/hashicorp/terraform-plugin-framework-validators/int64validator"
	"github.com/hashicorp/terraform-plugin-framework/path"
	"github.com/hashicorp/terraform-plugin-framework/resource"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema/int64planmodifier"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema/planmodifier"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema/stringplanmodifier"
	"github.com/hashicorp/terraform-plugin-framework/schema/validator"
	"github.com/hashicorp/terraform-plugin-framework/types"

	"github.com/deployer/terraform-provider/internal/client"
	"github.com/deployer/terraform-provider/internal/tfutil"
)

var (
	_ resource.Resource                = (*apiKeyResource)(nil)
	_ resource.ResourceWithConfigure   = (*apiKeyResource)(nil)
	_ resource.ResourceWithImportState = (*apiKeyResource)(nil)
)

// NewAPIKeyResource returns the deployer_api_key resource.
func NewAPIKeyResource() resource.Resource {
	return &apiKeyResource{}
}

type apiKeyResource struct {
	client *client.Client
}

type apiKeyModel struct {
	ID            types.String `tfsdk:"id"`
	Name          types.String `tfsdk:"name"`
	Role          types.String `tfsdk:"role"`
	ExpiresInDays types.Int64  `tfsdk:"expires_in_days"`
	Key           types.String `tfsdk:"key"`
	Prefix        types.String `tfsdk:"prefix"`
	RoleLabel     types.String `tfsdk:"role_label"`
	State         types.String `tfsdk:"state"`
	Permissions   types.List   `tfsdk:"permissions"`
	ExpiresAt     types.String `tfsdk:"expires_at"`
	CreatedAt     types.String `tfsdk:"created_at"`
	LastUsedAt    types.String `tfsdk:"last_used_at"`
}

func (r *apiKeyResource) Metadata(_ context.Context, req resource.MetadataRequest, resp *resource.MetadataResponse) {
	resp.TypeName = req.ProviderTypeName + "_api_key"
}

func (r *apiKeyResource) Schema(_ context.Context, _ resource.SchemaRequest, resp *resource.SchemaResponse) {
	resp.Schema = schema.Schema{
		Description: "A Deployer API key (dk_…). The secret is returned exactly once and is stored in Terraform state; protect the state file. The API can mint and revoke a key but cannot update one, so every configurable field replaces the key.",
		Attributes: map[string]schema.Attribute{
			"id": schema.StringAttribute{
				Computed: true,
				PlanModifiers: []planmodifier.String{
					stringplanmodifier.UseStateForUnknown(),
				},
			},
			"name": schema.StringAttribute{
				Required: true,
				PlanModifiers: []planmodifier.String{
					stringplanmodifier.RequiresReplace(),
				},
			},
			"role": schema.StringAttribute{
				Required: true,
				PlanModifiers: []planmodifier.String{
					stringplanmodifier.RequiresReplace(),
				},
			},
			"expires_in_days": schema.Int64Attribute{
				Required: true,
				Validators: []validator.Int64{
					int64validator.Between(1, 365),
				},
				PlanModifiers: []planmodifier.Int64{
					int64planmodifier.RequiresReplace(),
				},
			},
			"key": schema.StringAttribute{
				Computed:    true,
				Sensitive:   true,
				Description: "The secret key. Returned once by the API and never read back.",
				PlanModifiers: []planmodifier.String{
					stringplanmodifier.UseStateForUnknown(),
				},
			},
			"prefix": schema.StringAttribute{
				Computed: true,
			},
			"role_label": schema.StringAttribute{
				Computed: true,
			},
			"state": schema.StringAttribute{
				Computed:    true,
				Description: "active, expired or disabled.",
			},
			"permissions": schema.ListAttribute{
				ElementType: types.StringType,
				Computed:    true,
			},
			"expires_at": schema.StringAttribute{
				Computed: true,
			},
			"created_at": schema.StringAttribute{
				Computed: true,
			},
			"last_used_at": schema.StringAttribute{
				Computed: true,
			},
		},
	}
}

func (r *apiKeyResource) Configure(_ context.Context, req resource.ConfigureRequest, resp *resource.ConfigureResponse) {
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

func (r *apiKeyResource) Create(ctx context.Context, req resource.CreateRequest, resp *resource.CreateResponse) {
	var plan apiKeyModel
	resp.Diagnostics.Append(req.Plan.Get(ctx, &plan)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}

	minted, err := r.client.CreateAPIKey(ctx, map[string]any{
		"name":          plan.Name.ValueString(),
		"role":          plan.Role.ValueString(),
		"expiresInDays": plan.ExpiresInDays.ValueInt64(),
	})
	if err != nil {
		resp.Diagnostics.AddError("Could not mint the Deployer API key", err.Error())
		return
	}
	plan.ID = types.StringValue(minted.APIKey.ID)
	plan.Key = types.StringValue(minted.Key)
	r.applyKey(ctx, &plan, &minted.APIKey)
	resp.Diagnostics.Append(resp.State.Set(ctx, &plan)...)
}

func (r *apiKeyResource) Read(ctx context.Context, req resource.ReadRequest, resp *resource.ReadResponse) {
	var state apiKeyModel
	resp.Diagnostics.Append(req.State.Get(ctx, &state)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}

	keys, err := r.client.ListAPIKeys(ctx)
	if err != nil {
		resp.Diagnostics.AddError("Could not list Deployer API keys", err.Error())
		return
	}
	for i := range keys.Items {
		if keys.Items[i].ID == state.ID.ValueString() {
			// The secret is write-only; keep the value Terraform already has.
			r.applyKey(ctx, &state, &keys.Items[i])
			resp.Diagnostics.Append(resp.State.Set(ctx, &state)...)
			return
		}
	}
	resp.State.RemoveResource(ctx)
}

func (r *apiKeyResource) Update(_ context.Context, _ resource.UpdateRequest, resp *resource.UpdateResponse) {
	resp.Diagnostics.AddError("API keys cannot be updated", "Every configurable field replaces the key.")
}

func (r *apiKeyResource) Delete(ctx context.Context, req resource.DeleteRequest, resp *resource.DeleteResponse) {
	var state apiKeyModel
	resp.Diagnostics.Append(req.State.Get(ctx, &state)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}
	if err := r.client.RevokeAPIKey(ctx, state.ID.ValueString()); err != nil {
		if client.IsNotFound(err) {
			return
		}
		resp.Diagnostics.AddError("Could not revoke the Deployer API key", err.Error())
	}
}

func (r *apiKeyResource) ImportState(ctx context.Context, req resource.ImportStateRequest, resp *resource.ImportStateResponse) {
	resource.ImportStatePassthroughID(ctx, path.Root("id"), req, resp)
}

func (r *apiKeyResource) applyKey(ctx context.Context, model *apiKeyModel, key *client.APIKey) {
	model.Name = types.StringValue(key.Name)
	model.Role = types.StringValue(key.Role)
	model.RoleLabel = types.StringValue(key.RoleLabel)
	model.Prefix = tfutil.StringValue(key.Prefix)
	model.State = types.StringValue(key.State)
	model.ExpiresAt = tfutil.StringValue(key.ExpiresAt)
	model.CreatedAt = types.StringValue(key.CreatedAt)
	model.LastUsedAt = tfutil.StringValue(key.LastUsedAt)
	if permissions, diags := tfutil.StringList(ctx, key.Permissions); !diags.HasError() {
		model.Permissions = permissions
	}
}
