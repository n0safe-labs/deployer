package resources

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/hashicorp/terraform-plugin-framework/resource"
	"github.com/hashicorp/terraform-plugin-framework/types"
)

func serviceWithDomainJSON() string {
	return `{
		"project":{"id":"p1","name":"Shop"},
		"service":{"id":"s1","name":"api","description":null,"type":"application","providerId":"github","builderId":"manual","port":8080,"active":true,"healthCheckPath":null,"sourceUrl":"https://github.com/acme/api.git","branch":"main","image":null,"providerConfig":null,"builderConfig":null,"replicas":1,"resourceLimits":null,"restartPolicy":null,"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"},
		"domains":[{"id":"m1","projectDomainId":"d1","domain":"app.example.com","subdomain":"api","basePath":"/v1","url":"https://api.app.example.com/v1","primary":true,"sslEnabled":true}],
		"attachableDomains":[],"releases":[],"releasesTotal":0,"impact":null,"notChecked":[],"generatedAt":"2026-01-02T00:00:00Z"
	}`
}

func TestServiceDomainResourceLifecycle(t *testing.T) {
	var attachBody map[string]any
	var deleteCalled bool

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/services/s1/domains":
			_ = decodeJSON(r, &attachBody)
			_, _ = w.Write([]byte(`{"id":"m1","url":"https://api.app.example.com/v1","warning":null}`))
		case r.Method == http.MethodGet && r.URL.Path == "/services/s1":
			_, _ = w.Write([]byte(serviceWithDomainJSON()))
		case r.Method == http.MethodDelete && r.URL.Path == "/services/s1/domains/m1":
			deleteCalled = true
			_, _ = w.Write([]byte(`{"ok":true,"message":null}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	res := NewServiceDomainResource().(*serviceDomainResource)
	configureResource(t, res, testProviderData(t, server.URL))
	schema := resourceSchema(t, res)
	ctx := context.Background()

	plan := planFor(t, schema, serviceDomainModel{
		ServiceID:       types.StringValue("s1"),
		ProjectDomainID: types.StringValue("d1"),
		Subdomain:       types.StringValue("api"),
		BasePath:        types.StringValue("/v1"),
		IsPrimary:       types.BoolValue(true),
	})
	createResp := &resource.CreateResponse{State: stateFor(t, schema, serviceDomainModel{})}
	res.Create(ctx, resource.CreateRequest{Plan: plan}, createResp)
	if createResp.Diagnostics.HasError() {
		t.Fatalf("create: %v", createResp.Diagnostics)
	}
	if attachBody["projectDomainId"] != "d1" || attachBody["subdomain"] != "api" || attachBody["basePath"] != "/v1" || attachBody["isPrimary"] != true {
		t.Fatalf("attach body = %#v", attachBody)
	}

	var created serviceDomainModel
	stateModel(t, createResp.State, &created)
	if created.ID.ValueString() != "m1" || created.URL.ValueString() != "https://api.app.example.com/v1" {
		t.Fatalf("created = %+v", created)
	}
	if !created.SSLEnabled.ValueBool() || created.Subdomain.ValueString() != "api" {
		t.Fatalf("read fields = %+v", created)
	}

	importResp := &resource.ImportStateResponse{State: stateFor(t, schema, serviceDomainModel{})}
	res.ImportState(ctx, resource.ImportStateRequest{ID: "s1/m1"}, importResp)
	if importResp.Diagnostics.HasError() {
		t.Fatalf("import: %v", importResp.Diagnostics)
	}
	var imported serviceDomainModel
	stateModel(t, importResp.State, &imported)
	if imported.ID.ValueString() != "m1" || imported.ServiceID.ValueString() != "s1" {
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
