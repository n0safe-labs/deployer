package resources

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/hashicorp/terraform-plugin-framework/resource"
	"github.com/hashicorp/terraform-plugin-framework/types"
)

func apiKeyJSON() string {
	return `{"items":[{"id":"k1","name":"ci","prefix":"dk_live","role":"deployer","roleLabel":"Deployer","permissions":["project:read"],"state":"active","expiresAt":"2026-02-01T00:00:00Z","createdAt":"2026-01-01T00:00:00Z","lastUsedAt":null}],"grantableRoles":[],"maxExpiryDays":365,"notChecked":[]}`
}

func TestAPIKeyResourceLifecycle(t *testing.T) {
	var createBody map[string]any
	var revokeCalled bool

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/access/keys":
			_ = decodeJSON(r, &createBody)
			_, _ = w.Write([]byte(`{"apiKey":{"id":"k1","name":"ci","prefix":"dk_live","role":"deployer","roleLabel":"Deployer","permissions":["project:read"],"state":"active","expiresAt":"2026-02-01T00:00:00Z","createdAt":"2026-01-01T00:00:00Z","lastUsedAt":null},"key":"dk_live_secret"}`))
		case r.Method == http.MethodGet && r.URL.Path == "/access/keys":
			_, _ = w.Write([]byte(apiKeyJSON()))
		case r.Method == http.MethodDelete && r.URL.Path == "/access/keys/k1":
			revokeCalled = true
			_, _ = w.Write([]byte(`{"revoked":true}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	res := NewAPIKeyResource().(*apiKeyResource)
	configureResource(t, res, testProviderData(t, server.URL))
	schema := resourceSchema(t, res)
	if !schema.Attributes["key"].IsSensitive() {
		t.Fatal("key must be sensitive")
	}
	ctx := context.Background()

	plan := planFor(t, schema, apiKeyModel{
		Name:          types.StringValue("ci"),
		Role:          types.StringValue("deployer"),
		ExpiresInDays: types.Int64Value(30),
		Permissions:   types.ListNull(types.StringType),
	})
	createResp := &resource.CreateResponse{State: stateFor(t, schema, apiKeyModel{Permissions: types.ListNull(types.StringType)})}
	res.Create(ctx, resource.CreateRequest{Plan: plan}, createResp)
	if createResp.Diagnostics.HasError() {
		t.Fatalf("create: %v", createResp.Diagnostics)
	}
	if createBody["name"] != "ci" || createBody["role"] != "deployer" || createBody["expiresInDays"] != float64(30) {
		t.Fatalf("create body = %#v", createBody)
	}
	var created apiKeyModel
	stateModel(t, createResp.State, &created)
	if created.ID.ValueString() != "k1" || created.Key.ValueString() != "dk_live_secret" {
		t.Fatalf("created = %+v", created)
	}
	if created.Prefix.ValueString() != "dk_live" || created.State.ValueString() != "active" {
		t.Fatalf("key fields = %+v", created)
	}

	readResp := &resource.ReadResponse{State: stateFor(t, schema, apiKeyModel{Permissions: types.ListNull(types.StringType)})}
	res.Read(ctx, resource.ReadRequest{State: createResp.State}, readResp)
	if readResp.Diagnostics.HasError() {
		t.Fatalf("read: %v", readResp.Diagnostics)
	}
	var read apiKeyModel
	stateModel(t, readResp.State, &read)
	if read.Key.ValueString() != "dk_live_secret" {
		t.Fatalf("read lost the write-only key: %q", read.Key.ValueString())
	}

	importResp := &resource.ImportStateResponse{State: stateFor(t, schema, apiKeyModel{Permissions: types.ListNull(types.StringType)})}
	res.ImportState(ctx, resource.ImportStateRequest{ID: "k1"}, importResp)
	if importResp.Diagnostics.HasError() {
		t.Fatalf("import: %v", importResp.Diagnostics)
	}
	var imported apiKeyModel
	stateModel(t, importResp.State, &imported)
	if imported.ID.ValueString() != "k1" {
		t.Fatalf("imported = %+v", imported)
	}

	deleteResp := &resource.DeleteResponse{State: createResp.State}
	res.Delete(ctx, resource.DeleteRequest{State: createResp.State}, deleteResp)
	if deleteResp.Diagnostics.HasError() {
		t.Fatalf("delete: %v", deleteResp.Diagnostics)
	}
	if !revokeCalled {
		t.Fatal("DELETE /access/keys/k1 was not called")
	}
}
