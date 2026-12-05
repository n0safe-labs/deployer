package resources

import (
	"context"
	"fmt"
	"strings"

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
	_ resource.Resource                = (*serviceVariableResource)(nil)
	_ resource.ResourceWithConfigure   = (*serviceVariableResource)(nil)
	_ resource.ResourceWithImportState = (*serviceVariableResource)(nil)
)

// NewServiceVariableResource returns the deployer_service_variable resource.
func NewServiceVariableResource() resource.Resource {
	return &serviceVariableResource{}
}

type serviceVariableResource struct {
	client *client.Client
}

type serviceVariableModel struct {
	ID            types.String `tfsdk:"id"`
	ServiceID     types.String `tfsdk:"service_id"`
	EnvironmentID types.String `tfsdk:"environment_id"`
	Key           types.String `tfsdk:"key"`
	Value         types.String `tfsdk:"value"`
	IsSecret      types.Bool   `tfsdk:"is_secret"`
	Description   types.String `tfsdk:"description"`
	Masked        types.String `tfsdk:"masked"`
	HasValue      types.Bool   `tfsdk:"has_value"`
}

func (r *serviceVariableResource) Metadata(_ context.Context, req resource.MetadataRequest, resp *resource.MetadataResponse) {
	resp.TypeName = req.ProviderTypeName + "_service_variable"
}

func (r *serviceVariableResource) Schema(_ context.Context, _ resource.SchemaRequest, resp *resource.SchemaResponse) {
	resp.Schema = schema.Schema{
		Description: "One environment variable scoped to a service and a project environment. A secret value is write-only: the API never returns it, so the provider keeps the configured value in state and never prints it.",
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
			"environment_id": schema.StringAttribute{
				Required: true,
				PlanModifiers: []planmodifier.String{
					stringplanmodifier.RequiresReplace(),
				},
			},
			"key": schema.StringAttribute{
				Required:    true,
				Description: "Variable name.",
			},
			"value": schema.StringAttribute{
				Optional:    true,
				Sensitive:   true,
				Description: "Value. Omitted keeps the stored value on update; a value is required on create (the API accepts an empty string).",
			},
			"is_secret": schema.BoolAttribute{
				Optional:    true,
				Computed:    true,
				Description: "When true the API never returns the value, and this provider keeps it write-only.",
				PlanModifiers: []planmodifier.Bool{
					UseStateUnlessChangedBool(),
				},
			},
			"description": schema.StringAttribute{
				Optional: true,
				Computed: true,
				PlanModifiers: []planmodifier.String{
					UseStateUnlessChanged(),
				},
			},
			"masked": schema.StringAttribute{
				Computed:    true,
				Description: "The safe display form the API returns.",
			},
			"has_value": schema.BoolAttribute{
				Computed: true,
			},
		},
	}
}

func (r *serviceVariableResource) Configure(_ context.Context, req resource.ConfigureRequest, resp *resource.ConfigureResponse) {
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

func (r *serviceVariableResource) Create(ctx context.Context, req resource.CreateRequest, resp *resource.CreateResponse) {
	var plan serviceVariableModel
	resp.Diagnostics.Append(req.Plan.Get(ctx, &plan)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}

	isSecret := false
	if !plan.IsSecret.IsNull() && !plan.IsSecret.IsUnknown() {
		isSecret = plan.IsSecret.ValueBool()
	}
	body := map[string]any{
		"key":      plan.Key.ValueString(),
		"value":    stringOrEmpty(plan.Value),
		"isSecret": isSecret,
	}
	if !plan.Description.IsNull() && !plan.Description.IsUnknown() {
		body["description"] = plan.Description.ValueString()
	}

	if _, err := r.client.CreateServiceVariable(ctx, plan.ServiceID.ValueString(), plan.EnvironmentID.ValueString(), body); err != nil {
		resp.Diagnostics.AddError("Could not create the service variable", err.Error())
		return
	}

	variable, err := r.findVariable(ctx, plan.ServiceID.ValueString(), plan.EnvironmentID.ValueString(), "", plan.Key.ValueString())
	if err != nil {
		resp.Diagnostics.AddError("Variable was created but could not be read back", err.Error())
		return
	}
	r.applyVariable(&plan, variable)
	resp.Diagnostics.Append(resp.State.Set(ctx, &plan)...)
}

func (r *serviceVariableResource) Read(ctx context.Context, req resource.ReadRequest, resp *resource.ReadResponse) {
	var state serviceVariableModel
	resp.Diagnostics.Append(req.State.Get(ctx, &state)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}

	variable, err := r.findVariable(ctx, state.ServiceID.ValueString(), state.EnvironmentID.ValueString(), state.ID.ValueString(), state.Key.ValueString())
	if err != nil {
		if client.IsNotFound(err) {
			resp.State.RemoveResource(ctx)
			return
		}
		resp.Diagnostics.AddError("Could not read the service variable", err.Error())
		return
	}
	if variable == nil {
		resp.State.RemoveResource(ctx)
		return
	}
	r.applyVariable(&state, variable)
	resp.Diagnostics.Append(resp.State.Set(ctx, &state)...)
}

func (r *serviceVariableResource) Update(ctx context.Context, req resource.UpdateRequest, resp *resource.UpdateResponse) {
	var plan, state serviceVariableModel
	resp.Diagnostics.Append(req.Plan.Get(ctx, &plan)...)
	resp.Diagnostics.Append(req.State.Get(ctx, &state)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}

	body := map[string]any{}
	if !plan.Key.Equal(state.Key) {
		body["key"] = plan.Key.ValueString()
	}
	if !plan.Value.Equal(state.Value) {
		body["value"] = stringOrEmpty(plan.Value)
	}
	if !plan.IsSecret.Equal(state.IsSecret) {
		body["isSecret"] = plan.IsSecret.ValueBool()
	}
	if !plan.Description.Equal(state.Description) {
		body["description"] = nullableString(plan.Description)
	}
	if len(body) > 0 {
		if _, err := r.client.UpdateServiceVariable(ctx, state.ServiceID.ValueString(), state.EnvironmentID.ValueString(), state.ID.ValueString(), body); err != nil {
			resp.Diagnostics.AddError("Could not update the service variable", err.Error())
			return
		}
	}

	variable, err := r.findVariable(ctx, state.ServiceID.ValueString(), state.EnvironmentID.ValueString(), state.ID.ValueString(), plan.Key.ValueString())
	if err != nil {
		resp.Diagnostics.AddError("Variable was updated but could not be read back", err.Error())
		return
	}
	if variable == nil {
		resp.Diagnostics.AddError("Variable was updated but the API no longer returns it", "The variable is missing from the service's variable list.")
		return
	}
	r.applyVariable(&plan, variable)
	resp.Diagnostics.Append(resp.State.Set(ctx, &plan)...)
}

func (r *serviceVariableResource) Delete(ctx context.Context, req resource.DeleteRequest, resp *resource.DeleteResponse) {
	var state serviceVariableModel
	resp.Diagnostics.Append(req.State.Get(ctx, &state)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}
	if _, err := r.client.DeleteServiceVariable(ctx, state.ServiceID.ValueString(), state.EnvironmentID.ValueString(), state.ID.ValueString()); err != nil {
		if client.IsNotFound(err) {
			return
		}
		resp.Diagnostics.AddError("Could not delete the service variable", err.Error())
	}
}

// ImportState accepts service_id/environment_id/variable_id.
func (r *serviceVariableResource) ImportState(ctx context.Context, req resource.ImportStateRequest, resp *resource.ImportStateResponse) {
	parts := strings.Split(req.ID, "/")
	if len(parts) != 3 || parts[0] == "" || parts[1] == "" || parts[2] == "" {
		resp.Diagnostics.AddError(
			"Invalid import id",
			"Use service_id/environment_id/variable_id, for example 6c1e…/f2a9…/91bd….",
		)
		return
	}
	resp.Diagnostics.Append(resp.State.SetAttribute(ctx, path.Root("service_id"), parts[0])...)
	resp.Diagnostics.Append(resp.State.SetAttribute(ctx, path.Root("environment_id"), parts[1])...)
	resp.Diagnostics.Append(resp.State.SetAttribute(ctx, path.Root("id"), parts[2])...)
}

// findVariable reads the service's variable page and matches by id when known,
// otherwise by key. A service endpoint returns project-level rows too, so the
// match also requires the row's serviceId to be this service.
func (r *serviceVariableResource) findVariable(ctx context.Context, serviceID, environmentID, variableID, key string) (*client.Variable, error) {
	view, err := r.client.ListServiceVariables(ctx, serviceID, environmentID)
	if err != nil {
		return nil, err
	}
	for i := range view.Variables {
		variable := &view.Variables[i]
		if variableID != "" && variable.ID == variableID {
			return variable, nil
		}
		if variableID == "" && variable.Key == key && variable.ServiceID != nil && *variable.ServiceID == serviceID {
			return variable, nil
		}
	}
	return nil, nil
}

func (r *serviceVariableResource) applyVariable(model *serviceVariableModel, variable *client.Variable) {
	model.ID = types.StringValue(variable.ID)
	model.Key = types.StringValue(variable.Key)
	model.IsSecret = types.BoolValue(variable.IsSecret)
	model.Description = tfutil.StringValue(variable.Description)
	model.Masked = types.StringValue(variable.Masked)
	model.HasValue = types.BoolValue(variable.HasValue)

	if variable.IsSecret {
		// Write-only: the API returns null. Preserve whatever Terraform already
		// has (the configured value or the value carried by the plan).
		return
	}
	model.Value = tfutil.StringValue(variable.Value)
}
