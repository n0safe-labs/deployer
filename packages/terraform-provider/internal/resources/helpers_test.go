package resources

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/hashicorp/terraform-plugin-framework/resource"
	resourceschema "github.com/hashicorp/terraform-plugin-framework/resource/schema"
	"github.com/hashicorp/terraform-plugin-framework/tfsdk"

	"github.com/deployer/terraform-provider/internal/client"
)

func testProviderData(t *testing.T, endpoint string) *client.ProviderData {
	t.Helper()
	c, err := client.New(client.Config{
		Endpoint:  endpoint,
		Token:     "dk_test_token",
		Timeout:   2 * time.Second,
		UserAgent: "terraform-provider-deployer/test",
	})
	if err != nil {
		t.Fatalf("client.New: %v", err)
	}
	return &client.ProviderData{Client: c}
}

func configureResource(t *testing.T, r resource.ResourceWithConfigure, data *client.ProviderData) {
	t.Helper()
	resp := &resource.ConfigureResponse{}
	r.Configure(context.Background(), resource.ConfigureRequest{ProviderData: data}, resp)
	if resp.Diagnostics.HasError() {
		t.Fatalf("configure: %v", resp.Diagnostics)
	}
}

func resourceSchema(t *testing.T, r resource.Resource) resourceschema.Schema {
	t.Helper()
	resp := &resource.SchemaResponse{}
	r.Schema(context.Background(), resource.SchemaRequest{}, resp)
	if resp.Diagnostics.HasError() {
		t.Fatalf("schema: %v", resp.Diagnostics)
	}
	return resp.Schema
}

func planFor(t *testing.T, schema resourceschema.Schema, model any) tfsdk.Plan {
	t.Helper()
	plan := tfsdk.Plan{Schema: schema}
	if diags := plan.Set(context.Background(), model); diags.HasError() {
		for _, err := range diags.Errors() {
			t.Logf("plan diagnostic: %s: %q", err.Summary(), err.Detail())
		}
		t.Fatalf("plan: %v", diags)
	}
	return plan
}

func stateFor(t *testing.T, schema resourceschema.Schema, model any) tfsdk.State {
	t.Helper()
	state := tfsdk.State{Schema: schema}
	if diags := state.Set(context.Background(), model); diags.HasError() {
		for _, err := range diags.Errors() {
			t.Logf("state diagnostic: %s: %q", err.Summary(), err.Detail())
		}
		t.Fatalf("state: %v", diags)
	}
	return state
}

func stateModel(t *testing.T, state tfsdk.State, model any) {
	t.Helper()
	if diags := state.Get(context.Background(), model); diags.HasError() {
		t.Fatalf("state get: %v", diags)
	}
}

func decodeJSON(r *http.Request, target any) error {
	return json.NewDecoder(r.Body).Decode(target)
}
