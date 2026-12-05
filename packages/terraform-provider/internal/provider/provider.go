package provider

import (
	"context"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/hashicorp/terraform-plugin-framework/datasource"
	"github.com/hashicorp/terraform-plugin-framework/path"
	"github.com/hashicorp/terraform-plugin-framework/provider"
	"github.com/hashicorp/terraform-plugin-framework/provider/schema"
	"github.com/hashicorp/terraform-plugin-framework/resource"
	"github.com/hashicorp/terraform-plugin-framework/schema/validator"
	"github.com/hashicorp/terraform-plugin-framework/types"

	"github.com/deployer/terraform-provider/internal/client"
	"github.com/deployer/terraform-provider/internal/datasources"
	"github.com/deployer/terraform-provider/internal/resources"
)

var _ provider.Provider = (*Provider)(nil)

// Provider is the Deployer Terraform provider.
type Provider struct {
	version string
}

// New returns a provider factory for providerserver.
func New(version string) func() provider.Provider {
	return func() provider.Provider {
		return &Provider{version: version}
	}
}

func (p *Provider) Metadata(_ context.Context, _ provider.MetadataRequest, resp *provider.MetadataResponse) {
	resp.TypeName = "deployer"
	resp.Version = p.version
}

func (p *Provider) Schema(_ context.Context, _ provider.SchemaRequest, resp *provider.SchemaResponse) {
	resp.Schema = schema.Schema{
		Description: "The Deployer provider manages projects, services, environment variables, domains and releases through the public Deployer BFF API.",
		Attributes: map[string]schema.Attribute{
			"endpoint": schema.StringAttribute{
				Optional:    true,
				Description: "Base URL of the Deployer BFF (for example https://deployer.example.com or http://localhost:3001). May also be set with DEPLOYER_ENDPOINT.",
			},
			"token": schema.StringAttribute{
				Optional:    true,
				Sensitive:   true,
				Description: "Deployer session token or API key (dk_…). Sent as Authorization: Bearer; API keys are also sent as x-api-key. May also be set with DEPLOYER_TOKEN.",
			},
			"headers": schema.MapAttribute{
				ElementType: types.StringType,
				Optional:    true,
				Sensitive:   true,
				Description: "Additional request headers. Authorization, x-api-key, accept, content-type and user-agent are managed by the provider and cannot be overridden.",
			},
			"request_timeout": schema.StringAttribute{
				Optional:    true,
				Description: "Deadline for one API request, as a Go duration (30s, 2m). Default 30s. Set 0 to disable the provider deadline.",
				Validators:  []validator.String{durationValidator{}},
			},
		},
	}
}

type providerModel struct {
	Endpoint       types.String `tfsdk:"endpoint"`
	Token          types.String `tfsdk:"token"`
	Headers        types.Map    `tfsdk:"headers"`
	RequestTimeout types.String `tfsdk:"request_timeout"`
}

func (p *Provider) Configure(ctx context.Context, req provider.ConfigureRequest, resp *provider.ConfigureResponse) {
	var config providerModel
	resp.Diagnostics.Append(req.Config.Get(ctx, &config)...)
	if resp.Diagnostics.HasError() {
		return
	}

	endpoint := strings.TrimSpace(valueOrEmpty(config.Endpoint))
	if endpoint == "" {
		endpoint = strings.TrimSpace(os.Getenv("DEPLOYER_ENDPOINT"))
	}
	if endpoint == "" {
		resp.Diagnostics.AddError(
			"Missing Deployer endpoint",
			"Set endpoint in the provider block or DEPLOYER_ENDPOINT. The endpoint is the public BFF URL, for example https://deployer.example.com.",
		)
		return
	}

	token := strings.TrimSpace(valueOrEmpty(config.Token))
	if token == "" {
		token = strings.TrimSpace(os.Getenv("DEPLOYER_TOKEN"))
	}
	if token == "" {
		resp.Diagnostics.AddError(
			"Missing Deployer token",
			"Set token in the provider block or DEPLOYER_TOKEN. Use an API key (dk_…) or a session token.",
		)
		return
	}

	headers := map[string]string{}
	if !config.Headers.IsNull() && !config.Headers.IsUnknown() {
		resp.Diagnostics.Append(config.Headers.ElementsAs(ctx, &headers, false)...)
		if resp.Diagnostics.HasError() {
			return
		}
	}

	timeout := client.DefaultTimeout
	if !config.RequestTimeout.IsNull() && !config.RequestTimeout.IsUnknown() {
		raw := strings.TrimSpace(config.RequestTimeout.ValueString())
		if raw != "" {
			parsed, err := time.ParseDuration(raw)
			if err != nil {
				resp.Diagnostics.AddAttributeError(
					pathRoot("request_timeout"),
					"Invalid request timeout",
					fmt.Sprintf("%q is not a Go duration (for example 30s or 2m): %v", raw, err),
				)
				return
			}
			if parsed < 0 {
				resp.Diagnostics.AddAttributeError(
					pathRoot("request_timeout"),
					"Invalid request timeout",
					"request_timeout must not be negative; use 0 to disable the deadline.",
				)
				return
			}
			timeout = parsed
		}
	}

	c, err := client.New(client.Config{
		Endpoint:  endpoint,
		Token:     token,
		Headers:   headers,
		Timeout:   timeout,
		UserAgent: "terraform-provider-deployer/" + p.version,
	})
	if err != nil {
		resp.Diagnostics.AddError("Could not configure the Deployer client", err.Error())
		return
	}

	data := &client.ProviderData{Client: c}
	resp.ResourceData = data
	resp.DataSourceData = data
}

func (p *Provider) Resources(_ context.Context) []func() resource.Resource {
	return []func() resource.Resource{
		resources.NewProjectResource,
		resources.NewServiceResource,
		resources.NewServiceVariableResource,
		resources.NewProjectDomainResource,
		resources.NewServiceDomainResource,
		resources.NewAPIKeyResource,
		resources.NewReleaseResource,
	}
}

func (p *Provider) DataSources(_ context.Context) []func() datasource.DataSource {
	return []func() datasource.DataSource{
		datasources.NewProjectDataSource,
		datasources.NewProjectsDataSource,
		datasources.NewServiceDataSource,
		datasources.NewServicesDataSource,
		datasources.NewReleasesDataSource,
		datasources.NewNodesDataSource,
		datasources.NewDomainsDataSource,
		datasources.NewEnvironmentsDataSource,
	}
}

func valueOrEmpty(value types.String) string {
	if value.IsNull() || value.IsUnknown() {
		return ""
	}
	return value.ValueString()
}

// pathRoot avoids importing path only for a top-level attribute diagnostic.
func pathRoot(attribute string) path.Path {
	return path.Root(attribute)
}

var (
	_ validator.String = durationValidator{}
)

// durationValidator validates request_timeout without making the attribute a
// custom type, so it stays visible as a plain string in Terraform plans.
type durationValidator struct{}

func (durationValidator) Description(_ context.Context) string {
	return "must be a Go duration such as 30s or 2m, or 0"
}

func (durationValidator) MarkdownDescription(ctx context.Context) string {
	return durationValidator{}.Description(ctx)
}

func (durationValidator) ValidateString(_ context.Context, req validator.StringRequest, resp *validator.StringResponse) {
	if req.ConfigValue.IsNull() || req.ConfigValue.IsUnknown() {
		return
	}
	raw := strings.TrimSpace(req.ConfigValue.ValueString())
	if raw == "" {
		return
	}
	parsed, err := time.ParseDuration(raw)
	if err != nil {
		resp.Diagnostics.AddAttributeError(req.Path, "Invalid duration", fmt.Sprintf("%q is not a Go duration: %v", raw, err))
		return
	}
	if parsed < 0 {
		resp.Diagnostics.AddAttributeError(req.Path, "Invalid duration", "duration must not be negative")
	}
}
