package resources

import (
	"context"
	"fmt"
	"strings"

	"github.com/hashicorp/terraform-plugin-framework-validators/stringvalidator"
	"github.com/hashicorp/terraform-plugin-framework/path"
	"github.com/hashicorp/terraform-plugin-framework/resource"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema/planmodifier"
	"github.com/hashicorp/terraform-plugin-framework/resource/schema/stringplanmodifier"
	"github.com/hashicorp/terraform-plugin-framework/schema/validator"
	"github.com/hashicorp/terraform-plugin-framework/types"

	"github.com/deployer/terraform-provider/internal/client"
	"github.com/deployer/terraform-provider/internal/tfutil"
)

var (
	_ resource.Resource                = (*serviceResource)(nil)
	_ resource.ResourceWithConfigure   = (*serviceResource)(nil)
	_ resource.ResourceWithImportState = (*serviceResource)(nil)
)

// NewServiceResource returns the deployer_service resource.
func NewServiceResource() resource.Resource {
	return &serviceResource{}
}

type serviceResource struct {
	client *client.Client
}

type serviceModel struct {
	ID              types.String `tfsdk:"id"`
	ProjectID       types.String `tfsdk:"project_id"`
	GroupID         types.String `tfsdk:"group_id"`
	Name            types.String `tfsdk:"name"`
	Description     types.String `tfsdk:"description"`
	Source          types.String `tfsdk:"source"`
	RepositoryURL   types.String `tfsdk:"repository_url"`
	ProviderAppID   types.String `tfsdk:"provider_app_id"`
	Branch          types.String `tfsdk:"branch"`
	DockerfilePath  types.String `tfsdk:"dockerfile_path"`
	Image           types.String `tfsdk:"image"`
	Port            types.Int64  `tfsdk:"port"`
	HealthCheckPath types.String `tfsdk:"health_check_path"`
	Kind            types.String `tfsdk:"kind"`
	StartCommand    types.String `tfsdk:"start_command"`
	MemoryLimit     types.String `tfsdk:"memory_limit"`
	CPULimit        types.String `tfsdk:"cpu_limit"`
	RestartPolicy   types.String `tfsdk:"restart_policy"`
	Builder         types.String `tfsdk:"builder"`
	ComposeFile     types.String `tfsdk:"compose_file"`
	ComposeProfiles types.List   `tfsdk:"compose_profiles"`
	BuildCommand    types.String `tfsdk:"build_command"`
	OutputDir       types.String `tfsdk:"output_dir"`
	IndexFile       types.String `tfsdk:"index_file"`
	ErrorPage       types.String `tfsdk:"error_page"`
	BuildImage      types.String `tfsdk:"build_image"`
	SPAFallback     types.Bool   `tfsdk:"spa_fallback"`
	TrailingSlash   types.String `tfsdk:"trailing_slash"`
	CleanURLs       types.Bool   `tfsdk:"clean_urls"`
	Active          types.Bool   `tfsdk:"active"`
	Replicas        types.Int64  `tfsdk:"replicas"`
	ProviderID      types.String `tfsdk:"provider_id"`
	CreatedAt       types.String `tfsdk:"created_at"`
	UpdatedAt       types.String `tfsdk:"updated_at"`
}

func (r *serviceResource) Metadata(_ context.Context, req resource.MetadataRequest, resp *resource.MetadataResponse) {
	resp.TypeName = req.ProviderTypeName + "_service"
}

func (r *serviceResource) Schema(_ context.Context, _ resource.SchemaRequest, resp *resource.SchemaResponse) {
	resp.Schema = schema.Schema{
		Description: "A Deployer service (source, build and runner fields). A service always belongs to a group. Set group_id for an existing group, or project_id and the provider resolves the project-backed group with the API's idempotent group sync.",
		Attributes: map[string]schema.Attribute{
			"id": schema.StringAttribute{
				Computed: true,
				PlanModifiers: []planmodifier.String{
					stringplanmodifier.UseStateForUnknown(),
				},
			},
			"project_id": schema.StringAttribute{
				Optional:    true,
				Computed:    true,
				Description: "Project that owns the service. Derived from the resolved group on create and from the service read afterwards. Changing it is not supported by the public API.",
				PlanModifiers: []planmodifier.String{
					UseStateUnlessChanged(),
				},
			},
			"group_id": schema.StringAttribute{
				Optional:    true,
				Computed:    true,
				Description: "Tree group the service sits in. If omitted, project_id must be set; the provider calls groups.sync and uses the project's group. Changing group_id moves the service with groups.move-service.",
				PlanModifiers: []planmodifier.String{
					UseStateUnlessChanged(),
				},
			},
			"name": schema.StringAttribute{
				Required: true,
				Validators: []validator.String{
					stringvalidator.LengthBetween(1, 100),
				},
			},
			"description": schema.StringAttribute{
				Optional: true,
			},
			"source": schema.StringAttribute{
				Required:    true,
				Description: "Source kind: git or image. Changing it replaces the service (the public API does not change a service's provider).",
				Validators: []validator.String{
					stringvalidator.OneOf("git", "image"),
				},
				PlanModifiers: []planmodifier.String{
					stringplanmodifier.RequiresReplace(),
				},
			},
			"repository_url": schema.StringAttribute{
				Optional:    true,
				Description: "Git repository URL. Required when source = git.",
			},
			"provider_app_id": schema.StringAttribute{
				Optional:    true,
				Description: "Git provider app or PAT row id for a private repository.",
			},
			"branch": schema.StringAttribute{
				Optional:    true,
				Description: "Git branch. The API stores main when omitted.",
			},
			"dockerfile_path": schema.StringAttribute{
				Optional:    true,
				Description: "Dockerfile path inside the repository.",
			},
			"image": schema.StringAttribute{
				Optional:    true,
				Description: "Container image reference. Required when source = image.",
			},
			"port": schema.Int64Attribute{
				Optional:    true,
				Description: "Primary container port.",
			},
			"health_check_path": schema.StringAttribute{
				Optional:    true,
				Description: "HTTP health-check path.",
			},
			"kind": schema.StringAttribute{
				Optional:    true,
				Computed:    true,
				Description: "application, worker or database.",
				Validators: []validator.String{
					stringvalidator.OneOf("application", "worker", "database"),
				},
				PlanModifiers: []planmodifier.String{
					UseStateUnlessChanged(),
					stringplanmodifier.RequiresReplace(),
				},
			},
			"start_command": schema.StringAttribute{
				Optional:    true,
				Description: "Command that overrides the image command.",
			},
			"memory_limit": schema.StringAttribute{
				Optional:    true,
				Description: "Memory cap such as 512m or 1g.",
			},
			"cpu_limit": schema.StringAttribute{
				Optional:    true,
				Description: "CPU cap in cores such as 0.5 or 2.",
			},
			"restart_policy": schema.StringAttribute{
				Optional:    true,
				Description: "none, on-failure or any.",
				Validators: []validator.String{
					stringvalidator.OneOf("none", "on-failure", "any"),
				},
			},
			"builder": schema.StringAttribute{
				Optional:    true,
				Computed:    true,
				Description: "Builder: auto, dockerfile, static, compose, nixpacks, railpack or buildpack.",
				Validators: []validator.String{
					stringvalidator.OneOf("auto", "dockerfile", "static", "compose", "nixpacks", "railpack", "buildpack"),
				},
				PlanModifiers: []planmodifier.String{
					UseStateUnlessChanged(),
				},
			},
			"compose_file": schema.StringAttribute{
				Optional:    true,
				Description: "Compose file path for the compose builder.",
			},
			"compose_profiles": schema.ListAttribute{
				ElementType: types.StringType,
				Optional:    true,
				Description: "Compose profiles for the compose builder.",
			},
			"build_command": schema.StringAttribute{
				Optional:    true,
				Description: "Static builder: command that produces the publish directory.",
			},
			"output_dir": schema.StringAttribute{
				Optional:    true,
				Description: "Static builder: output directory.",
			},
			"index_file": schema.StringAttribute{
				Optional:    true,
				Description: "Static builder: directory index and SPA fallback document.",
			},
			"error_page": schema.StringAttribute{
				Optional:    true,
				Description: "Static builder: document served for a 404.",
			},
			"build_image": schema.StringAttribute{
				Optional:    true,
				Description: "Static builder: toolchain image.",
			},
			"spa_fallback": schema.BoolAttribute{
				Optional:    true,
				Description: "Static builder: serve index_file for unknown paths.",
			},
			"trailing_slash": schema.StringAttribute{
				Optional:    true,
				Description: "Static builder: always, never or ignore.",
				Validators: []validator.String{
					stringvalidator.OneOf("always", "never", "ignore"),
				},
			},
			"clean_urls": schema.BoolAttribute{
				Optional:    true,
				Description: "Static builder: serve /about from /about.html.",
			},
			"active": schema.BoolAttribute{
				Optional:    true,
				Computed:    true,
				Description: "False pauses the service.",
				PlanModifiers: []planmodifier.Bool{
					UseStateUnlessChangedBool(),
				},
			},
			"replicas": schema.Int64Attribute{
				Optional:    true,
				Computed:    true,
				Description: "Desired replicas. 0 parks the service without pausing it.",
				PlanModifiers: []planmodifier.Int64{
					UseStateUnlessChangedInt64(),
				},
			},
			"provider_id": schema.StringAttribute{
				Computed:    true,
				Description: "Stored provider id, for example github or container-registry.",
			},
			"created_at": schema.StringAttribute{
				Computed: true,
			},
			"updated_at": schema.StringAttribute{
				Computed: true,
			},
		},
	}
}

func (r *serviceResource) Configure(_ context.Context, req resource.ConfigureRequest, resp *resource.ConfigureResponse) {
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

func (r *serviceResource) Create(ctx context.Context, req resource.CreateRequest, resp *resource.CreateResponse) {
	var plan serviceModel
	resp.Diagnostics.Append(req.Plan.Get(ctx, &plan)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}

	projectID := stringOrEmpty(plan.ProjectID)
	groupID := stringOrEmpty(plan.GroupID)
	if projectID == "" && groupID == "" {
		resp.Diagnostics.AddError(
			"Missing service placement",
			"Set project_id (the provider resolves the project-backed group) or group_id (an existing tree group).",
		)
		return
	}
	if groupID == "" {
		resolved, err := r.client.ResolveProjectGroupID(ctx, projectID)
		if err != nil {
			resp.Diagnostics.AddError("Could not resolve the project's group", err.Error())
			return
		}
		groupID = resolved
		plan.GroupID = types.StringValue(groupID)
	}

	body := map[string]any{
		"groupId": groupID,
		"name":    plan.Name.ValueString(),
		"source":  plan.Source.ValueString(),
	}
	if err := addCommonServiceCreateFields(ctx, body, plan); err != nil {
		resp.Diagnostics.AddError("Invalid service configuration", err.Error())
		return
	}

	created, err := r.client.CreateService(ctx, body)
	if err != nil {
		resp.Diagnostics.AddError("Could not create the Deployer service", err.Error())
		return
	}
	plan.ID = types.StringValue(created.ID)
	plan.Name = types.StringValue(created.Name)

	detail, err := r.client.GetService(ctx, created.ID)
	if err != nil {
		resp.Diagnostics.Append(resp.State.Set(ctx, &plan)...)
		resp.Diagnostics.AddError("Service was created but could not be read back", err.Error())
		return
	}
	r.applyService(ctx, &plan, detail)
	resp.Diagnostics.Append(resp.State.Set(ctx, &plan)...)
}

func (r *serviceResource) Read(ctx context.Context, req resource.ReadRequest, resp *resource.ReadResponse) {
	var state serviceModel
	resp.Diagnostics.Append(req.State.Get(ctx, &state)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}
	if state.ID.IsNull() || state.ID.ValueString() == "" {
		resp.Diagnostics.AddError("Missing service id", "The service resource has no id in state.")
		return
	}

	detail, err := r.client.GetService(ctx, state.ID.ValueString())
	if err != nil {
		if client.IsNotFound(err) {
			resp.State.RemoveResource(ctx)
			return
		}
		resp.Diagnostics.AddError("Could not read the Deployer service", err.Error())
		return
	}
	r.applyService(ctx, &state, detail)
	resp.Diagnostics.Append(resp.State.Set(ctx, &state)...)
}

func (r *serviceResource) Update(ctx context.Context, req resource.UpdateRequest, resp *resource.UpdateResponse) {
	var plan, state serviceModel
	resp.Diagnostics.Append(req.Plan.Get(ctx, &plan)...)
	resp.Diagnostics.Append(req.State.Get(ctx, &state)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}

	if !plan.ProjectID.Equal(state.ProjectID) {
		resp.Diagnostics.AddError(
			"A service cannot be moved between projects through the public API",
			"Change group_id to move the service within the tree, or replace the service. The project is resolved from the group on the server.",
		)
		return
	}
	if !plan.Source.Equal(state.Source) {
		resp.Diagnostics.AddError(
			"The public API does not change a service source kind in place",
			"source is git or image for the life of a service row. Replace the service instead.",
		)
		return
	}
	if plan.Source.ValueString() == "git" && stringOrEmpty(plan.RepositoryURL) == "" {
		resp.Diagnostics.AddError("repository_url cannot be cleared", "A git service needs a repository URL.")
		return
	}
	if plan.Source.ValueString() == "image" && stringOrEmpty(plan.Image) == "" {
		resp.Diagnostics.AddError("image cannot be cleared", "An image service needs an image reference.")
		return
	}

	body := map[string]any{}
	if !plan.Name.Equal(state.Name) {
		body["name"] = plan.Name.ValueString()
	}
	if !plan.Description.Equal(state.Description) {
		body["description"] = nullableString(plan.Description)
	}
	if !plan.Port.Equal(state.Port) {
		body["port"] = nullableInt64(plan.Port)
	}
	if !plan.HealthCheckPath.Equal(state.HealthCheckPath) {
		body["healthCheckPath"] = nullableString(plan.HealthCheckPath)
	}
	if !plan.Active.Equal(state.Active) {
		body["active"] = plan.Active.ValueBool()
	}
	if !plan.Replicas.Equal(state.Replicas) {
		body["replicas"] = plan.Replicas.ValueInt64()
	}

	providerPatch := map[string]any{}
	if plan.Source.ValueString() == "git" {
		if !plan.RepositoryURL.Equal(state.RepositoryURL) {
			if stringOrEmpty(plan.RepositoryURL) == "" {
				resp.Diagnostics.AddError("repository_url cannot be cleared", "A git service needs a repository URL.")
				return
			}
			providerPatch["sourceUrl"] = plan.RepositoryURL.ValueString()
		}
		if !plan.Branch.Equal(state.Branch) {
			providerPatch["branch"] = stringOrEmpty(plan.Branch)
		}
		if !plan.DockerfilePath.Equal(state.DockerfilePath) {
			providerPatch["dockerfilePath"] = stringOrEmpty(plan.DockerfilePath)
		}
		if !plan.ProviderAppID.Equal(state.ProviderAppID) {
			providerPatch["providerAppId"] = stringOrEmpty(plan.ProviderAppID)
		}
	}
	if plan.Source.ValueString() == "image" && !plan.Image.Equal(state.Image) {
		providerPatch["image"] = stringOrEmpty(plan.Image)
		providerPatch["sourceUrl"] = stringOrEmpty(plan.Image)
	}
	if len(providerPatch) > 0 {
		body["providerConfig"] = providerPatch
	}

	builderPatch := map[string]any{}
	if !plan.StartCommand.Equal(state.StartCommand) {
		builderPatch["startCommand"] = stringOrEmpty(plan.StartCommand)
	}
	if len(builderPatch) > 0 {
		body["builderConfig"] = builderPatch
	}

	if !plan.MemoryLimit.Equal(state.MemoryLimit) || !plan.CPULimit.Equal(state.CPULimit) {
		limits := map[string]any{}
		if !plan.MemoryLimit.IsNull() && !plan.MemoryLimit.IsUnknown() {
			limits["memory"] = plan.MemoryLimit.ValueString()
		}
		if !plan.CPULimit.IsNull() && !plan.CPULimit.IsUnknown() {
			limits["cpu"] = plan.CPULimit.ValueString()
		}
		if len(limits) == 0 {
			body["resourceLimits"] = nil
		} else {
			body["resourceLimits"] = limits
		}
	}
	if !plan.RestartPolicy.Equal(state.RestartPolicy) {
		if plan.RestartPolicy.IsNull() || plan.RestartPolicy.IsUnknown() {
			body["restartPolicy"] = nil
		} else {
			body["restartPolicy"] = map[string]any{"condition": plan.RestartPolicy.ValueString()}
		}
	}

	for key, changed := range map[string]bool{
		"builder":        !plan.Builder.Equal(state.Builder),
		"compose_file":   !plan.ComposeFile.Equal(state.ComposeFile),
		"build_command":  !plan.BuildCommand.Equal(state.BuildCommand),
		"output_dir":     !plan.OutputDir.Equal(state.OutputDir),
		"index_file":     !plan.IndexFile.Equal(state.IndexFile),
		"error_page":     !plan.ErrorPage.Equal(state.ErrorPage),
		"build_image":    !plan.BuildImage.Equal(state.BuildImage),
		"spa_fallback":   !plan.SPAFallback.Equal(state.SPAFallback),
		"trailing_slash": !plan.TrailingSlash.Equal(state.TrailingSlash),
		"clean_urls":     !plan.CleanURLs.Equal(state.CleanURLs),
	} {
		if !changed {
			continue
		}
		switch key {
		case "builder":
			body["builder"] = stringOrEmpty(plan.Builder)
		case "compose_file":
			body["composeFile"] = nullableString(plan.ComposeFile)
		case "build_command":
			body["buildCommand"] = nullableString(plan.BuildCommand)
		case "output_dir":
			body["outputDir"] = nullableString(plan.OutputDir)
		case "index_file":
			body["indexFile"] = nullableString(plan.IndexFile)
		case "error_page":
			body["errorPage"] = nullableString(plan.ErrorPage)
		case "build_image":
			body["buildImage"] = nullableString(plan.BuildImage)
		case "spa_fallback":
			body["spaFallback"] = nullableBool(plan.SPAFallback)
		case "trailing_slash":
			body["trailingSlash"] = nullableString(plan.TrailingSlash)
		case "clean_urls":
			body["cleanUrls"] = nullableBool(plan.CleanURLs)
		}
	}
	if !plan.ComposeProfiles.Equal(state.ComposeProfiles) {
		profiles, diags := tfutil.Strings(ctx, plan.ComposeProfiles)
		resp.Diagnostics.Append(diags...)
		if resp.Diagnostics.HasError() {
			return
		}
		if plan.ComposeProfiles.IsNull() || plan.ComposeProfiles.IsUnknown() {
			body["composeProfiles"] = nil
		} else {
			body["composeProfiles"] = profiles
		}
	}

	if len(body) > 0 {
		if _, err := r.client.UpdateService(ctx, state.ID.ValueString(), body); err != nil {
			resp.Diagnostics.AddError("Could not update the Deployer service", err.Error())
			return
		}
	}

	if !plan.GroupID.Equal(state.GroupID) && stringOrEmpty(plan.GroupID) != "" {
		if _, err := r.client.MoveService(ctx, state.ID.ValueString(), plan.GroupID.ValueString()); err != nil {
			resp.Diagnostics.AddError("Service was updated but could not be moved to the new group", err.Error())
			return
		}
	}

	detail, err := r.client.GetService(ctx, state.ID.ValueString())
	if err != nil {
		resp.Diagnostics.AddError("Service was updated but could not be read back", err.Error())
		return
	}
	r.applyService(ctx, &plan, detail)
	resp.Diagnostics.Append(resp.State.Set(ctx, &plan)...)
}

func (r *serviceResource) Delete(ctx context.Context, req resource.DeleteRequest, resp *resource.DeleteResponse) {
	var state serviceModel
	resp.Diagnostics.Append(req.State.Get(ctx, &state)...)
	if resp.Diagnostics.HasError() {
		return
	}
	if r.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Deployer client is missing. This is a provider bug.")
		return
	}
	if _, err := r.client.DeleteService(ctx, state.ID.ValueString()); err != nil {
		if client.IsNotFound(err) {
			return
		}
		resp.Diagnostics.AddError("Could not delete the Deployer service", err.Error())
	}
}

func (r *serviceResource) ImportState(ctx context.Context, req resource.ImportStateRequest, resp *resource.ImportStateResponse) {
	resource.ImportStatePassthroughID(ctx, path.Root("id"), req, resp)
}

func addCommonServiceCreateFields(ctx context.Context, body map[string]any, plan serviceModel) error {
	source := plan.Source.ValueString()
	switch source {
	case "git":
		if stringOrEmpty(plan.RepositoryURL) == "" {
			return fmt.Errorf("repository_url is required when source is git")
		}
		body["repositoryUrl"] = plan.RepositoryURL.ValueString()
	case "image":
		if stringOrEmpty(plan.Image) == "" {
			return fmt.Errorf("image is required when source is image")
		}
		body["image"] = plan.Image.ValueString()
	default:
		return fmt.Errorf("source must be git or image")
	}
	for key, value := range map[string]types.String{
		"description":     plan.Description,
		"providerAppId":   plan.ProviderAppID,
		"branch":          plan.Branch,
		"dockerfilePath":  plan.DockerfilePath,
		"healthCheckPath": plan.HealthCheckPath,
		"startCommand":    plan.StartCommand,
		"memoryLimit":     plan.MemoryLimit,
		"cpuLimit":        plan.CPULimit,
		"restartPolicy":   plan.RestartPolicy,
		"builder":         plan.Builder,
		"composeFile":     plan.ComposeFile,
		"buildCommand":    plan.BuildCommand,
		"outputDir":       plan.OutputDir,
		"indexFile":       plan.IndexFile,
		"errorPage":       plan.ErrorPage,
		"buildImage":      plan.BuildImage,
		"trailingSlash":   plan.TrailingSlash,
	} {
		if value.IsNull() || value.IsUnknown() || value.ValueString() == "" {
			continue
		}
		body[key] = value.ValueString()
	}
	if !plan.Port.IsNull() && !plan.Port.IsUnknown() {
		body["port"] = plan.Port.ValueInt64()
	}
	if !plan.Kind.IsNull() && !plan.Kind.IsUnknown() {
		body["kind"] = plan.Kind.ValueString()
	}
	if !plan.SPAFallback.IsNull() && !plan.SPAFallback.IsUnknown() {
		body["spaFallback"] = plan.SPAFallback.ValueBool()
	}
	if !plan.CleanURLs.IsNull() && !plan.CleanURLs.IsUnknown() {
		body["cleanUrls"] = plan.CleanURLs.ValueBool()
	}
	if !plan.ComposeProfiles.IsNull() && !plan.ComposeProfiles.IsUnknown() {
		var profiles []string
		_ = plan.ComposeProfiles.ElementsAs(ctx, &profiles, false)
		body["composeProfiles"] = profiles
	}
	return nil
}

func (r *serviceResource) applyService(ctx context.Context, model *serviceModel, detail *client.ServiceDetail) {
	service := detail.Service
	model.ID = types.StringValue(service.ID)
	model.Name = types.StringValue(service.Name)
	model.Description = tfutil.StringValue(service.Description)
	model.ProjectID = types.StringValue(detail.Project.ID)
	model.Port = tfutil.Int64Value(service.Port)
	model.HealthCheckPath = tfutil.StringValue(service.HealthCheckPath)
	model.Kind = types.StringValue(service.Type)
	model.Active = types.BoolValue(service.Active)
	model.Replicas = types.Int64Value(service.Replicas)
	model.ProviderID = types.StringValue(service.ProviderID)
	model.CreatedAt = types.StringValue(service.CreatedAt)
	model.UpdatedAt = types.StringValue(service.UpdatedAt)

	source := "git"
	if service.ProviderID == "container-registry" || (service.Image != nil && *service.Image != "") {
		source = "image"
	}
	model.Source = types.StringValue(source)
	if source == "git" {
		model.RepositoryURL = tfutil.StringValue(service.SourceURL)
		model.Branch = tfutil.StringValue(service.Branch)
		model.Image = types.StringNull()
		model.ProviderAppID = tfutil.StringValue(mapString(service.ProviderConfig, "providerAppId"))
		model.DockerfilePath = tfutil.StringValue(mapString(service.ProviderConfig, "dockerfilePath"))
	} else {
		model.RepositoryURL = types.StringNull()
		model.Branch = types.StringNull()
		model.Image = tfutil.StringValue(service.Image)
		model.ProviderAppID = types.StringNull()
		model.DockerfilePath = types.StringNull()
	}
	model.StartCommand = tfutil.StringValue(mapString(service.BuilderConfig, "startCommand"))
	model.MemoryLimit = tfutil.StringValue(mapString(service.ResourceLimits, "memory"))
	model.CPULimit = tfutil.StringValue(mapString(service.ResourceLimits, "cpu"))
	if service.RestartPolicy != nil {
		model.RestartPolicy = tfutil.StringValue(service.RestartPolicy.Condition)
	} else {
		model.RestartPolicy = types.StringNull()
	}

	// Builder: the API stores a generic manual builder unless the service uses
	// static/compose or a named toolchain. Keep an explicit configured value when
	// the remote shape is ambiguous (auto vs dockerfile).
	remoteBuilder := builderFrom(service)
	if remoteBuilder != "" {
		model.Builder = types.StringValue(remoteBuilder)
	} else if model.Builder.IsNull() || model.Builder.IsUnknown() {
		model.Builder = types.StringValue("auto")
	}

	model.ComposeFile = tfutil.StringValue(mapString(service.BuilderConfig, "composeFile"))
	profiles := mapStringSlice(service.BuilderConfig, "profiles")
	if profiles == nil {
		model.ComposeProfiles = types.ListNull(types.StringType)
	} else if value, diags := tfutil.StringList(ctx, profiles); !diags.HasError() {
		model.ComposeProfiles = value
	}
	model.BuildCommand = tfutil.StringValue(mapString(service.BuilderConfig, "buildCommand"))
	model.OutputDir = tfutil.StringValue(mapString(service.BuilderConfig, "outputDir"))
	model.IndexFile = tfutil.StringValue(mapString(service.BuilderConfig, "indexFile"))
	model.ErrorPage = tfutil.StringValue(mapString(service.BuilderConfig, "errorPage"))
	model.BuildImage = tfutil.StringValue(mapString(service.BuilderConfig, "buildImage"))
	model.SPAFallback = tfutil.BoolValue(mapBool(service.BuilderConfig, "spaFallback"))
	model.TrailingSlash = tfutil.StringValue(mapString(service.BuilderConfig, "trailingSlash"))
	model.CleanURLs = tfutil.BoolValue(mapBool(service.BuilderConfig, "cleanUrls"))

	if model.GroupID.IsNull() || model.GroupID.IsUnknown() {
		if groupID, ok, err := r.client.ServiceGroupID(ctx, service.ID); err == nil && ok {
			model.GroupID = types.StringValue(groupID)
		}
	}
}

func builderFrom(service client.Service) string {
	if service.BuilderID == "static" {
		return "static"
	}
	if service.BuilderID == "compose" {
		return "compose"
	}
	if value := mapString(service.BuilderConfig, "builder"); value != nil {
		switch *value {
		case "nixpacks", "railpack", "buildpack":
			return *value
		}
	}
	return ""
}

func mapString(values map[string]any, key string) *string {
	if values == nil {
		return nil
	}
	value, ok := values[key]
	if !ok {
		return nil
	}
	text, ok := value.(string)
	if !ok || strings.TrimSpace(text) == "" {
		return nil
	}
	return &text
}

func mapBool(values map[string]any, key string) *bool {
	if values == nil {
		return nil
	}
	value, ok := values[key].(bool)
	if !ok {
		return nil
	}
	return &value
}

func mapStringSlice(values map[string]any, key string) []string {
	if values == nil {
		return nil
	}
	raw, ok := values[key].([]any)
	if !ok {
		return nil
	}
	out := make([]string, 0, len(raw))
	for _, item := range raw {
		if text, ok := item.(string); ok {
			out = append(out, text)
		}
	}
	return out
}

func stringOrEmpty(value types.String) string {
	if value.IsNull() || value.IsUnknown() {
		return ""
	}
	return value.ValueString()
}

func nullableString(value types.String) any {
	if value.IsNull() || value.IsUnknown() {
		return nil
	}
	return value.ValueString()
}

func nullableInt64(value types.Int64) any {
	if value.IsNull() || value.IsUnknown() {
		return nil
	}
	return value.ValueInt64()
}

func nullableBool(value types.Bool) any {
	if value.IsNull() || value.IsUnknown() {
		return nil
	}
	return value.ValueBool()
}

// The following plan modifiers keep a resolved computed placement when the
// user did not configure one, while still letting an explicit change through.
type useStateUnlessChanged struct{}

func UseStateUnlessChanged() planmodifier.String { return useStateUnlessChanged{} }

func (useStateUnlessChanged) Description(_ context.Context) string {
	return "Uses the prior state when the configuration is null."
}

func (useStateUnlessChanged) MarkdownDescription(ctx context.Context) string {
	return useStateUnlessChanged{}.Description(ctx)
}

func (m useStateUnlessChanged) PlanModifyString(ctx context.Context, req planmodifier.StringRequest, resp *planmodifier.StringResponse) {
	if req.ConfigValue.IsNull() || req.ConfigValue.IsUnknown() {
		if !req.StateValue.IsNull() {
			resp.PlanValue = req.StateValue
		}
	}
}

type useStateUnlessChangedBool struct{}

func UseStateUnlessChangedBool() planmodifier.Bool { return useStateUnlessChangedBool{} }

func (useStateUnlessChangedBool) Description(_ context.Context) string {
	return "Uses the prior state when the configuration is null."
}

func (useStateUnlessChangedBool) MarkdownDescription(ctx context.Context) string {
	return useStateUnlessChangedBool{}.Description(ctx)
}

func (m useStateUnlessChangedBool) PlanModifyBool(ctx context.Context, req planmodifier.BoolRequest, resp *planmodifier.BoolResponse) {
	if req.ConfigValue.IsNull() || req.ConfigValue.IsUnknown() {
		if !req.StateValue.IsNull() {
			resp.PlanValue = req.StateValue
		}
	}
}

type useStateUnlessChangedInt64 struct{}

func UseStateUnlessChangedInt64() planmodifier.Int64 { return useStateUnlessChangedInt64{} }

func (useStateUnlessChangedInt64) Description(_ context.Context) string {
	return "Uses the prior state when the configuration is null."
}

func (useStateUnlessChangedInt64) MarkdownDescription(ctx context.Context) string {
	return useStateUnlessChangedInt64{}.Description(ctx)
}

func (m useStateUnlessChangedInt64) PlanModifyInt64(ctx context.Context, req planmodifier.Int64Request, resp *planmodifier.Int64Response) {
	if req.ConfigValue.IsNull() || req.ConfigValue.IsUnknown() {
		if !req.StateValue.IsNull() {
			resp.PlanValue = req.StateValue
		}
	}
}
