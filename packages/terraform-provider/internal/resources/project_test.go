package resources

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/hashicorp/terraform-plugin-framework/resource"
	"github.com/hashicorp/terraform-plugin-framework/types"
)

func projectDetailJSON() string {
	return `{
		"project": {
			"id":"p1","name":"demo","description":"a project","baseDomain":"apps.example.com",
			"archived":false,"ownerId":"u1","services":2,"environments":1,"members":3,
			"latestRelease":{"id":"r1","status":"success","createdAt":"2026-01-01T00:00:00Z"},
			"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-02T00:00:00Z"
		},
		"viewerId":"u1","viewerIsOwner":true,"services":[],"environments":[],"domains":[],
		"notChecked":[],"generatedAt":"2026-01-02T00:00:00Z"
	}`
}

func TestProjectResourceLifecycle(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/projects":
			_, _ = w.Write([]byte(`{"id":"p1","name":"demo"}`))
		case r.Method == http.MethodGet && r.URL.Path == "/projects/p1":
			_, _ = w.Write([]byte(projectDetailJSON()))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	res := NewProjectResource().(*projectResource)
	configureResource(t, res, testProviderData(t, server.URL))
	schema := resourceSchema(t, res)
	ctx := context.Background()

	plan := planFor(t, schema, projectModel{
		ID:             types.StringNull(),
		Name:           types.StringValue("demo"),
		Description:    types.StringValue("a project"),
		BaseDomain:     types.StringValue("apps.example.com"),
		DeletionPolicy: types.StringValue("error"),
	})
	createResp := &resource.CreateResponse{State: stateFor(t, schema, projectModel{})}
	res.Create(ctx, resource.CreateRequest{Plan: plan}, createResp)
	if createResp.Diagnostics.HasError() {
		t.Fatalf("create: %v", createResp.Diagnostics)
	}

	var created projectModel
	stateModel(t, createResp.State, &created)
	if created.ID.ValueString() != "p1" || created.Name.ValueString() != "demo" {
		t.Fatalf("created = %+v", created)
	}
	if created.Services.ValueInt64() != 2 || created.Environments.ValueInt64() != 1 {
		t.Fatalf("counts = %d/%d", created.Services.ValueInt64(), created.Environments.ValueInt64())
	}
	if created.LatestReleaseID.ValueString() != "r1" {
		t.Fatalf("latest release = %q", created.LatestReleaseID.ValueString())
	}

	readResp := &resource.ReadResponse{State: stateFor(t, schema, projectModel{})}
	res.Read(ctx, resource.ReadRequest{State: createResp.State}, readResp)
	if readResp.Diagnostics.HasError() {
		t.Fatalf("read: %v", readResp.Diagnostics)
	}

	// An update to a project field is refused because the public API has no
	// project PATCH.
	changed := created
	changed.Name = types.StringValue("renamed")
	updateResp := &resource.UpdateResponse{State: stateFor(t, schema, projectModel{})}
	res.Update(ctx, resource.UpdateRequest{
		Plan:  planFor(t, schema, changed),
		State: createResp.State,
	}, updateResp)
	if !updateResp.Diagnostics.HasError() {
		t.Fatal("expected project update to be refused")
	}
	if !strings.Contains(strings.ToLower(updateResp.Diagnostics.Errors()[0].Detail()), "create-only") {
		t.Fatalf("update diagnostic = %q", updateResp.Diagnostics.Errors()[0].Detail())
	}

	// Destroy with the default policy refuses to claim a deletion the API cannot do.
	deleteResp := &resource.DeleteResponse{State: createResp.State}
	res.Delete(ctx, resource.DeleteRequest{State: createResp.State}, deleteResp)
	if !deleteResp.Diagnostics.HasError() {
		t.Fatal("expected default destroy to be refused")
	}

	// abandon removes only Terraform state.
	abandon := created
	abandon.DeletionPolicy = types.StringValue("abandon")
	abandonState := stateFor(t, schema, abandon)
	abandonResp := &resource.DeleteResponse{State: abandonState}
	res.Delete(ctx, resource.DeleteRequest{State: abandonState}, abandonResp)
	if abandonResp.Diagnostics.HasError() {
		t.Fatalf("abandon: %v", abandonResp.Diagnostics)
	}
	if !abandonResp.State.Raw.IsNull() {
		t.Fatalf("abandon did not clear state: %v", abandonResp.State.Raw)
	}

	// Import sets the id, and a following read fills the row.
	importResp := &resource.ImportStateResponse{State: stateFor(t, schema, projectModel{})}
	res.ImportState(ctx, resource.ImportStateRequest{ID: "p1"}, importResp)
	if importResp.Diagnostics.HasError() {
		t.Fatalf("import: %v", importResp.Diagnostics)
	}
	var imported projectModel
	stateModel(t, importResp.State, &imported)
	if imported.ID.ValueString() != "p1" {
		t.Fatalf("imported id = %q", imported.ID.ValueString())
	}
	importRead := &resource.ReadResponse{State: stateFor(t, schema, projectModel{})}
	res.Read(ctx, resource.ReadRequest{State: importResp.State}, importRead)
	if importRead.Diagnostics.HasError() {
		t.Fatalf("read after import: %v", importRead.Diagnostics)
	}
}

func TestProjectResourceCreateError(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusConflict)
		_, _ = w.Write([]byte(`{"defined":true,"code":"CONFLICT","message":"name taken","data":{"statusCode":409,"code":"CONFLICT","message":"name taken"}}`))
	}))
	defer server.Close()

	res := NewProjectResource().(*projectResource)
	configureResource(t, res, testProviderData(t, server.URL))
	schema := resourceSchema(t, res)
	plan := planFor(t, schema, projectModel{
		Name:           types.StringValue("demo"),
		DeletionPolicy: types.StringValue("error"),
	})
	resp := &resource.CreateResponse{State: stateFor(t, schema, projectModel{})}
	res.Create(context.Background(), resource.CreateRequest{Plan: plan}, resp)
	if !resp.Diagnostics.HasError() {
		t.Fatal("expected create error")
	}
	if !strings.Contains(resp.Diagnostics.Errors()[0].Detail(), "name taken") {
		t.Fatalf("diagnostic = %q", resp.Diagnostics.Errors()[0].Detail())
	}
}
