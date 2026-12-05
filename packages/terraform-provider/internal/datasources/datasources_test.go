package datasources

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/hashicorp/terraform-plugin-framework/datasource"
	datasourceschema "github.com/hashicorp/terraform-plugin-framework/datasource/schema"
	"github.com/hashicorp/terraform-plugin-framework/tfsdk"
	"github.com/hashicorp/terraform-plugin-framework/types"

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

func configureDataSource(t *testing.T, d datasource.DataSource, data *client.ProviderData) {
	t.Helper()
	configured, ok := d.(datasource.DataSourceWithConfigure)
	if !ok {
		t.Fatalf("%T does not implement DataSourceWithConfigure", d)
	}
	resp := &datasource.ConfigureResponse{}
	configured.Configure(context.Background(), datasource.ConfigureRequest{ProviderData: data}, resp)
	if resp.Diagnostics.HasError() {
		t.Fatalf("configure: %v", resp.Diagnostics)
	}
}

func dataSourceSchema(t *testing.T, d datasource.DataSource) datasourceschema.Schema {
	t.Helper()
	resp := &datasource.SchemaResponse{}
	d.Schema(context.Background(), datasource.SchemaRequest{}, resp)
	if resp.Diagnostics.HasError() {
		t.Fatalf("schema: %v", resp.Diagnostics)
	}
	return resp.Schema
}

func configFor(t *testing.T, schema datasourceschema.Schema, model any) tfsdk.Config {
	t.Helper()
	plan := tfsdk.Plan{Schema: schema}
	if diags := plan.Set(context.Background(), model); diags.HasError() {
		t.Fatalf("config: %v", diags)
	}
	return tfsdk.Config{Schema: schema, Raw: plan.Raw}
}

func TestProjectsDataSource(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/projects" {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write([]byte(`{"items":[
			{"id":"p1","name":"Alpha","description":null,"baseDomain":null,"archived":false,"ownerId":"u1","services":2,"environments":1,"members":1,"latestRelease":null,"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"},
			{"id":"p2","name":"Beta","description":"b","baseDomain":"apps.example.com","archived":true,"ownerId":"u1","services":0,"environments":0,"members":1,"latestRelease":{"id":"r1","status":"failed","createdAt":"2026-01-02T00:00:00Z"},"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-02T00:00:00Z"}
		],"total":2}`))
	}))
	defer server.Close()

	d := NewProjectsDataSource()
	configureDataSource(t, d, testProviderData(t, server.URL))
	schema := dataSourceSchema(t, d)
	config := configFor(t, schema, projectsModel{Search: types.StringNull(), Projects: types.ListNull(projectSummaryObjectType())})
	resp := &datasource.ReadResponse{State: tfsdk.State{Schema: schema}}
	d.Read(context.Background(), datasource.ReadRequest{Config: config}, resp)
	if resp.Diagnostics.HasError() {
		t.Fatalf("read: %v", resp.Diagnostics)
	}
	var state projectsModel
	if diags := resp.State.Get(context.Background(), &state); diags.HasError() {
		t.Fatalf("state: %v", diags)
	}
	var rows []projectSummaryModel
	if diags := state.Projects.ElementsAs(context.Background(), &rows, false); diags.HasError() {
		t.Fatalf("elements: %v", diags)
	}
	if len(rows) != 2 || rows[0].Name.ValueString() != "Alpha" || rows[1].LatestReleaseStatus.ValueString() != "failed" {
		t.Fatalf("rows = %+v", rows)
	}
}

func TestDomainsDataSourceProject(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/projects/p1" {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write([]byte(`{"project":{"id":"p1","name":"Alpha","description":null,"baseDomain":null,"archived":false,"ownerId":"u1","services":0,"environments":0,"members":1,"latestRelease":null,"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"},"viewerId":"u1","viewerIsOwner":true,"services":[],"environments":[],"domains":[{"id":"d1","domain":"app.example.com","verification":"verified","verificationMethod":"txt_record","verificationToken":"tok","primary":true,"allowedSubdomains":["api"],"verifiedAt":null,"lastCheckedAt":null}],"notChecked":[],"generatedAt":"2026-01-01T00:00:00Z"}`))
	}))
	defer server.Close()

	d := NewDomainsDataSource()
	configureDataSource(t, d, testProviderData(t, server.URL))
	schema := dataSourceSchema(t, d)
	config := configFor(t, schema, domainsDataSourceModel{ProjectID: types.StringValue("p1"), Domains: types.ListNull(domainObjectType())})
	resp := &datasource.ReadResponse{State: tfsdk.State{Schema: schema}}
	d.Read(context.Background(), datasource.ReadRequest{Config: config}, resp)
	if resp.Diagnostics.HasError() {
		t.Fatalf("read: %v", resp.Diagnostics)
	}
	var state domainsDataSourceModel
	if diags := resp.State.Get(context.Background(), &state); diags.HasError() {
		t.Fatalf("state: %v", diags)
	}
	var rows []domainModel
	if diags := state.Domains.ElementsAs(context.Background(), &rows, false); diags.HasError() {
		t.Fatalf("elements: %v", diags)
	}
	if len(rows) != 1 || rows[0].Kind.ValueString() != "project" || rows[0].Domain.ValueString() != "app.example.com" {
		t.Fatalf("rows = %+v", rows)
	}
}

func TestDomainsDataSourceRequiresOneSelector(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{}`))
	}))
	defer server.Close()

	d := NewDomainsDataSource()
	configureDataSource(t, d, testProviderData(t, server.URL))
	schema := dataSourceSchema(t, d)
	config := configFor(t, schema, domainsDataSourceModel{ProjectID: types.StringNull(), ServiceID: types.StringNull(), Domains: types.ListNull(domainObjectType())})
	resp := &datasource.ReadResponse{State: tfsdk.State{Schema: schema}}
	d.Read(context.Background(), datasource.ReadRequest{Config: config}, resp)
	if !resp.Diagnostics.HasError() {
		t.Fatal("expected a selector error")
	}
}

func TestNodesDataSource(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/fleet/overview" {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write([]byte(`{"nodes":[{"id":"n1","swarmNodeId":"sw1","name":"worker-1","hostname":"worker-1","serverUrl":null,"presence":"online","scheduling":"schedulable","role":"worker","isMaster":false,"isIngress":false,"platformRole":"worker","labels":{"tier":"edge"},"revoked":false,"engineState":"active","lastSeenAt":"2026-01-01T00:00:00Z","agentVersion":"1.0.0","cpuUsage":0.25,"memoryUsage":0.5,"runningContainers":3,"ceilingCpuMillicores":2000,"ceilingMemoryMb":4096,"committedCpuMillicores":500,"committedMemoryMb":1024,"committedServices":2,"actions":[]}],"cluster":null,"pendingAdmissions":0,"notChecked":[],"generatedAt":"2026-01-01T00:00:00Z"}`))
	}))
	defer server.Close()

	d := NewNodesDataSource()
	configureDataSource(t, d, testProviderData(t, server.URL))
	schema := dataSourceSchema(t, d)
	config := configFor(t, schema, nodesDataSourceModel{NodeID: types.StringNull(), Nodes: types.ListNull(nodeObjectType())})
	resp := &datasource.ReadResponse{State: tfsdk.State{Schema: schema}}
	d.Read(context.Background(), datasource.ReadRequest{Config: config}, resp)
	if resp.Diagnostics.HasError() {
		t.Fatalf("read: %v", resp.Diagnostics)
	}
	var state nodesDataSourceModel
	if diags := resp.State.Get(context.Background(), &state); diags.HasError() {
		t.Fatalf("state: %v", diags)
	}
	var rows []nodeModel
	if diags := state.Nodes.ElementsAs(context.Background(), &rows, false); diags.HasError() {
		t.Fatalf("elements: %v", diags)
	}
	if len(rows) != 1 || rows[0].Name.ValueString() != "worker-1" || rows[0].Labels.IsNull() {
		t.Fatalf("rows = %+v", rows)
	}
}
