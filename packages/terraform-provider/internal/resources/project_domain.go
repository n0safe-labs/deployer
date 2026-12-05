package resources

import (
	"context"
	"fmt"
	"strings"

	"github.com/hashicorp/terraform-plugin-framework-validators/stringvalidator"
	"github.com/hashicorp/terraform-plugin-framework/path"
	"github.com/hashicorp/terraform-plugin-framework/resource"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema/booldefault"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema/boolplanmodifier"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema/planmodifier"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema/stringplanmodifier"
	"github.com/hashicorp/terraform-plugin-framework/schema/validator"
	"github.com/hashicorp/terraform-plugin-framework/types"

	"github.com/deployer/terraform-provider/internal/client"
	"github.com/deployer/terraform-provider/internal/tfutil"
)

var (
	_ resource.Resource                = (*projectDomainResource)(nil)
	_ resource.ResourceWithConfigure   = (*projectDomainResource)(nil)
	_ resource.ResourceWithImportState = (*projectDomainResource)(nil)
)

// NewProjectDomainResource returns the deployer_project_domain resource.
func NewProjectDomainResource() resource.Resource {
	return &projectDomainResource{}
}

type projectDomainResource struct {
	client *client.Client
}

type projectDomainModel struct {
	ID                 types.String `tfsdk:"id"`
	ProjectID          types.String `tfsdk:"project_id"`
	Domain             types.String `tfsdk:"domain"`
	VerificationMethod types.String `tfsdk:"verification_method"`
	IsPrimary          types.Bool   `tfsdk:"is_primary"`
	VerifyOnCreate     types.Bool   `tfsdk:"verify_on_create"`
	Verification       types.String `tfsdk:"verification"`
	VerificationToken  types.String `tfsdk:"verification_token"`
	AllowedSubdomains  types.List   `tfsdk:"allowed_subdomains"`
	VerifiedAt         types.String `tfsdk:"verified_at"`
	LastCheckedAt      types.String `tfsdk:"last_checked_at"`
	RecordName         types.String `tfsdk:"record_name"`
	RecordValue        types.String `tfsdk:"record_value"`
	Instructions       types.String `tfsdk:"instructions"`
}

func (r *projectDomainResource) Metadata(_ context.Context, req resource.MetadataRequest, resp *resource.MetadataResponse) {
	resp.TypeName = req.ProviderTypeName + "_project_domain"
}

func (r *projectDomainResource) Schema(_ context.Context, _ resource.SchemaRequest, resp *resource.SchemaResponse) {
	resp.Schema = schema.Schema{
		Description: "A domain owned by a project. The public API can add, verify and remove a domain but cannot update one, so domain, verification_method and is_primary replace the resource when changed.",
		Attributes: map[string]schema.Attribute{
			"id": schema.StringAttribute{
				Computed: true,
				PlanModifiers: []planmodifier.String{
					stringplanmodifier.UseStateForUnknown(),
				},
			},
			"project_id": schema.StringAttribute{
				Required: true,
				PlanModifiers: []planmodifier.String{
					stringplanmodifier.RequiresReplace(),
				},
			},
			"domain": schema.StringAttribute{
				Required: true,
				PlanModifiers: []planmodifier.String{
					stringplanmodifier.RequiresReplace(),
				},
			},
			"verification_method": schema.StringAttribute{
				Optional:    true,
				Computed:    true,
				Description: "txt_record or cname_record. The API defaults to txt_record when omitted.",
				Validators: []validator.String{
					stringvalidator.OneOf("txt_record", "cname_record"),
				},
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
			"verify_on_create": schema.BoolAttribute{
				Optional:    true,
				Computed:    true,
				Description: "Call the verify endpoint after adding the domain. DNS may not have propagated yet, so a false answer is returned as the verification status rather than as an error.",
				Default:     booldefault.StaticBool(false),
			},
			"verification": schema.StringAttribute{
				Computed:    true,
				Description: "pending, verified or failed.",
			},
			"verification_token": schema.StringAttribute{
				Computed:    true,
				Description: "The token to publish in DNS.",
			},
			"allowed_subdomains": schema.ListAttribute{
				ElementType: types.StringType,
				Computed:    true,
			},
			"verified_at": schema.StringAttribute{
				Computed: true,
			},
			"last_checked_at": schema.StringAttribute{
				Computed: true,
			},
			"record_name": schema.StringAttribute{
				Computed:    true,
				Description: "DNS record name from the add-domain answer. Not re-read from the API.",
			},
			"record_value": schema.StringAttribute{
				Computed:    true,
				Description: "DNS record value from the add-domain answer. Not re-read from the API.",
			},
			"instructions": schema.StringAttribute{
				Computed:    true,
				Description: "Operator instructions from the add-domain answer. Not re-read from the API.",
			},
		},
	}
}

func (r *projectDomainResource) Configure(_ context.Context, req resource.ConfigureRequest, resp *resource.ConfigureResponse) {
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

func (r *projectDomainResource) Create(ctx context.Context, req resource.CreateRequest, resp *resource.CreateResponse) {
	var plan projectDomainModel
	resp.Diagnostics.Append(req.Plan.Get(ctx, &plan)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}

	method := "txt_record"
	if !plan.VerificationMethod.IsNull() && !plan.VerificationMethod.IsUnknown() {
		method = plan.VerificationMethod.ValueString()
	}
	primary := false
	if !plan.IsPrimary.IsNull() && !plan.IsPrimary.IsUnknown() {
		primary = plan.IsPrimary.ValueBool()
	}
	body := map[string]any{
		"domain":             plan.Domain.ValueString(),
		"verificationMethod": method,
		"isPrimary":          primary,
	}
	added, err := r.client.AddProjectDomain(ctx, plan.ProjectID.ValueString(), body)
	if err != nil {
		resp.Diagnostics.AddError("Could not add the project domain", err.Error())
		return
	}
	plan.ID = types.StringValue(added.ID)
	plan.RecordName = types.StringValue(added.RecordName)
	plan.RecordValue = types.StringValue(added.RecordValue)
	plan.Instructions = types.StringValue(added.Instructions)

	if plan.VerifyOnCreate.ValueBool() {
		if _, err := r.client.VerifyProjectDomain(ctx, plan.ProjectID.ValueString(), added.ID); err != nil {
			resp.Diagnostics.AddWarning(
				"Domain was added but the verification call failed",
				"The domain exists and is in Terraform state. "+err.Error(),
			)
		}
	}

	if err := r.readDomain(ctx, &plan); err != nil {
		resp.Diagnostics.Append(resp.State.Set(ctx, &plan)...)
		resp.Diagnostics.AddError("Domain was added but could not be read back", err.Error())
		return
	}
	resp.Diagnostics.Append(resp.State.Set(ctx, &plan)...)
}

func (r *projectDomainResource) Read(ctx context.Context, req resource.ReadRequest, resp *resource.ReadResponse) {
	var state projectDomainModel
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
		resp.Diagnostics.AddError("Could not read the project domain", err.Error())
		return
	}
	resp.Diagnostics.Append(resp.State.Set(ctx, &state)...)
}

func (r *projectDomainResource) Update(ctx context.Context, req resource.UpdateRequest, resp *resource.UpdateResponse) {
	var plan, state projectDomainModel
	resp.Diagnostics.Append(req.Plan.Get(ctx, &plan)...)
	resp.Diagnostics.Append(req.State.Get(ctx, &state)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}
	if !plan.VerifyOnCreate.Equal(state.VerifyOnCreate) && plan.VerifyOnCreate.ValueBool() {
		if _, err := r.client.VerifyProjectDomain(ctx, state.ProjectID.ValueString(), state.ID.ValueString()); err != nil {
			resp.Diagnostics.AddError("Could not verify the project domain", err.Error())
			return
		}
	}
	if err := r.readDomain(ctx, &plan); err != nil {
		resp.Diagnostics.AddError("Domain was updated but could not be read back", err.Error())
		return
	}
	resp.Diagnostics.Append(resp.State.Set(ctx, &plan)...)
}

func (r *projectDomainResource) Delete(ctx context.Context, req resource.DeleteRequest, resp *resource.DeleteResponse) {
	var state projectDomainModel
	resp.Diagnostics.Append(req.State.Get(ctx, &state)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}
	if _, err := r.client.RemoveProjectDomain(ctx, state.ProjectID.ValueString(), state.ID.ValueString()); err != nil {
		if client.IsNotFound(err) {
			return
		}
		resp.Diagnostics.AddError("Could not remove the project domain", err.Error())
	}
}

func (r *projectDomainResource) ImportState(ctx context.Context, req resource.ImportStateRequest, resp *resource.ImportStateResponse) {
	parts := strings.SplitN(req.ID, "/", 2)
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		resp.Diagnostics.AddError("Invalid import id", "Use project_id/domain_id.")
		return
	}
	resp.Diagnostics.Append(resp.State.SetAttribute(ctx, path.Root("project_id"), parts[0])...)
	resp.Diagnostics.Append(resp.State.SetAttribute(ctx, path.Root("id"), parts[1])...)
}

func (r *projectDomainResource) readDomain(ctx context.Context, model *projectDomainModel) error {
	detail, err := r.client.GetProject(ctx, model.ProjectID.ValueString())
	if err != nil {
		return err
	}
	if notChecked(detail.NotChecked, "domains") {
		return fmt.Errorf("the project detail did not check domains; refusing to treat the domain as absent")
	}
	for _, domain := range detail.Domains {
		if domain.ID != model.ID.ValueString() {
			continue
		}
		model.Domain = types.StringValue(domain.Domain)
		model.VerificationMethod = types.StringValue(domain.VerificationMethod)
		model.IsPrimary = types.BoolValue(domain.Primary)
		model.Verification = types.StringValue(domain.Verification)
		model.VerificationToken = types.StringValue(domain.VerificationToken)
		model.VerifiedAt = tfutil.StringValue(domain.VerifiedAt)
		model.LastCheckedAt = tfutil.StringValue(domain.LastCheckedAt)
		allowed, diags := tfutil.StringList(ctx, domain.AllowedSubdomains)
		if !diags.HasError() {
			model.AllowedSubdomains = allowed
		}
		return nil
	}
	return &client.APIError{Status: 404, Code: "NOT_FOUND", Message: "The project no longer returns the domain."}
}
