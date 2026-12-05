package resources

import (
	"context"
	"fmt"
	"strings"

	"github.com/hashicorp/terraform-plugin-framework/path"
	"github.com/hashicorp/terraform-plugin-framework/resource"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema/boolplanmodifier"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema/planmodifier"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema/stringplanmodifier"
	"github.com/hashicorp/terraform-plugin-framework/types"

	"github.com/deployer/terraform-provider/internal/client"
	"github.com/deployer/terraform-provider/internal/tfutil"
)

var (
	_ resource.Resource                = (*serviceDomainResource)(nil)
	_ resource.ResourceWithConfigure   = (*serviceDomainResource)(nil)
	_ resource.ResourceWithImportState = (*serviceDomainResource)(nil)
)

// NewServiceDomainResource returns the deployer_service_domain resource.
func NewServiceDomainResource() resource.Resource {
	return &serviceDomainResource{}
}

type serviceDomainResource struct {
	client *client.Client
}

type serviceDomainModel struct {
	ID              types.String `tfsdk:"id"`
	ServiceID       types.String `tfsdk:"service_id"`
	ProjectDomainID types.String `tfsdk:"project_domain_id"`
	Subdomain       types.String `tfsdk:"subdomain"`
	BasePath        types.String `tfsdk:"base_path"`
	IsPrimary       types.Bool   `tfsdk:"is_primary"`
	URL             types.String `tfsdk:"url"`
	Warning         types.String `tfsdk:"warning"`
	SSLEnabled      types.Bool   `tfsdk:"ssl_enabled"`
}

func (r *serviceDomainResource) Metadata(_ context.Context, req resource.MetadataRequest, resp *resource.MetadataResponse) {
	resp.TypeName = req.ProviderTypeName + "_service_domain"
}

func (r *serviceDomainResource) Schema(_ context.Context, _ resource.SchemaRequest, resp *resource.SchemaResponse) {
	resp.Schema = schema.Schema{
		Description: "A mapping of a verified project domain to a service. The public API can attach and detach a mapping but cannot update one, so every configurable field replaces the resource when changed.",
		Attributes: map[string]schema.Attribute{
			"id": schema.StringAttribute{
				Computed: true,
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
			"project_domain_id": schema.StringAttribute{
				Required: true,
				PlanModifiers: []planmodifier.String{
					stringplanmodifier.RequiresReplace(),
				},
			},
			"subdomain": schema.StringAttribute{
				Optional: true,
				Computed: true,
				PlanModifiers: []planmodifier.String{
					UseStateUnlessChanged(),
					stringplanmodifier.RequiresReplace(),
				},
			},
			"base_path": schema.StringAttribute{
				Optional: true,
				Computed: true,
				PlanModifiers: []planmodifier.String{
					UseStateUnlessChanged(),
					stringplanmodifier.RequiresReplace(),
				},
			},
			"is_primary": schema.BoolAttribute{
				Optional: true,
				Computed: true,
				PlanModifiers: []planmodifier.Bool{
					UseStateUnlessChangedBool(),
					boolplanmodifier.RequiresReplace(),
				},
			},
			"url": schema.StringAttribute{
				Computed: true,
			},
			"warning": schema.StringAttribute{
				Computed:    true,
				Description: "Set when another service already answers on the same address; only available from the attach answer.",
			},
			"ssl_enabled": schema.BoolAttribute{
				Computed: true,
			},
		},
	}
}

func (r *serviceDomainResource) Configure(_ context.Context, req resource.ConfigureRequest, resp *resource.ConfigureResponse) {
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

func (r *serviceDomainResource) Create(ctx context.Context, req resource.CreateRequest, resp *resource.CreateResponse) {
	var plan serviceDomainModel
	resp.Diagnostics.Append(req.Plan.Get(ctx, &plan)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}

	primary := false
	if !plan.IsPrimary.IsNull() && !plan.IsPrimary.IsUnknown() {
		primary = plan.IsPrimary.ValueBool()
	}
	body := map[string]any{
		"projectDomainId": plan.ProjectDomainID.ValueString(),
		"subdomain":       nullableString(plan.Subdomain),
		"basePath":        nullableString(plan.BasePath),
		"isPrimary":       primary,
	}
	attached, err := r.client.AttachServiceDomain(ctx, plan.ServiceID.ValueString(), body)
	if err != nil {
		resp.Diagnostics.AddError("Could not attach the service domain", err.Error())
		return
	}
	plan.ID = types.StringValue(attached.ID)
	plan.URL = types.StringValue(attached.URL)
	plan.Warning = tfutil.StringValue(attached.Warning)

	if err := r.readDomain(ctx, &plan); err != nil {
		resp.Diagnostics.Append(resp.State.Set(ctx, &plan)...)
		resp.Diagnostics.AddError("Domain was attached but could not be read back", err.Error())
		return
	}
	resp.Diagnostics.Append(resp.State.Set(ctx, &plan)...)
}

func (r *serviceDomainResource) Read(ctx context.Context, req resource.ReadRequest, resp *resource.ReadResponse) {
	var state serviceDomainModel
	resp.Diagnostics.Append(req.State.Get(ctx, &state)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}
	if err := r.readDomain(ctx, &state); err != nil {
		if client.IsNotFound(err) {
			resp.State.RemoveResource(ctx)
			return
		}
		resp.Diagnostics.AddError("Could not read the service domain", err.Error())
		return
	}
	resp.Diagnostics.Append(resp.State.Set(ctx, &state)...)
}

func (r *serviceDomainResource) Update(_ context.Context, _ resource.UpdateRequest, resp *resource.UpdateResponse) {
	// Every configurable attribute is RequiresReplace; this method is only
	// reachable if a future field is added without a plan modifier.
	resp.Diagnostics.AddError("Service domains cannot be updated", "Change a mapping by replacing it.")
}

func (r *serviceDomainResource) Delete(ctx context.Context, req resource.DeleteRequest, resp *resource.DeleteResponse) {
	var state serviceDomainModel
	resp.Diagnostics.Append(req.State.Get(ctx, &state)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}
	if _, err := r.client.DetachServiceDomain(ctx, state.ServiceID.ValueString(), state.ID.ValueString()); err != nil {
		if client.IsNotFound(err) {
			return
		}
		resp.Diagnostics.AddError("Could not detach the service domain", err.Error())
	}
}

func (r *serviceDomainResource) ImportState(ctx context.Context, req resource.ImportStateRequest, resp *resource.ImportStateResponse) {
	parts := strings.SplitN(req.ID, "/", 2)
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		resp.Diagnostics.AddError("Invalid import id", "Use service_id/mapping_id.")
		return
	}
	resp.Diagnostics.Append(resp.State.SetAttribute(ctx, path.Root("service_id"), parts[0])...)
	resp.Diagnostics.Append(resp.State.SetAttribute(ctx, path.Root("id"), parts[1])...)
}

func (r *serviceDomainResource) readDomain(ctx context.Context, model *serviceDomainModel) error {
	detail, err := r.client.GetService(ctx, model.ServiceID.ValueString())
	if err != nil {
		return err
	}
	if notChecked(detail.NotChecked, "domains") {
		return fmt.Errorf("the service detail did not check domains; refusing to treat the mapping as absent")
	}
	for _, domain := range detail.Domains {
		if domain.ID != model.ID.ValueString() {
			continue
		}
		model.ProjectDomainID = types.StringValue(domain.ProjectDomainID)
		model.Subdomain = tfutil.StringValue(domain.Subdomain)
		model.BasePath = tfutil.StringValue(domain.BasePath)
		model.IsPrimary = types.BoolValue(domain.Primary)
		model.URL = types.StringValue(domain.URL)
		model.SSLEnabled = types.BoolValue(domain.SSLEnabled)
		return nil
	}
	return &client.APIError{Status: 404, Code: "NOT_FOUND", Message: "The service no longer returns the domain mapping."}
}
