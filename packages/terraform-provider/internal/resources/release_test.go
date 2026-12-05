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

func releaseDetailJSON() string {
	return `{
		"id":"r1","name":"api-1","serviceId":"s1","serviceName":"api","projectId":"p1","projectName":"Shop",
		"environment":"production","status":"building","source":"github","branch":"main","commit":"abcdef",
		"pullRequestNumber":null,"fileName":null,"image":"acme/api:latest","imageDigest":null,
		"domainUrl":null,"accessUrl":null,"triggeredBy":"u1","createdAt":"2026-01-01T00:00:00Z",
		"finishedAt":null,"durationMs":null,"progressPercent":40,"summary":null,
		"inFlight":true,"canCancel":true,"canRetry":false,
		"repositoryUrl":"https://github.com/acme/api.git","healthCheckUrl":null,"errorMessage":null,
		"etaSeconds":null,"containerId":null,"notChecked":[]
	}`
}

func TestReleaseResourceLifecycle(t *testing.T) {
	var triggerBody map[string]any
	var cancelCalled bool

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/releases":
			_ = decodeJSON(r, &triggerBody)
			_, _ = w.Write([]byte(`{"releaseId":"r1","status":"queued","message":"release queued"}`))
		case r.Method == http.MethodGet && r.URL.Path == "/releases/run/r1":
			_, _ = w.Write([]byte(releaseDetailJSON()))
		case r.Method == http.MethodPost && r.URL.Path == "/releases/run/r1/cancel":
			cancelCalled = true
			_, _ = w.Write([]byte(`{"id":"r1","message":"cancelled"}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	res := NewReleaseResource().(*releaseResource)
	configureResource(t, res, testProviderData(t, server.URL))
	schema := resourceSchema(t, res)
	ctx := context.Background()

	plan := planFor(t, schema, releaseModel{
		ServiceID: types.StringValue("s1"),
		Branch:    types.StringValue("main"),
	})
	createResp := &resource.CreateResponse{State: stateFor(t, schema, releaseModel{})}
	res.Create(ctx, resource.CreateRequest{Plan: plan}, createResp)
	if createResp.Diagnostics.HasError() {
		t.Fatalf("create: %v", createResp.Diagnostics)
	}
	if triggerBody["serviceId"] != "s1" || triggerBody["branch"] != "main" {
		t.Fatalf("trigger body = %#v", triggerBody)
	}
	var created releaseModel
	stateModel(t, createResp.State, &created)
	if created.ID.ValueString() != "r1" || created.Status.ValueString() != "building" {
		t.Fatalf("created = %+v", created)
	}
	if created.Message.ValueString() != "release queued" {
		t.Fatalf("message = %q", created.Message.ValueString())
	}
	if !created.InFlight.ValueBool() || !created.CanCancel.ValueBool() {
		t.Fatalf("flight flags = %+v", created)
	}

	readResp := &resource.ReadResponse{State: stateFor(t, schema, releaseModel{})}
	res.Read(ctx, resource.ReadRequest{State: createResp.State}, readResp)
	if readResp.Diagnostics.HasError() {
		t.Fatalf("read: %v", readResp.Diagnostics)
	}
	var read releaseModel
	stateModel(t, readResp.State, &read)
	if read.Message.ValueString() != "release queued" {
		t.Fatalf("read lost the trigger message: %q", read.Message.ValueString())
	}

	importResp := &resource.ImportStateResponse{State: stateFor(t, schema, releaseModel{})}
	res.ImportState(ctx, resource.ImportStateRequest{ID: "r1"}, importResp)
	if importResp.Diagnostics.HasError() {
		t.Fatalf("import: %v", importResp.Diagnostics)
	}

	deleteResp := &resource.DeleteResponse{State: createResp.State}
	res.Delete(ctx, resource.DeleteRequest{State: createResp.State}, deleteResp)
	if deleteResp.Diagnostics.HasError() {
		t.Fatalf("delete: %v", deleteResp.Diagnostics)
	}
	if !cancelCalled {
		t.Fatal("cancel was not called for an in-flight release")
	}

	// Destroy always asks the API to cancel; a terminal release answers 409,
	// which the resource ignores.
	cancelCalled = false
	terminal := created
	terminal.InFlight = types.BoolValue(false)
	terminalState := stateFor(t, schema, terminal)
	terminalResp := &resource.DeleteResponse{State: terminalState}
	res.Delete(ctx, resource.DeleteRequest{State: terminalState}, terminalResp)
	if terminalResp.Diagnostics.HasError() {
		t.Fatalf("terminal delete: %v", terminalResp.Diagnostics)
	}
	if !cancelCalled {
		t.Fatal("destroy did not ask the API to cancel")
	}
}

func TestReleaseResourceCancelConflictIsIgnored(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && r.URL.Path == "/releases/run/r1/cancel" {
			w.WriteHeader(http.StatusConflict)
			_, _ = w.Write([]byte(`{"defined":true,"code":"CONFLICT","message":"release already finished"}`))
			return
		}
		http.NotFound(w, r)
	}))
	defer server.Close()

	res := NewReleaseResource().(*releaseResource)
	configureResource(t, res, testProviderData(t, server.URL))
	schema := resourceSchema(t, res)
	state := stateFor(t, schema, releaseModel{
		ID:        types.StringValue("r1"),
		ServiceID: types.StringValue("s1"),
		InFlight:  types.BoolValue(true),
	})
	resp := &resource.DeleteResponse{State: state}
	res.Delete(context.Background(), resource.DeleteRequest{State: state}, resp)
	if resp.Diagnostics.HasError() {
		t.Fatalf("conflict should be ignored: %v", resp.Diagnostics)
	}
}

func TestReleaseTriggerBodyOmitsEmptyFields(t *testing.T) {
	var body map[string]any
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/releases":
			_ = json.NewDecoder(r.Body).Decode(&body)
			_, _ = w.Write([]byte(`{"releaseId":"r1","status":"queued","message":"ok"}`))
		case r.Method == http.MethodGet && r.URL.Path == "/releases/run/r1":
			_, _ = w.Write([]byte(releaseDetailJSON()))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	res := NewReleaseResource().(*releaseResource)
	configureResource(t, res, testProviderData(t, server.URL))
	schema := resourceSchema(t, res)
	plan := planFor(t, schema, releaseModel{ServiceID: types.StringValue("s1")})
	resp := &resource.CreateResponse{State: stateFor(t, schema, releaseModel{})}
	res.Create(context.Background(), resource.CreateRequest{Plan: plan}, resp)
	if resp.Diagnostics.HasError() {
		t.Fatalf("create: %v", resp.Diagnostics)
	}
	if len(body) != 1 || body["serviceId"] != "s1" {
		t.Fatalf("body = %#v", body)
	}
}
