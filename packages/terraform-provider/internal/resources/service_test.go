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

func serviceDetailJSON() string {
	return `{
		"project":{"id":"p1","name":"Shop"},
		"service":{
			"id":"s1","name":"api","description":"the api","type":"application",
			"providerId":"github","builderId":"manual","port":8080,"active":true,
			"healthCheckPath":"/health","sourceUrl":"https://github.com/acme/api.git",
			"branch":"main","image":null,
			"providerConfig":{"sourceUrl":"https://github.com/acme/api.git","branch":"main","dockerfilePath":"Dockerfile"},
			"builderConfig":{"strategy":"rolling","startCommand":"node server.js","args":[],"ports":[8080]},
			"replicas":2,"resourceLimits":{"memory":"512m","cpu":"0.5"},
			"restartPolicy":{"condition":"on-failure"},
			"healthCheckInterval":30,"healthCheckTimeout":10,"healthCheckRetries":3,
			"healthCheckMethod":"GET","healthCheckScheme":"http","healthCheckPort":8080,
			"healthCheckStartPeriod":0,"healthCheckExpectedStatus":200,"healthCheckCommand":null,
			"parentId":null,"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-02T00:00:00Z"
		},
		"domains":[],"attachableDomains":[],"releases":[],"releasesTotal":0,
		"impact":null,"notChecked":[],"generatedAt":"2026-01-02T00:00:00Z"
	}`
}

func TestServiceResourceLifecycle(t *testing.T) {
	var createBody map[string]any
	var patchBody map[string]any
	var moveBody map[string]any
	var deleteCalled bool

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/groups/sync":
			_, _ = w.Write([]byte(`{"groups":[{"id":"g1","parentId":null,"name":"Shop","slug":"shop","path":"shop","projectId":"p1","reserved":false,"depth":1,"services":0,"groups":0}],"services":[]}`))
		case r.Method == http.MethodPost && r.URL.Path == "/groups/tree":
			_, _ = w.Write([]byte(`{"groups":[{"id":"g1","parentId":null,"name":"Shop","slug":"shop","path":"shop","projectId":"p1","reserved":false,"depth":1,"services":1,"groups":0}],"services":[{"id":"s1","groupId":"g1","slug":"api","name":"api","type":"application","providerId":"github","port":8080,"projectId":"p1"}]}`))
		case r.Method == http.MethodPost && r.URL.Path == "/groups/move-service":
			_ = json.NewDecoder(r.Body).Decode(&moveBody)
			_, _ = w.Write([]byte(`{"ok":true}`))
		case r.Method == http.MethodPost && r.URL.Path == "/services":
			_ = json.NewDecoder(r.Body).Decode(&createBody)
			_, _ = w.Write([]byte(`{"id":"s1","name":"api"}`))
		case r.Method == http.MethodGet && r.URL.Path == "/services/s1":
			_, _ = w.Write([]byte(serviceDetailJSON()))
		case r.Method == http.MethodPatch && r.URL.Path == "/services/s1":
			_ = json.NewDecoder(r.Body).Decode(&patchBody)
			_, _ = w.Write([]byte(`{"ok":true,"message":null}`))
		case r.Method == http.MethodDelete && r.URL.Path == "/services/s1":
			deleteCalled = true
			_, _ = w.Write([]byte(`{"ok":true,"message":null}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	res := NewServiceResource().(*serviceResource)
	configureResource(t, res, testProviderData(t, server.URL))
	schema := resourceSchema(t, res)
	ctx := context.Background()

	plan := planFor(t, schema, serviceModel{
		ID:              types.StringNull(),
		ProjectID:       types.StringValue("p1"),
		GroupID:         types.StringNull(),
		Name:            types.StringValue("api"),
		Description:     types.StringValue("the api"),
		Source:          types.StringValue("git"),
		RepositoryURL:   types.StringValue("https://github.com/acme/api.git"),
		Branch:          types.StringValue("main"),
		DockerfilePath:  types.StringValue("Dockerfile"),
		Port:            types.Int64Value(8080),
		Kind:            types.StringNull(),
		Replicas:        types.Int64Null(),
		Active:          types.BoolNull(),
		ComposeProfiles: types.ListNull(types.StringType),
	})
	createResp := &resource.CreateResponse{State: stateFor(t, schema, serviceModel{ComposeProfiles: types.ListNull(types.StringType)})}
	res.Create(ctx, resource.CreateRequest{Plan: plan}, createResp)
	if createResp.Diagnostics.HasError() {
		t.Fatalf("create: %v", createResp.Diagnostics)
	}
	if createBody["groupId"] != "g1" {
		t.Fatalf("create body groupId = %v", createBody["groupId"])
	}
	if createBody["source"] != "git" || createBody["repositoryUrl"] != "https://github.com/acme/api.git" {
		t.Fatalf("create body = %#v", createBody)
	}

	var created serviceModel
	stateModel(t, createResp.State, &created)
	if created.ID.ValueString() != "s1" || created.ProjectID.ValueString() != "p1" {
		t.Fatalf("created = %+v", created)
	}
	if created.GroupID.ValueString() != "g1" {
		t.Fatalf("group = %q", created.GroupID.ValueString())
	}
	if created.Source.ValueString() != "git" || !created.Image.IsNull() {
		t.Fatalf("source/image = %q/%v", created.Source.ValueString(), created.Image)
	}
	if created.Replicas.ValueInt64() != 2 || !created.Active.ValueBool() {
		t.Fatalf("runner = %d/%v", created.Replicas.ValueInt64(), created.Active.ValueBool())
	}
	if created.MemoryLimit.ValueString() != "512m" || created.StartCommand.ValueString() != "node server.js" {
		t.Fatalf("limits/command = %q/%q", created.MemoryLimit.ValueString(), created.StartCommand.ValueString())
	}

	// Update a mixture of direct fields, providerConfig, builderConfig and
	// resourceLimits. The fake records the PATCH body.
	changed := created
	changed.Name = types.StringValue("api-v2")
	changed.Branch = types.StringValue("release")
	changed.StartCommand = types.StringValue("node new.js")
	changed.MemoryLimit = types.StringValue("1g")
	changed.Replicas = types.Int64Value(3)
	changed.Active = types.BoolValue(false)
	updateResp := &resource.UpdateResponse{State: stateFor(t, schema, serviceModel{ComposeProfiles: types.ListNull(types.StringType)})}
	res.Update(ctx, resource.UpdateRequest{
		Plan:  planFor(t, schema, changed),
		State: createResp.State,
	}, updateResp)
	if updateResp.Diagnostics.HasError() {
		t.Fatalf("update: %v", updateResp.Diagnostics)
	}
	if patchBody["name"] != "api-v2" || patchBody["replicas"] != float64(3) || patchBody["active"] != false {
		t.Fatalf("patch body = %#v", patchBody)
	}
	providerConfig, _ := patchBody["providerConfig"].(map[string]any)
	if providerConfig["branch"] != "release" {
		t.Fatalf("providerConfig = %#v", providerConfig)
	}
	builderConfig, _ := patchBody["builderConfig"].(map[string]any)
	if builderConfig["startCommand"] != "node new.js" {
		t.Fatalf("builderConfig = %#v", builderConfig)
	}
	limits, _ := patchBody["resourceLimits"].(map[string]any)
	if limits["memory"] != "1g" || limits["cpu"] != "0.5" {
		t.Fatalf("resourceLimits = %#v", limits)
	}

	// A group change uses the dedicated move endpoint.
	moved := created
	moved.GroupID = types.StringValue("g2")
	// The server has no /groups/tree with g2; Update reads the service back and
	// keeps the old group because the read only resolves a null group. That is
	// fine for this request-shape assertion.
	moveResp := &resource.UpdateResponse{State: stateFor(t, schema, serviceModel{ComposeProfiles: types.ListNull(types.StringType)})}
	res.Update(ctx, resource.UpdateRequest{
		Plan:  planFor(t, schema, moved),
		State: createResp.State,
	}, moveResp)
	if moveResp.Diagnostics.HasError() {
		t.Fatalf("move update: %v", moveResp.Diagnostics)
	}
	if moveBody["groupId"] != "g2" || moveBody["serviceId"] != "s1" {
		t.Fatalf("move body = %#v", moveBody)
	}

	deleteResp := &resource.DeleteResponse{State: createResp.State}
	res.Delete(ctx, resource.DeleteRequest{State: createResp.State}, deleteResp)
	if deleteResp.Diagnostics.HasError() {
		t.Fatalf("delete: %v", deleteResp.Diagnostics)
	}
	if !deleteCalled {
		t.Fatal("DELETE /services/s1 was not called")
	}

	// Import by service id then read; the null group is resolved through the tree.
	importResp := &resource.ImportStateResponse{State: stateFor(t, schema, serviceModel{ComposeProfiles: types.ListNull(types.StringType)})}
	res.ImportState(ctx, resource.ImportStateRequest{ID: "s1"}, importResp)
	if importResp.Diagnostics.HasError() {
		t.Fatalf("import: %v", importResp.Diagnostics)
	}
	var imported serviceModel
	stateModel(t, importResp.State, &imported)
	if imported.ID.ValueString() != "s1" {
		t.Fatalf("imported id = %q", imported.ID.ValueString())
	}
	importRead := &resource.ReadResponse{State: stateFor(t, schema, serviceModel{ComposeProfiles: types.ListNull(types.StringType)})}
	res.Read(ctx, resource.ReadRequest{State: importResp.State}, importRead)
	if importRead.Diagnostics.HasError() {
		t.Fatalf("read after import: %v", importRead.Diagnostics)
	}
	var importedRead serviceModel
	stateModel(t, importRead.State, &importedRead)
	if importedRead.GroupID.ValueString() != "g1" || importedRead.ProjectID.ValueString() != "p1" {
		t.Fatalf("imported read = %+v", importedRead)
	}
}
