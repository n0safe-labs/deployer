package resources

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/hashicorp/terraform-plugin-framework/resource"
	"github.com/hashicorp/terraform-plugin-framework/types"
)

type fakeVariable struct {
	ID          string  `json:"id"`
	ServiceID   string  `json:"serviceId"`
	Key         string  `json:"key"`
	IsSecret    bool    `json:"isSecret"`
	Value       *string `json:"value"`
	Masked      string  `json:"masked"`
	HasValue    bool    `json:"hasValue"`
	Description *string `json:"description"`
	PreviewOnly bool    `json:"previewOnly"`
}

func variableListJSON(variable fakeVariable) string {
	encoded, _ := json.Marshal(map[string]any{
		"project":     map[string]any{"id": "p1", "name": "Shop"},
		"environment": map[string]any{"id": "e1", "name": "production", "slug": "production", "kind": "stable", "description": nil, "active": true, "requireApproval": false, "status": "ready"},
		"variables":   []fakeVariable{variable},
		"generatedAt": "2026-01-01T00:00:00Z",
	})
	return string(encoded)
}

func TestServiceVariableLifecycleAndSecretHandling(t *testing.T) {
	current := fakeVariable{
		ID:        "v1",
		ServiceID: "s1",
		Key:       "API_KEY",
		IsSecret:  true,
		Value:     nil,
		Masked:    "••••••",
		HasValue:  true,
	}
	var patchBody map[string]any
	var deleteCalled bool

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/services/s1/environments/e1/variables":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			current.Key = body["key"].(string)
			current.IsSecret = body["isSecret"].(bool)
			_, _ = w.Write([]byte(`{"ok":true,"message":null}`))
		case r.Method == http.MethodGet && r.URL.Path == "/services/s1/environments/e1/variables":
			_, _ = w.Write([]byte(variableListJSON(current)))
		case r.Method == http.MethodPatch && r.URL.Path == "/services/s1/environments/e1/variables/v1":
			_ = json.NewDecoder(r.Body).Decode(&patchBody)
			if key, ok := patchBody["key"].(string); ok {
				current.Key = key
			}
			_, _ = w.Write([]byte(`{"ok":true,"message":null}`))
		case r.Method == http.MethodDelete && r.URL.Path == "/services/s1/environments/e1/variables/v1":
			deleteCalled = true
			_, _ = w.Write([]byte(`{"ok":true,"message":null}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	res := NewServiceVariableResource().(*serviceVariableResource)
	configureResource(t, res, testProviderData(t, server.URL))
	schema := resourceSchema(t, res)
	if !schema.Attributes["value"].IsSensitive() {
		t.Fatal("value must be sensitive")
	}
	ctx := context.Background()

	plan := planFor(t, schema, serviceVariableModel{
		ServiceID:     types.StringValue("s1"),
		EnvironmentID: types.StringValue("e1"),
		Key:           types.StringValue("API_KEY"),
		Value:         types.StringValue("s3cret"),
		IsSecret:      types.BoolValue(true),
		Description:   types.StringValue("token"),
	})
	createResp := &resource.CreateResponse{State: stateFor(t, schema, serviceVariableModel{})}
	res.Create(ctx, resource.CreateRequest{Plan: plan}, createResp)
	if createResp.Diagnostics.HasError() {
		t.Fatalf("create: %v", createResp.Diagnostics)
	}
	var created serviceVariableModel
	stateModel(t, createResp.State, &created)
	if created.ID.ValueString() != "v1" || created.Key.ValueString() != "API_KEY" {
		t.Fatalf("created = %+v", created)
	}
	if created.Value.ValueString() != "s3cret" {
		t.Fatalf("secret value was not preserved in state: %q", created.Value.ValueString())
	}

	readResp := &resource.ReadResponse{State: stateFor(t, schema, serviceVariableModel{})}
	res.Read(ctx, resource.ReadRequest{State: createResp.State}, readResp)
	if readResp.Diagnostics.HasError() {
		t.Fatalf("read: %v", readResp.Diagnostics)
	}
	var read serviceVariableModel
	stateModel(t, readResp.State, &read)
	if read.Value.ValueString() != "s3cret" {
		t.Fatalf("read replaced the write-only secret: %q", read.Value.ValueString())
	}

	changed := created
	changed.Key = types.StringValue("NEW_KEY")
	changed.Value = types.StringValue("rotated")
	updateResp := &resource.UpdateResponse{State: stateFor(t, schema, serviceVariableModel{})}
	res.Update(ctx, resource.UpdateRequest{
		Plan:  planFor(t, schema, changed),
		State: createResp.State,
	}, updateResp)
	if updateResp.Diagnostics.HasError() {
		t.Fatalf("update: %v", updateResp.Diagnostics)
	}
	if patchBody["key"] != "NEW_KEY" || patchBody["value"] != "rotated" {
		t.Fatalf("patch body = %#v", patchBody)
	}

	importResp := &resource.ImportStateResponse{State: stateFor(t, schema, serviceVariableModel{})}
	res.ImportState(ctx, resource.ImportStateRequest{ID: "s1/e1/v1"}, importResp)
	if importResp.Diagnostics.HasError() {
		t.Fatalf("import: %v", importResp.Diagnostics)
	}
	var imported serviceVariableModel
	stateModel(t, importResp.State, &imported)
	if imported.ID.ValueString() != "v1" || imported.ServiceID.ValueString() != "s1" || imported.EnvironmentID.ValueString() != "e1" {
		t.Fatalf("imported = %+v", imported)
	}

	badImport := &resource.ImportStateResponse{State: stateFor(t, schema, serviceVariableModel{})}
	res.ImportState(ctx, resource.ImportStateRequest{ID: "v1"}, badImport)
	if !badImport.Diagnostics.HasError() {
		t.Fatal("expected a malformed import id to be rejected")
	}

	deleteResp := &resource.DeleteResponse{State: createResp.State}
	res.Delete(ctx, resource.DeleteRequest{State: createResp.State}, deleteResp)
	if deleteResp.Diagnostics.HasError() {
		t.Fatalf("delete: %v", deleteResp.Diagnostics)
	}
	if !deleteCalled {
		t.Fatal("DELETE was not called")
	}
}
