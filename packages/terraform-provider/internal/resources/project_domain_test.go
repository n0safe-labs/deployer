package resources

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/hashicorp/terraform-plugin-framework/resource"
	"github.com/hashicorp/terraform-plugin-framework/types"
)

func projectWithDomainJSON() string {
	return `{
		"project":{"id":"p1","name":"demo","description":null,"baseDomain":null,"archived":false,"ownerId":"u1","services":0,"environments":1,"members":1,"latestRelease":null,"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"},
		"viewerId":"u1","viewerIsOwner":true,"services":[],"environments":[],
		"domains":[{"id":"d1","domain":"app.example.com","verification":"verified","verificationMethod":"txt_record","verificationToken":"txt-token","primary":true,"allowedSubdomains":["api"],"verifiedAt":"2026-01-02T00:00:00Z","lastCheckedAt":"2026-01-02T00:00:00Z"}],
		"notChecked":[],"generatedAt":"2026-01-02T00:00:00Z"
	}`
}

func TestProjectDomainResourceLifecycle(t *testing.T) {
	var addBody map[string]any
	var verifyCalled, deleteCalled bool

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/projects/p1/domains":
			_ = decodeJSON(r, &addBody)
			_, _ = w.Write([]byte(`{"id":"d1","domain":"app.example.com","method":"txt_record","recordName":"_deployer.app.example.com","recordValue":"txt-token","instructions":"add the TXT record"}`))
		case r.Method == http.MethodPost && r.URL.Path == "/projects/p1/domains/d1/verify":
			verifyCalled = true
			_, _ = w.Write([]byte(`{"verified":true,"message":"verified"}`))
		case r.Method == http.MethodGet && r.URL.Path == "/projects/p1":
			_, _ = w.Write([]byte(projectWithDomainJSON()))
		case r.Method == http.MethodDelete && r.URL.Path == "/projects/p1/domains/d1":
			deleteCalled = true
			_, _ = w.Write([]byte(`{"ok":true,"message":null}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	res := NewProjectDomainResource().(*projectDomainResource)
	configureResource(t, res, testProviderData(t, server.URL))
	schema := resourceSchema(t, res)
	ctx := context.Background()

	plan := planFor(t, schema, projectDomainModel{
		ProjectID:          types.StringValue("p1"),
		Domain:             types.StringValue("app.example.com"),
		VerificationMethod: types.StringValue("txt_record"),
		IsPrimary:          types.BoolValue(true),
		VerifyOnCreate:     types.BoolValue(true),
		AllowedSubdomains:  types.ListNull(types.StringType),
	})
	createResp := &resource.CreateResponse{State: stateFor(t, schema, projectDomainModel{AllowedSubdomains: types.ListNull(types.StringType)})}
	res.Create(ctx, resource.CreateRequest{Plan: plan}, createResp)
	if createResp.Diagnostics.HasError() {
		t.Fatalf("create: %v", createResp.Diagnostics)
	}
	if addBody["domain"] != "app.example.com" || addBody["verificationMethod"] != "txt_record" || addBody["isPrimary"] != true {
		t.Fatalf("add body = %#v", addBody)
	}
	if !verifyCalled {
		t.Fatal("verify_on_create did not call the verify endpoint")
	}

	var created projectDomainModel
	stateModel(t, createResp.State, &created)
	if created.ID.ValueString() != "d1" || created.Verification.ValueString() != "verified" {
		t.Fatalf("created = %+v", created)
	}
	if created.RecordName.ValueString() != "_deployer.app.example.com" || created.Instructions.ValueString() != "add the TXT record" {
		t.Fatalf("create-only fields = %+v", created)
	}
	if created.IsPrimary.ValueBool() != true || created.VerificationToken.ValueString() != "txt-token" {
		t.Fatalf("verified fields = %+v", created)
	}

	readResp := &resource.ReadResponse{State: stateFor(t, schema, projectDomainModel{AllowedSubdomains: types.ListNull(types.StringType)})}
	res.Read(ctx, resource.ReadRequest{State: createResp.State}, readResp)
	if readResp.Diagnostics.HasError() {
		t.Fatalf("read: %v", readResp.Diagnostics)
	}

	importResp := &resource.ImportStateResponse{State: stateFor(t, schema, projectDomainModel{AllowedSubdomains: types.ListNull(types.StringType)})}
	res.ImportState(ctx, resource.ImportStateRequest{ID: "p1/d1"}, importResp)
	if importResp.Diagnostics.HasError() {
		t.Fatalf("import: %v", importResp.Diagnostics)
	}
	var imported projectDomainModel
	stateModel(t, importResp.State, &imported)
	if imported.ID.ValueString() != "d1" || imported.ProjectID.ValueString() != "p1" {
		t.Fatalf("imported = %+v", imported)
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
