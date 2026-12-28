/**
 * WHICH SERVICE OWNS WHICH TABLE.
 *
 * ── WHAT THIS IS FOR ────────────────────────────────────────────────────────
 * The services are split by domain, and the reason for that split is that each table
 * should have exactly ONE writer. Nothing enforced it: the schema is one package, so
 * any service can import any table, and the first cross-domain write would be
 * invisible in review — it looks exactly like a normal query.
 *
 * This registry makes ownership a declared fact with a test behind it
 * (`table-ownership.spec.ts`), so the answer to "may identity touch `deployments`?" is
 * a lookup rather than an opinion. Adding a table without claiming it fails the build;
 * claiming one twice fails the build.
 *
 * ── WHY THIS IS NOT ENFORCED BY PACKAGE BOUNDARIES ─────────────────────────
 * The obvious enforcement is one schema package per service, so `@deployer/svc-identity`
 * physically could not import `deployments`. It cannot work yet:
 *
 *  1. `packages/auth` sits BELOW the services and needs the auth tables. Moving those
 *     tables into `identity` would make the dependency `auth → identity → auth`.
 *
 * A registry plus a test gets the same guarantee — one writer per table, checked on
 * every commit — without that problem. (A second obstacle, the monolith reading every
 * table, went away when it was removed; the split is now only blocked by the auth cycle.)
 *
 * ── ONE OWNER PER TABLE ─────────────────────────────────────────────────────
 * Every domain/platform table has exactly ONE owner in `TABLE_OWNERSHIP`; that owner
 * is the only service permitted to mutate it. The single write exception is explicit
 * rather than implied:
 *
 *  - `INFRASTRUCTURE_TABLES` is platform infrastructure with no domain owner (the
 *    local outbox and its delivery bookkeeping), readable and writable by any
 *    service that participates in the transaction.
 *
 * `platform` is the sole physical owner and writer of every platform table,
 * including `audit_legal_holds` and `retention_enforcement_runs`. Identity's
 * auth_audit legal holds and retention runs go through orchestrator/platform
 * contracts (`PlatformControlStore`), never direct SQL.
 *
 * The boundary that matters is writing, not reading: cross-owner reads go through
 * peer read contracts, never through direct cross-owner SQL.
 */

/** The services that own tables, plus `platform` for app-wide bookkeeping. */
export type TableOwner =
    | 'identity' // users, credentials, notifications, analytics
    | 'project' // projects, services, domains, environments
    | 'runtime' // deployments, docker, runners
    | 'fleet' // cluster, nodes, providers, reachability
    | 'health' // probes and their history
    | 'jobs' // platform-owned durable job queue
    | 'platform' // app-wide config, versions, schema bookkeeping

/**
 * Infrastructure tables that EVERY service may read AND write, by design.
 *
 * `TABLE_OWNERSHIP` models a domain row with one authoritative decider, which is the
 * right model for `deployments` or `projects`. It does not fit the outbox: a
 * transactional outbox has to be written by whichever service commits the business
 * change, INSIDE that service's transaction, or it stops being transactional.
 *
 * Marking it `runtime` and adding readers would state something false — project and
 * runtime both insert into it — and would leak the runtime owner barrel into every
 * service for a row that has nothing to do with runtime's domain. These are therefore
 * modelled as what they are: platform infrastructure that any owner may use, with the
 * caveat that they carry no domain meaning of their own.
 */
export const INFRASTRUCTURE_TABLES: readonly {
    readonly table: string
    readonly reason: string
}[] = [
    {
        table: 'local_event_outbox',
        reason: "a transactional outbox is written by the service making the business change, in the same transaction, and drained by whichever process runs the dispatcher. Restricting the writer to one service would force every other service's events through a network hop and lose atomicity with the row that caused them.",
    },
    {
        table: 'event_consumer_deliveries',
        reason: 'per-consumer delivery bookkeeping for the same transactional outbox: the dispatcher records which consumer has seen an event, whoever emitted it.',
    },
    {
        table: 'event_consumer_cursors',
        reason: 'per-consumer outbox positions are advanced by whichever process runs the dispatcher, for every service that registers a consumer; a single domain owner would put the cursor behind a network hop from the consumer it belongs to.',
    },
    {
        table: 'event_consumer_dead_letters',
        reason: 'the replay evidence for those cursors: written by the process that gave up and read by the operator replay path, independent of which service emitted the event.',
    },
]

/**
 * Every table, and the service that owns it.
 *
 * Keys are the SQL table names (not the exported camelCase symbols) because that is
 * what appears in a query plan, a migration and an error message — the three places
 * somebody will actually be looking when they consult this.
 */
export const TABLE_OWNERSHIP: Readonly<Record<string, TableOwner>> = {
    // ── identity: who a person is, and reaching them ─────────────────────────
    user: 'identity',
    session: 'identity',
    account: 'identity',
    verification: 'identity',
    apikey: 'identity',
    sso_providers: 'identity',
    scim_tokens: 'identity',
    scim_users: 'identity',
    scim_groups: 'identity',
    auth_email_outbox: 'identity',
    auth_email_deliveries: 'identity',
    auth_mfa_policy: 'identity',
    passkey: 'identity',
    two_factor: 'identity',
    device_code: 'identity',
    platform_invite: 'identity',
    user_vapid_keys: 'identity',
    push_subscription: 'identity',
    role_rules: 'identity',
    access_requests: 'identity',
    access_request_votes: 'identity',
    authz_epoch: 'identity',
    authz_roles: 'identity',
    authz_grants: 'identity',
    authz_policies: 'identity',
    authz_grant_conditions: 'identity',
    authz_role_templates: 'identity',
    authz_decisions: 'identity',
    auth_audit_events: 'identity',
    roles: 'identity',
    organization: 'identity',
    organization_member: 'identity',
    organization_invitation: 'identity',
    organization_role_binding: 'identity',
    step_up_events: 'identity',
    analytics_reports: 'identity',
    analytics_report_configs: 'identity',
    analytics_report_deliveries: 'identity',
    invitations: 'identity',
    notification_channels: 'identity',
    notification_incidents: 'identity',
    notification_deliveries: 'identity',
    // On-call schedules and escalation policies are part of the notification
    // domain: identity hosts the worker and the push adapter, and the BFF reaches
    // acknowledgement/recovery stop state through identity internal contracts.
    on_call_schedules: 'identity',
    on_call_schedule_members: 'identity',
    on_call_overrides: 'identity',
    notification_escalation_policies: 'identity',
    notification_escalation_steps: 'identity',
    notification_incident_escalations: 'identity',
    notification_escalation_events: 'identity',
    notification_preferences: 'identity',
    alert_rules: 'identity',
    alert_rule_states: 'identity',
    alert_silences: 'identity',
    notification_digest_queue: 'identity',
    maintenance_windows: 'identity',

    // ── project: the aggregate an operator creates first ─────────────────────
    projects: 'project',
    services: 'project',
    service_patches: 'project',
    service_dependencies: 'project',
    service_release_policies: 'project',
    service_compose_reviews: 'project',
    secret_scan_findings: 'project',
    project_collaborators: 'project',
    project_domains: 'project',
    domain_certificates: 'project',
    service_domain_mappings: 'project',
    project_scan_config: 'project',
    environments: 'project',
    environment_services: 'project',
    service_environments: 'project',
    environment_variables: 'project',
    // C07: declarative plan/apply history, secret references and the
    // environment matrix. Project owns the declarations; secret values stay in
    // the sealed store and are only referenced here.
    declarative_plans: 'project',
    secret_references: 'project',
    environment_matrix_rows: 'project',
    environment_templates: 'project',
    environment_access_logs: 'project',
    variable_templates: 'project',
    variable_groups: 'project',
    variable_group_variables: 'project',
    variable_group_attachments: 'project',
    config_files: 'project',
    route_configs: 'project',
    domain_configs: 'project',
    service_config_references: 'project',
    api_keys: 'project',
    webhooks: 'project',
    config_revisions: 'project',
    deployment_templates: 'project',
    template_catalogue_state: 'project',
    template_installations: 'project',

    // ── fleet: the node's network and ingress reality ──────────────────────
    ingress_lane_publications: 'fleet',
    traffic_policy_reports: 'fleet',
    preview_environments: 'fleet',
    middleware_definitions: 'fleet',
    middleware_values: 'fleet',
    middleware_chains: 'fleet',
    middleware_chain_entries: 'fleet',
    ingress_config_snapshots: 'fleet',

    // ── runtime: what is running, and where it came from ────────────────────
    deployments: 'runtime',
    deployment_logs: 'runtime',
    deployment_trigger_events: 'runtime',
    deployment_schedule_states: 'runtime',
    workload_egress_enforcements: 'runtime',
    // The promotion ledger is written by the runtime when it accepts a promotion
    // (it owns the deployment that results); the project schema keeps the table
    // beside environments because its FKs are environment/service ids.
    environment_promotions: 'runtime',
    // Outbound log drains: config + the batch delivery ledger. The log rows stay in
    // deployment_logs; a failure here never touches them.
    log_drains: 'runtime',
    log_drain_deliveries: 'runtime',
    deployment_streams: 'runtime',
    deployment_rollbacks: 'runtime',
    deployment_rules: 'runtime',
    deployment_cache: 'runtime',
    docker_image_security_scans: 'runtime',
    docker_image_security_scan_history: 'runtime',
    docker_image_security_lifecycle: 'runtime',
    docker_image_sboms: 'runtime',
    docker_runtime_activities: 'runtime',
    deployment_queue_jobs: 'runtime',
    deployment_manifests: 'runtime',
    deployment_jobs: 'runtime',
    // C08: the durable managed-database lifecycle ledger. One row per create /
    // resize / engine upgrade / backup / restore / credential rotation / delete
    // attempt, with a typed status and error code. `database_id` is SET NULL so
    // the row that records a delete survives the row it deleted.
    database_operations: 'runtime',
    // C08: object-storage bucket policy + per-key credential metadata. The policy
    // row is `applied` only after the S3/MinIO backend accepted the document; the
    // credential row carries no secret (the sealed envelope stays write-only on
    // `storage_buckets`).
    bucket_policies: 'runtime',
    bucket_credentials: 'runtime',
    // C08: the per-attempt schedule ledger and its bounded log chunks. Written by
    // the executor before/after each container attempt; cascades with the run.
    schedule_run_logs: 'runtime',
    schedule_run_attempts: 'runtime',
    // C05: the build attempt/artifact/log ledger and per-project registry
    // credentials. Runtime runs the builder and writes each attempt before the
    // image exists; secrets stay in the sealed credential row.
    build_attempts: 'runtime',
    build_artifacts: 'runtime',
    build_log_chunks: 'runtime',
    project_registry_credentials: 'runtime',
    deployment_dead_letter_jobs: 'runtime',
    deployment_approvals: 'runtime',
    deployment_approval_votes: 'runtime',
    deployment_runs: 'runtime',
    deployment_run_resources: 'runtime',
    image_project_membership: 'runtime',
    managed_databases: 'runtime',
    storage_buckets: 'runtime',
    storage_bucket_usage_samples: 'runtime',
    database_branches: 'runtime',
    database_backup_schedules: 'runtime',
    database_backup_executions: 'runtime',
    // PITR (design 44 phases 1–2): archive config, physical bases, WAL segments and
    // verified restore points. Separate from the logical backup tables above.
    database_pitr_config: 'runtime',
    database_base_backups: 'runtime',
    database_wal_segments: 'runtime',
    database_restore_points: 'runtime',
    // Streaming replication (design 44 phase 4): one set per database, its members
    // and the fencing/promotion audit trail.
    database_replica_sets: 'runtime',
    database_replica_members: 'runtime',
    database_replica_set_events: 'runtime',
    // Scheduled one-shot workloads of a service: configuration + the run ledger.
    service_schedules: 'runtime',
    service_schedule_runs: 'runtime',
    // B09: executable runbooks. The runtime is the process that executes the
    // actions, so it owns the book, its ordered actions, the runs, the per-action
    // outcomes, the approval gate and the append-only audit trail.
    runbooks: 'runtime',
    runbook_actions: 'runtime',
    runbook_runs: 'runtime',
    runbook_action_runs: 'runtime',
    runbook_approvals: 'runtime',
    runbook_events: 'runtime',
    // B10: edge-function definitions, versions and the deploy/rollback ledger.
    edge_functions: 'runtime',
    edge_function_versions: 'runtime',
    edge_function_deployments: 'runtime',
    // B10: CDN cache policy and the purge ledger for hosts the ingress publishes.
    cdn_configurations: 'runtime',
    cdn_purges: 'runtime',
    // B09: scheduled secret rotation — policies, the credential leases they
    // issue, the run ledger, and the single scheduler-state row.
    secret_rotation_policies: 'runtime',
    secret_leases: 'runtime',
    secret_rotation_runs: 'runtime',
    secret_rotation_state: 'runtime',
    // Resource metering: the runtime samples its engine and rolls the samples up.
    // Read-only projections (the BFF's metering screen) go through runtime's contract.
    metering_samples: 'runtime',
    metering_rollups: 'runtime',
    request_events: 'runtime',
    request_captures: 'runtime',
    runtime_logs: 'runtime',
    webhook_subscriptions: 'runtime',
    webhook_deliveries: 'runtime',
    webhook_delivery_attempts: 'runtime',
    kubernetes_clusters: 'runtime',
    // B10: persisted feature flags and their append-only audit trail. The
    // runtime owns the rows and the audit trail; the BFF forwards the screen.
    feature_flags: 'runtime',
    feature_flag_events: 'runtime',
    app_jobs: 'runtime',

    // ── fleet: the machines this node knows about ───────────────────────────
    cluster_nodes: 'fleet',
    cluster_node_metrics: 'fleet',
    cluster_join_grants: 'fleet',
    cluster_signing_keys: 'fleet',
    cluster_server_allocations: 'fleet',
    cluster_admission_requests: 'fleet',
    cluster_migration_state: 'fleet',
    region_failover_decisions: 'fleet',
    resource_ownership_index: 'fleet',
    node_network_config: 'fleet',
    dns_providers: 'fleet',
    // Registry credentials (CLUSTER-050): fleet owns the row; the deploy path only reads it.
    registries: 'fleet',
    provider_traefik_templates: 'fleet',
    service_traefik_templates: 'fleet',

    github_apps: 'fleet',
    github_installations: 'fleet',
    github_repositories: 'fleet',
    github_repository_configs: 'fleet',
    github_deployment_rules: 'fleet',
    github_preview_deployments: 'fleet',
    github_webhook_events: 'fleet',
    gitlab_apps: 'fleet',
    gitlab_webhook_events: 'fleet',
    gitea_apps: 'fleet',
    gitea_webhook_events: 'fleet',
    bitbucket_apps: 'fleet',
    cloud_accounts: 'fleet',
    cloud_servers: 'fleet',
    bitbucket_webhook_events: 'fleet',
    // C06: the connection is the credential-bearing record; the preview and its
    // status check are the lifecycle state fleet writes and the BFF only reads.
    git_provider_connections: 'fleet',
    pull_request_previews: 'fleet',
    preview_status_checks: 'fleet',
    // Synthetic status checks: fleet is the single writer of the switch and sample history.
    status_check_configs: 'fleet',
    status_check_samples: 'fleet',

    // ── health: the probes and their history ───────────────────────────────
    // The health app's service-health-probe module is the only writer. The tables
    // live in `global/health` and in health's committed baseline.
    health_checks: 'health',
    health_check_jobs: 'health',
    service_health_configs: 'health',

    // ── jobs: platform-owned durable job queue ───────────────────────────────
    job_queue_jobs: 'jobs',
    job_queue_dead_letters: 'jobs',
    job_queue_schedules: 'jobs',

    // ── platform: app-wide facts and schema bookkeeping ─────────────────────
    app_config: 'platform',
    retention_policies: 'platform',
    audit_legal_holds: 'platform',
    retention_enforcement_runs: 'platform',
    compliance_evidence_bundles: 'platform',
    dsar_requests: 'platform',
    platform_plans: 'platform',
    app_instances: 'platform',
    platform_audit_events: 'platform',
    platform_audit_checkpoints: 'platform',
    schema_version: 'platform',
    seed_version: 'platform',
    core_event_streams: 'platform',
    core_event_logs: 'platform',
    control_plane_leases: 'platform',

    // ── identity: platform telemetry + console views (B04; migrations 0128–0130) ─
    // Short-retention raw samples and the rollups built from them. Not tenant
    // rows: a host/container metric belongs to the deployment, not a customer.
    metric_samples: 'identity',
    metric_rollups: 'identity',
    // Sampler heartbeat + lease. A stale row means the sampler is DOWN, not
    // that the platform has no metrics.
    metric_ingest_state: 'identity',
    // Saved views: a dashboard is a named range/step plus its panels.
    observability_dashboards: 'identity',
    observability_dashboard_panels: 'identity',
    // Alerting v2: ANDed conditions, per-rule escalation binding, and the
    // evaluator's own heartbeat/lease. The legacy alert_rules columns stay.
    alert_rule_conditions: 'identity',
    alert_rule_escalation_bindings: 'identity',
    alert_rule_condition_states: 'identity',
    alert_evaluator_state: 'identity',
    // Access recertification campaigns, their snapshot items and decision log.
    access_review_campaign: 'identity',
    access_review_item: 'identity',
    access_review_event: 'identity',
    // C10: advisory AI suggestions, their usage ledger and the singleton kill
    // switch. Identity is the writer; the provider call lives in the stateless
    // BFF and writes through identity contracts, so no domain service holds an API key.
    ai_suggestions: 'identity',
    ai_usage_events: 'identity',
    ai_runtime_control: 'identity',
    // C09: public status page state and ChatOps connections/invocations.
    // Identity is the writer; status reads stay public and writes are gated.
    status_pages: 'identity',
    status_page_components: 'identity',
    status_page_incidents: 'identity',
    status_page_incident_updates: 'identity',
    status_page_subscribers: 'identity',
    status_page_deliveries: 'identity',
    chatops_connections: 'identity',
    chatops_invocations: 'identity',
    // C09: OIDC workload-identity federations, owned by identity. The BFF
    // composes the exchange workflow; subject/claim mapping can never exceed
    // the granting role.
    oidc_workload_identities: 'identity',
    // C04: the control-plane backup schedule + attempt ledger and upgrade
    // history live on the platform host, written by the orchestrator; runtime
    // remains the actor that produces archives.
    platform_backup_schedules: 'platform',
    platform_backup_runs: 'platform',
    upgrade_runs: 'platform',
    attention_items: 'identity',
    notification_route_acks: 'identity',
    notification_route_alert_rules: 'identity',
    notification_route_digests: 'identity',
    notification_routes: 'identity',
    // B10: per-user console locale.
    user_locale_preferences: 'identity',
    // B08: the tenant's FinOps rows. Identity is the writer and the stateless
    // BFF holds no tables; price sheets, cost centres, budgets, the billing
    // account/subscription/checkout, invoices and dunning attempts are written
    // through identity contracts. `billing_webhook_event` is the provider-delivery
    // ledger (the idempotency key for a retried webhook).
    price_sheet: 'identity',
    price_sheet_rate: 'identity',
    cost_centre: 'identity',
    cost_centre_assignment: 'identity',
    budget: 'identity',
    budget_alert: 'identity',
    billing_account: 'identity',
    billing_payment_method: 'identity',
    billing_plan_price: 'identity',
    billing_subscription: 'identity',
    billing_checkout_session: 'identity',
    billing_webhook_event: 'identity',
    billing_invoice: 'identity',
    billing_invoice_line: 'identity',
    billing_invoice_event: 'identity',
    billing_dunning_attempt: 'identity',
    // B09: incident postmortems (the RCA document + its follow-ups) and
    // generated SLO/incident report rows are stored by identity; the BFF
    // composes the editor and renders reports through internal contracts.
    incident_postmortems: 'identity',
    incident_postmortem_actions: 'identity',
    operational_reports: 'identity',

    // ── runtime-local bookkeeping (SQLite side of the runtime) ──────────────
    local_runtime_processes: 'runtime',
    local_build_cache: 'runtime',
    local_queue_jobs: 'runtime',
    local_event_outbox: 'runtime',

    // ── traefik: the ingress configuration set ──────────────────────────────
    ingress_routes: 'fleet',
    traefik_configs: 'fleet',
    traefik_config_files: 'fleet',
    traefik_static_configs: 'fleet',
    traefik_static_files: 'fleet',
    traefik_middleware: 'fleet',
    traefik_middlewares: 'fleet',
    traefik_plugins: 'fleet',
    traefik_domain_routes: 'fleet',
    traefik_service_configs: 'fleet',
    traefik_service_targets: 'fleet',
    traefik_ssl_certificates: 'fleet',
    traefik_backups: 'fleet',
    // ── project tree and its settings ───────────────────────────────────────
    groups: 'project',
    group_settings: 'project',
    group_setting_allows: 'project',
    group_environments: 'project',
    group_service_environments: 'project',
    group_blueprints: 'project',
    group_grants: 'project',
    group_dependencies: 'project',
    service_settings: 'project',
    network_policies: 'project',
    service_bindings: 'project',
    service_ports: 'project',
}

/**
 * The authorization policy tables (`AUTHZ-019`).
 *
 * Identity is the single WRITER of all three; every other service may only read the snapshot through the
 * `PermissionStore` port. Declared here so a spec can assert the policy surface has not acquired a second writer, and so
 * adding one means editing this list rather than discovering the split at runtime.
 */
export const AUTHZ_TABLES: readonly {
    readonly table: string
    readonly writer: TableOwner
}[] = [
    { table: 'roles', writer: 'identity' },
    { table: 'authz_epoch', writer: 'identity' },
    { table: 'authz_roles', writer: 'identity' },
    { table: 'authz_grants', writer: 'identity' },
    { table: 'authz_policies', writer: 'identity' },
    { table: 'authz_grant_conditions', writer: 'identity' },
    { table: 'authz_role_templates', writer: 'identity' },
    { table: 'authz_decisions', writer: 'identity' },
    { table: 'role_rules', writer: 'identity' },
]

/** Whether a table is part of the authorization policy surface. */
export function isAuthzTable(table: string): boolean {
    return AUTHZ_TABLES.some((entry) => entry.table === table)
}

/** The owner of `table`, or `undefined` if no service has claimed it. */
export function ownerOf(table: string): TableOwner | undefined {
    const owned = TABLE_OWNERSHIP[table]
    if (owned !== undefined) return owned
    // Infrastructure has no domain owner; platform is its bookkeeping owner.
    if (isInfrastructure(table)) return 'platform'
    return undefined
}

/** Whether `table` is shared infrastructure any owner may read and write. */
export function isInfrastructure(table: string): boolean {
    return INFRASTRUCTURE_TABLES.some((entry) => entry.table === table)
}

/** Whether `service` may WRITE `table`, honouring infrastructure tables. */
export function mayWrite(table: string, service: TableOwner): boolean {
    if (isInfrastructure(table)) return true
    return TABLE_OWNERSHIP[table] === service
}

/** Whether `service` may READ `table`. */
export function mayRead(table: string, service: TableOwner): boolean {
    if (isInfrastructure(table)) return true
    return TABLE_OWNERSHIP[table] === service
}
