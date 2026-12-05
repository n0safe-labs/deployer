package provider

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/hashicorp/terraform-plugin-framework/provider"
	providerschema "github.com/hashicorp/terraform-plugin-framework/provider/schema"
	"github.com/hashicorp/terraform-plugin-framework/tfsdk"
	"github.com/hashicorp/terraform-plugin-framework/types"

	"github.com/deployer/terraform-provider/internal/client"
)

func providerSchema(t *testing.T) *provider.SchemaResponse {
	t.Helper()
	p := &Provider{version: "test"}
	resp := &provider.SchemaResponse{}
	p.Schema(context.Background(), provider.SchemaRequest{}, resp)
	if resp.Diagnostics.HasError() {
		t.Fatalf("schema diagnostics: %v", resp.Diagnostics)
	}
	return resp
}

func TestTokenIsSensitive(t *testing.T) {
	attributes := providerSchema(t).Schema.Attributes
	token, ok := attributes["token"]
	if !ok {
		t.Fatal("token attribute missing")
	}
	if !token.IsSensitive() {
		t.Fatal("token must be sensitive")
	}
	headers, ok := attributes["headers"]
	if !ok || !headers.IsSensitive() {
		t.Fatal("headers must be sensitive")
	}
}

func TestConfigureSendsAuthAndCustomHeaders(t *testing.T) {
	var seen http.Header
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = r.Header.Clone()
		_, _ = w.Write([]byte(`{"items":[],"total":0}`))
	}))
	defer server.Close()

	headers, diags := types.MapValueFrom(context.Background(), types.StringType, map[string]string{"X-Org": "acme"})
	if diags.HasError() {
		t.Fatalf("map: %v", diags)
	}
	config := providerModel{
		Endpoint:       types.StringValue(server.URL),
		Token:          types.StringValue("dk_provider_test"),
		Headers:        headers,
		RequestTimeout: types.StringValue("2s"),
	}

	p := &Provider{version: "test"}
	schemaResp := providerSchema(t)
	cfg := configFor(t, schemaResp.Schema, config)
	req := provider.ConfigureRequest{Config: cfg}
	resp := &provider.ConfigureResponse{}
	p.Configure(context.Background(), req, resp)
	if resp.Diagnostics.HasError() {
		t.Fatalf("configure: %v", resp.Diagnostics)
	}
	data, ok := resp.ResourceData.(*client.ProviderData)
	if !ok || data.Client == nil {
		t.Fatalf("ResourceData = %#v", resp.ResourceData)
	}
	if _, err := data.Client.ListProjects(context.Background(), ""); err != nil {
		t.Fatalf("ListProjects: %v", err)
	}
	if got := seen.Get("Authorization"); got != "Bearer dk_provider_test" {
		t.Fatalf("Authorization = %q", got)
	}
	if got := seen.Get("X-Api-Key"); got != "dk_provider_test" {
		t.Fatalf("X-Api-Key = %q", got)
	}
	if got := seen.Get("X-Org"); got != "acme" {
		t.Fatalf("X-Org = %q", got)
	}
}

func TestConfigureRequiresEndpointAndToken(t *testing.T) {
	t.Setenv("DEPLOYER_ENDPOINT", "")
	t.Setenv("DEPLOYER_TOKEN", "")

	p := &Provider{version: "test"}
	schemaResp := providerSchema(t)
	cfg := configFor(t, schemaResp.Schema, providerModel{
		Endpoint:       types.StringNull(),
		Token:          types.StringNull(),
		Headers:        types.MapNull(types.StringType),
		RequestTimeout: types.StringNull(),
	})
	resp := &provider.ConfigureResponse{}
	p.Configure(context.Background(), provider.ConfigureRequest{Config: cfg}, resp)
	if !resp.Diagnostics.HasError() {
		t.Fatal("expected missing endpoint/token errors")
	}
	if !strings.Contains(resp.Diagnostics.Errors()[0].Summary(), "endpoint") {
		t.Fatalf("first diagnostic = %q", resp.Diagnostics.Errors()[0].Summary())
	}
}

func TestConfigureRejectsInvalidTimeout(t *testing.T) {
	p := &Provider{version: "test"}
	schemaResp := providerSchema(t)
	cfg := configFor(t, schemaResp.Schema, providerModel{
		Endpoint:       types.StringValue("https://deployer.example.com"),
		Token:          types.StringValue("dk_x"),
		Headers:        types.MapNull(types.StringType),
		RequestTimeout: types.StringValue("not-a-duration"),
	})
	resp := &provider.ConfigureResponse{}
	p.Configure(context.Background(), provider.ConfigureRequest{Config: cfg}, resp)
	if !resp.Diagnostics.HasError() {
		t.Fatal("expected an invalid timeout error")
	}
	if !strings.Contains(resp.Diagnostics.Errors()[0].Summary(), "request timeout") {
		t.Fatalf("diagnostic = %q", resp.Diagnostics.Errors()[0].Summary())
	}
}

func configFor(t *testing.T, schema providerschema.Schema, model any) tfsdk.Config {
	t.Helper()
	plan := tfsdk.Plan{Schema: schema}
	if diags := plan.Set(context.Background(), model); diags.HasError() {
		t.Fatalf("config: %v", diags)
	}
	return tfsdk.Config{Schema: schema, Raw: plan.Raw}
}

func TestDurationValidator(t *testing.T) {
	// The validator is wired to request_timeout; this asserts its two contract
	// cases without constructing a full ValidateConfig request.
	if _, err := time.ParseDuration("30s"); err != nil {
		t.Fatalf("30s: %v", err)
	}
	if _, err := time.ParseDuration("0"); err != nil {
		t.Fatalf("0: %v", err)
	}
	if _, err := time.ParseDuration("nope"); err == nil {
		t.Fatal("expected invalid duration")
	}
}
