package resources

import (
	"context"
	"fmt"

	"github.com/hashicorp/terraform-plugin-framework/path"
	"github.com/hashicorp/terraform-plugin-framework/resource"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema/planmodifier"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema/stringplanmodifier"
	"github.com/hashicorp/terraform-plugin-framework/types"

	"github.com/deployer/terraform-provider/internal/client"
	"github.com/deployer/terraform-provider/internal/tfutil"
)

var (
	_ resource.Resource                = (*releaseResource)(nil)
	_ resource.ResourceWithConfigure   = (*releaseResource)(nil)
	_ resource.ResourceWithImportState = (*releaseResource)(nil)
)

// NewReleaseResource returns the deployer_release resource.
func NewReleaseResource() resource.Resource {
	return &releaseResource{}
}

type releaseResource struct {
	client *client.Client
}

type releaseModel struct {
	ID          types.String `tfsdk:"id"`
	ServiceID   types.String `tfsdk:"service_id"`
	Environment types.String `tfsdk:"environment_id"`
	Branch      types.String `tfsdk:"branch"`
	CommitSHA   types.String `tfsdk:"commit_sha"`
	Tag         types.String `tfsdk:"tag"`
	Status      types.String `tfsdk:"status"`
	Message     types.String `tfsdk:"message"`
	Summary     types.String `tfsdk:"summary"`
	DomainURL   types.String `tfsdk:"domain_url"`
	CreatedAt   types.String `tfsdk:"created_at"`
	FinishedAt  types.String `tfsdk:"finished_at"`
	InFlight    types.Bool   `tfsdk:"in_flight"`
	CanCancel   types.Bool   `tfsdk:"can_cancel"`
}

func (r *releaseResource) Metadata(_ context.Context, req resource.MetadataRequest, resp *resource.MetadataResponse) {
	resp.TypeName = req.ProviderTypeName + "_release"
}

func (r *releaseResource) Schema(_ context.Context, _ resource.SchemaRequest, resp *resource.SchemaResponse) {
	resp.Schema = schema.Schema{
		Description: "An imperative release trigger. Creating the resource starts a release; destroying it cancels the release when it is still in flight. Terraform does not wait for the release to settle and does not fail apply when the release fails — read status with the deployer_releases data source. Every trigger field replaces the resource, which starts a new release.",
		Attributes: map[string]schema.Attribute{
			"id": schema.StringAttribute{
				Computed:    true,
				Description: "Release id.",
				PlanModifiers: []planmodifier.String{
					stringplanmodifier.UseStateForUnknown(),
				},
			},
			"service_id": schema.StringAttribute{
				Required: true,
				PlanModifiers: []planmodifier.String{
					stringplanmodifier.RequiresReplace(),
				},
			},
			"environment_id": schema.StringAttribute{
				Optional:    true,
				Description: "Project environment id. Omitted releases to the runtime default (production, which may wait for approval).",
				PlanModifiers: []planmodifier.String{
					stringplanmodifier.RequiresReplace(),
				},
			},
			"branch": schema.StringAttribute{
				Optional: true,
				PlanModifiers: []planmodifier.String{
					stringplanmodifier.RequiresReplace(),
				},
			},
			"commit_sha": schema.StringAttribute{
				Optional: true,
				PlanModifiers: []planmodifier.String{
					stringplanmodifier.RequiresReplace(),
				},
			},
			"tag": schema.StringAttribute{
				Optional: true,
				PlanModifiers: []planmodifier.String{
					stringplanmodifier.RequiresReplace(),
				},
			},
			"status": schema.StringAttribute{
				Computed: true,
			},
			"message": schema.StringAttribute{
				Computed:    true,
				Description: "The trigger answer. Preserved across reads because the read shape has no message.",
			},
			"summary": schema.StringAttribute{
				Computed: true,
			},
			"domain_url": schema.StringAttribute{
				Computed: true,
			},
			"created_at": schema.StringAttribute{
				Computed: true,
			},
			"finished_at": schema.StringAttribute{
				Computed: true,
			},
			"in_flight": schema.BoolAttribute{
				Computed: true,
			},
			"can_cancel": schema.BoolAttribute{
				Computed: true,
			},
		},
	}
}

func (r *releaseResource) Configure(_ context.Context, req resource.ConfigureRequest, resp *resource.ConfigureResponse) {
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

func (r *releaseResource) Create(ctx context.Context, req resource.CreateRequest, resp *resource.CreateResponse) {
	var plan releaseModel
	resp.Diagnostics.Append(req.Plan.Get(ctx, &plan)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}

	body := map[string]any{"serviceId": plan.ServiceID.ValueString()}
	for key, value := range map[string]types.String{
		"environmentId": plan.Environment,
		"branch":        plan.Branch,
		"commitSha":     plan.CommitSHA,
		"tag":           plan.Tag,
	} {
		if value.IsNull() || value.IsUnknown() || value.ValueString() == "" {
			continue
		}
		body[key] = value.ValueString()
	}

	triggered, err := r.client.TriggerRelease(ctx, body)
	if err != nil {
		resp.Diagnostics.AddError("Could not trigger the Deployer release", err.Error())
		return
	}
	plan.ID = types.StringValue(triggered.ReleaseID)
	plan.Status = types.StringValue(triggered.Status)
	plan.Message = types.StringValue(triggered.Message)

	detail, err := r.client.GetRelease(ctx, triggered.ReleaseID)
	if err != nil {
		resp.Diagnostics.Append(resp.State.Set(ctx, &plan)...)
		resp.Diagnostics.AddError("Release was started but could not be read back", err.Error())
		return
	}
	r.applyRelease(&plan, detail)
	resp.Diagnostics.Append(resp.State.Set(ctx, &plan)...)
}

func (r *releaseResource) Read(ctx context.Context, req resource.ReadRequest, resp *resource.ReadResponse) {
	var state releaseModel
	resp.Diagnostics.Append(req.State.Get(ctx, &state)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}

	detail, err := r.client.GetRelease(ctx, state.ID.ValueString())
	if err != nil {
		if client.IsNotFound(err) {
			resp.State.RemoveResource(ctx)
			return
		}
		resp.Diagnostics.AddError("Could not read the Deployer release", err.Error())
		return
	}
	r.applyRelease(&state, detail)
	resp.Diagnostics.Append(resp.State.Set(ctx, &state)...)
}

func (r *releaseResource) Update(_ context.Context, _ resource.UpdateRequest, resp *resource.UpdateResponse) {
	resp.Diagnostics.AddError("Releases cannot be updated", "Every trigger field replaces the resource and starts a new release.")
}

func (r *releaseResource) Delete(ctx context.Context, req resource.DeleteRequest, resp *resource.DeleteResponse) {
	var state releaseModel
	resp.Diagnostics.Append(req.State.Get(ctx, &state)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}
	if state.ID.IsNull() || state.ID.ValueString() == "" {
		return
	}
	// The API answers 409 for a release that already settled; that is success
	// for destroy. Trying unconditionally also covers a stale in_flight state.
	_, err := r.client.CancelRelease(ctx, state.ID.ValueString(), map[string]any{"reason": "cancelled by Terraform destroy"})
	if err != nil && !client.IsNotFound(err) && !client.IsConflict(err) {
		resp.Diagnostics.AddError("Could not cancel the in-flight release", err.Error())
	}
}

func (r *releaseResource) ImportState(ctx context.Context, req resource.ImportStateRequest, resp *resource.ImportStateResponse) {
	resource.ImportStatePassthroughID(ctx, path.Root("id"), req, resp)
}

func (r *releaseResource) applyRelease(model *releaseModel, detail *client.ReleaseDetail) {
	release := detail.Release
	model.ID = types.StringValue(release.ID)
	model.ServiceID = types.StringValue(release.ServiceID)
	model.Branch = tfutil.StringValue(release.Branch)
	model.Status = types.StringValue(release.Status)
	model.Summary = tfutil.StringValue(release.Summary)
	model.DomainURL = tfutil.StringValue(release.DomainURL)
	model.CreatedAt = types.StringValue(release.CreatedAt)
	model.FinishedAt = tfutil.StringValue(release.FinishedAt)
	model.InFlight = types.BoolValue(release.InFlight)
	model.CanCancel = types.BoolValue(release.CanCancel)
}
