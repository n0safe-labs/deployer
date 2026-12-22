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
 * ── WHY MULTI-OWNER ENTRIES EXIST ───────────────────────────────────────────
 * A few tables genuinely have two legitimate readers and ONE writer, and pretending
 * otherwise would force a fake choice. They are listed with an explicit writer so the
 * distinction is recorded rather than implied: a reader may query them, and only the
 * named writer may mutate. This is the boundary that actually matters — the risk is not
 * a second SELECT, it is a second writer disagreeing about what the row means.
 */

/** The services that own tables, plus `platform` for app-wide bookkeeping. */
export type TableOwner =
    | 'identity' // users, credentials, notifications, analytics
    | 'project' // projects, services, domains, environments
    | 'runtime' // deployments, docker, runners
    | 'fleet' // cluster, nodes, providers, reachability
    | 'health' // probes and their history
    | 'bff' // read-only composition for the console
    | 'platform' // app-wide config, versions, schema bookkeeping

/**
 * Tables with more than one legitimate READER, but still a single writer.
 *
 * `writer` is the only service permitted to mutate; the others may read. Anything not
 * listed here has exactly one owner for all access.
 */
export type SharedTable = {
    readonly table: string
    readonly writer: TableOwner
    readonly readers: readonly TableOwner[]
    /** Why the sharing exists, so a future reader can judge whether it still should. */
    readonly reason: string
}

/**
 * Infrastructure tables that EVERY service may read AND write, by design.
 *
 * `SHARED_TABLES` models a domain row with one authoritative decider, which is the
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
    access_elevations: 'identity',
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
    // domain: identity hosts the worker and the push adapter, and the BFF writes
    // only the acknowledgement/recovery stop state.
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

    // E05: the fault/suppression ledger the notification dispatcher writes at
    // the maintenance point, and the inbox/service maintenance read counts.
    maintenance_window_suppressions: 'bff',

    // ── project: the aggregate an operator creates first ─────────────────────
    projects: 'project',
    services: 'project',
    service_patches: 'project',
    service_dependencies: 'project',
    service_release_policies: 'project',
    service_compose_reviews: 'project',
    secret_scan_findings: 'project',
    project_collaborators: 'project',
    project_invitation: 'project',
    project_transfer_offer: 'project',

    // D05: comments, the project activity ledger and watch subscriptions. The
    // project tier owns all five; the BFF only reads them for its panels.
    resource_comments: 'project',
    resource_comment_mentions: 'project',
    resource_comment_revisions: 'project',
    project_activity_events: 'project',
    watch_subscriptions: 'project',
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
    // D03: the install-shape verification runs, one row per exact version.
    template_verifications: 'project',

    // ── fleet: the node's network and ingress reality ──────────────────────
    ingress_lane_publications: 'fleet',
    traffic_policy_reports: 'fleet',

    // ── runtime: what is running, and where it came from ────────────────────
    // D04: development sessions. Runtime is the single writer: it allocates the
    // isolated workload, owns the heartbeat lease and reaps expired sessions; the
    // capability row is the project's per-environment permission, the event row an
    // append-only ledger.
    dev_sessions: 'runtime',
    service_environment_capabilities: 'runtime',
    dev_session_events: 'runtime',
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
    workload_credentials: 'runtime',
    // F04: fleet task state history and service operation provenance. The fleet
    // tier is the single writer; the BFF reads through the fleet contract.
    docker_task_history: 'fleet',
    docker_service_operations: 'fleet',
    // F04: single-row policies. The BFF owns the operator write path; runtime reads.
    docker_event_log_policies: 'bff',
    docker_image_scan_policies: 'bff',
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
    database_backup_schedule_events: 'runtime',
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

    // ── fleet: the machines this node knows about ───────────────────────────
    cluster_nodes: 'fleet',

    // D01: the persisted drain/pause/activate state of a node, with why and by whom.
    node_drain_states: 'fleet',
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
    // F05: preview approval queue, protection/access state and operator action ledger.
    // Fleet is sole writer; the BFF reads through the fleet contract.
    preview_approvals: 'fleet',
    preview_access_states: 'fleet',
    preview_operator_actions: 'fleet',
    // F03: TLS certificate lifecycle — versions/assignments, singleton TLS settings,
    // ACME renewal-attempt ledger. Fleet is sole writer; BFF reads via contract.
    tls_certificate_versions: 'fleet',
    tls_certificate_assignments: 'fleet',
    tls_settings: 'fleet',
    certificate_renewal_attempts: 'fleet',
    // Service health probes and their history. The probe writer lives in fleet — the
    // health app has no schema/drizzle dependency, and fleet already hosts the
    // lease/scheduler/egress stack the probe runner needs.
    health_checks: 'health',
    health_check_jobs: 'health',
    service_health_configs: 'health',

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
    replica_singleton_fences: 'platform',
    dr_snapshot_manifests: 'fleet',
    dr_shard_replicas: 'fleet',
    dr_repair_jobs: 'fleet',
    dr_restore_attestations: 'fleet',
    dr_recovery_kits: 'fleet',
    dr_recovery_shares: 'fleet',
    island_mode_transitions: 'fleet',
    build_workers: 'runtime',
    build_sandbox_jobs: 'runtime',
    build_attestations: 'runtime',
    slo_rollback_policies: 'runtime',
    slo_rollback_actions: 'runtime',
    release_gate_runs: 'runtime',
    traffic_shadow_policies: 'runtime',
    traffic_shadow_states: 'runtime',
    platform_pitr_config: 'runtime',
    platform_base_backups: 'runtime',
    platform_wal_segments: 'runtime',
    platform_restore_points: 'runtime',
    platform_pitr_events: 'runtime',
    fleet_drift_policies: 'fleet',
    fleet_drift_reports: 'fleet',
    fleet_drift_actions: 'fleet',
    project_config_snapshots: 'project',
    project_config_restore_points: 'project',
    cluster_spec_revisions: 'fleet',
    cluster_join_capabilities: 'fleet',
    cluster_setup_signing_keys: 'fleet',
    fleet_safe_fault_drills: 'fleet',
    fleet_safe_fault_injections: 'fleet',
    fleet_safe_fault_timeline: 'fleet',
    fleet_safe_fault_audit_events: 'fleet',
    seed_version: 'platform',
    core_event_streams: 'platform',
    core_event_logs: 'platform',
    control_plane_leases: 'platform',

    // ── bff: platform telemetry + console views (B04; migrations 0128–0130) ─
    // Short-retention raw samples and the rollups built from them. Not tenant
    // rows: a host/container metric belongs to the deployment, not a customer.
    metric_samples: 'bff',
    metric_rollups: 'bff',
    // Sampler heartbeat + lease. A stale row means the sampler is DOWN, not
    // that the platform has no metrics.
    metric_ingest_state: 'bff',
    // Saved views: a dashboard is a named range/step plus its panels.
    observability_dashboards: 'bff',
    observability_dashboard_panels: 'bff',
    // Alerting v2: ANDed conditions, per-rule escalation binding, and the
    // evaluator's own heartbeat/lease. The legacy alert_rules columns stay.
    alert_rule_conditions: 'bff',
    alert_rule_escalation_bindings: 'bff',
    alert_rule_condition_states: 'bff',
    alert_rule_matches: 'bff',
    alert_rule_test_runs: 'bff',
    alert_evaluator_state: 'bff',
    // G09: alert subject/credential/retry tables.
    alert_rule_subjects: 'bff',
    alert_evaluator_credential_status: 'bff',
    alert_digest_retries: 'bff',
    // Access recertification campaigns, their snapshot items and decision log.
    access_review_campaign: 'bff',
    access_review_item: 'bff',
    access_review_event: 'bff',
    // G08: reminder intent/refusal ledger for access recertification campaigns.
    access_review_reminder: 'bff',
    // B10: persisted feature flags and their append-only audit trail.
    feature_flags: 'bff',
    feature_flag_events: 'bff',
    // G01: operator-controlled runtime capability policies.
    runtime_capability_policies: 'bff',
    // G07: saved views can be organization-scoped (owned by BFF).
    // G08: legal-hold governance / correlation rows live in existing bff-owned tables.
    // G09: preview protection bindings are owned by fleet (below).
    // C10: advisory AI suggestions, their usage ledger and the singleton kill
    // switch. The BFF is the only writer: the provider call lives there, so no
    // domain service holds an API key.
    ai_suggestions: 'bff',
    ai_usage_events: 'bff',
    ai_runtime_control: 'bff',
    // C09: public status page state and ChatOps connections/invocations. The
    // BFF modules are the writers (status reads stay public; writes are gated).
    status_pages: 'bff',
    status_page_components: 'bff',
    status_page_incidents: 'bff',
    status_page_incident_updates: 'bff',
    status_page_subscribers: 'bff',
    status_page_deliveries: 'bff',
    chatops_connections: 'bff',
    chatops_invocations: 'bff',

    // D09: first-run onboarding progress and the post-setup health sweeps. The
    // BFF owns both; the checklist itself is derived, never stored.
    onboarding_progress: 'bff',
    health_sweep_runs: 'bff',
    // C09: OIDC workload-identity federations. The BFF module is the writer
    // (registrations, exchange bookkeeping, revocations); subject/claim
    // mapping can never exceed the granting role.
    oidc_workload_identities: 'bff',
    // C04: the control-plane backup schedule + attempt ledger, and the durable
    // upgrade mirror. The BFF is the writer; the runtime/orchestrator remain the
    // actors that produce archives and execute upgrades.
    platform_backup_schedules: 'bff',
    platform_backup_runs: 'bff',
    upgrade_runs: 'bff',

    // D08: support diagnostic bundles and their upload-attempt ledger. The
    // BFF collects, stores and uploads them; no domain service owns them.
    diagnostic_bundles: 'bff',
    // D02: the served OpenAPI documents, pinned by version and content hash.
    openapi_snapshots: 'bff',
    diagnostic_bundle_uploads: 'bff',
    attention_items: 'bff',

    // E05: one last-seen mark per operator, written only by the brief's ack.
    operator_brief_marks: 'bff',
    notification_route_acks: 'bff',
    notification_route_alert_rules: 'bff',
    notification_route_digests: 'bff',
    notification_route_digest_worker_state: 'bff',
    notification_routes: 'bff',
    // B10: per-user console locale.
    user_locale_preferences: 'bff',
    // B08: the tenant's FinOps rows. The BFF writes price sheets, cost centres,
    // budgets, the billing account/subscription/checkout, invoices and dunning
    // attempts; no domain service owns them. `billing_webhook_event` is the
    // provider-delivery ledger (the idempotency key for a retried webhook).
    price_sheet: 'bff',
    price_sheet_rate: 'bff',
    cost_centre: 'bff',
    cost_centre_assignment: 'bff',
    budget: 'bff',
    budget_alert: 'bff',
    billing_account: 'bff',
    billing_payment_method: 'bff',
    billing_plan_price: 'bff',
    billing_subscription: 'bff',
    billing_checkout_session: 'bff',
    billing_webhook_event: 'bff',
    billing_invoice: 'bff',
    billing_invoice_line: 'bff',
    billing_invoice_event: 'bff',
    billing_dunning_attempt: 'bff',

    // D07: self-serve plan changes and the stored invoice PDF artifacts. The
    // BFF writes both from the same billing service that owns the account.
    billing_plan_change: 'bff',
    billing_invoice_artifact: 'bff',
    // B09: incident postmortems (the RCA document + its follow-ups) and the
    // generated SLO/incident reports. The BFF is the editor and renderer; the
    // incident ledger and the SLO evidence stay with their owners.
    incident_postmortems: 'bff',
    incident_postmortem_actions: 'bff',
    operational_reports: 'bff',

    // D06: saved views and the caller's recent/favourite resource shortcuts.
    // The BFF module is the sole writer of all three.
    saved_views: 'bff',
    recent_resources: 'bff',
    favourite_resources: 'bff',

    // ── runtime-local bookkeeping (SQLite side of the runtime) ──────────────
    local_runtime_processes: 'runtime',
    local_build_cache: 'runtime',
    local_queue_jobs: 'runtime',
    local_event_outbox: 'runtime',

    // ── traefik: the ingress configuration set ──────────────────────────────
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
    // G02: runtime app usage/health samples.
    runtime_usage_samples: 'runtime',
    runtime_health_reports: 'health',
    // G06: SSO runtime/domain verification state.
    sso_config_state: 'identity',
    sso_domain_verifications: 'identity',
    sso_provider_runtime_state: 'identity',
    // G09: managed data/secrets/previews schema additions.
    preview_protection_bindings: 'fleet',
    platform_secrets: 'runtime',
    platform_secret_versions: 'runtime',
    platform_secret_audit_events: 'runtime',
    database_backup_destination_states: 'runtime',
    service_volume_backup_schedules: 'runtime',
    service_volume_backup_runs: 'runtime',
    service_metric_samples: 'runtime',
    service_metric_rollups: 'runtime',
    // G10: container metric history, terminal sessions, cloud account history.
    container_metric_samples: 'runtime',
    terminal_sessions: 'runtime',
    terminal_session_events: 'runtime',
    cloud_account_validations: 'fleet',
    // G03: runtime app audit/lease/grant ledgers (no secret values).
    runtime_app_audit_events: 'runtime',
    runtime_app_storage_credential_leases: 'runtime',
    runtime_app_secret_grants: 'runtime',
    runtime_app_secret_leases: 'runtime',
    // G04: runtime-app processes, port leases, jobs/tasks, schedules, events.
    runtime_app_processes: 'runtime',
    runtime_app_process_policies: 'runtime',
    runtime_port_leases: 'runtime',
    runtime_jobs: 'runtime',
    runtime_job_attempts: 'runtime',
    runtime_app_tasks: 'runtime',
    runtime_app_schedules: 'runtime',
    runtime_app_schedule_runs: 'runtime',
    runtime_app_events: 'runtime',
    // G05: credential lifecycle/peer/governance/provisioning tables.
    workload_credential_events: 'runtime',
    workload_credential_node_syncs: 'runtime',
    runtime_app_peer_grants: 'runtime',
    runtime_app_peer_keys: 'runtime',
    runtime_app_peer_revocations: 'runtime',
    runtime_app_peer_audiences: 'runtime',
    runtime_quota_policies: 'runtime',
    runtime_audit_retention_policies: 'runtime',
    runtime_audit_checkpoints: 'runtime',
    runtime_audit_exports: 'runtime',
    deployment_runtime_bindings: 'runtime',

    // H06: service accounts for machine identity.
    service_accounts: 'identity',
    service_account_tokens: 'identity',
    service_account_memberships: 'identity',
    // H07: tenant config-repository connections, compose stack lifecycle,
    // scheduled flag changes/approvals/delegations.
    config_repo_connections: 'project',
    compose_stacks: 'runtime',
    compose_stack_operations: 'runtime',
    feature_flag_schedules: 'bff',
    feature_flag_change_approvals: 'bff',
    feature_flag_approval_delegations: 'bff',
    // H08: persisted OTLP trace store + ingest audit.
    otlp_trace_spans: 'runtime',
    otlp_trace_ingest_audits: 'runtime',
    // H08: object-storage measurement run ledger + singleton lease.
    storage_bucket_measure_runs: 'runtime',
    storage_bucket_measure_state: 'runtime',
    // H08: external database connectors + query history.
    database_connectors: 'bff',
    database_connector_queries: 'bff',
    // H08: heartbeat/dead-man monitors, pings, events, evaluator lease.
    heartbeat_monitors: 'bff',
    heartbeat_pings: 'bff',
    heartbeat_monitor_events: 'bff',
    heartbeat_evaluator_state: 'bff',
    // H08: runtime-log retention policies, runs, lease/checkpoint state.
    runtime_log_retention_policies: 'bff',
    runtime_log_retention_runs: 'bff',
    runtime_log_retention_state: 'bff',
    // H09 F1: failover execution / drills.
    fleet_failover_executions: 'fleet',
    fleet_failover_execution_steps: 'fleet',
    fleet_game_day_drills: 'fleet',
    fleet_failover_idempotency_keys: 'fleet',
    fleet_failover_audit_events: 'fleet',
    // H09 F2: node hardware/telemetry inventory.
    node_telemetry_snapshots: 'fleet',
    node_telemetry_ingests: 'fleet',
    // H09 F3: K8s/Nomad schedule executors.
    schedule_external_resources: 'runtime',
    schedule_executor_operations: 'runtime',
    // H09 F4: ACME HTTP-01 solver.
    acme_http01_accounts: 'fleet',
    acme_http01_orders: 'fleet',
    acme_http01_challenges: 'fleet',
    acme_http01_order_attempts: 'fleet',
    // H09 F5: external registry tag/manifest mutations.
    registry_mutation_operations: 'fleet',
    registry_tag_policies: 'fleet',
    // H10 F1: audit SIEM streaming.
    audit_siem_sinks: 'bff',
    audit_siem_checkpoints: 'bff',
    audit_siem_deliveries: 'bff',
    // H10 F2: access-review reminders / reviewer assignments.
    access_review_reminder_settings: 'bff',
    access_review_reminder_state: 'bff',
    access_review_reviewer_assignments: 'bff',
    // H10 F3: status-page subscriber administration.
    status_page_subscriber_suppressions: 'bff',
    status_page_subscriber_admin_events: 'bff',
    // H10 F4: status-page custom domains / verification ledger.
    status_page_custom_domains: 'bff',
    // I03: status-page custom-domain routing, heartbeat notifications and backup destinations
    status_page_domain_route_bindings: 'bff',
    status_page_domain_certificate_versions: 'bff',
    heartbeat_notification_deliveries: 'bff',
    backup_destinations: 'bff',
    backup_schedule_destination_bindings: 'bff',
    status_page_domain_verifications: 'bff',
    // H10 F5: generic inbound webhooks.
    inbound_webhook_endpoints: 'bff',
    inbound_webhook_events: 'bff',
    // H02: runtime-app process hardening policy.
    runtime_app_process_hardening_policies: 'runtime',
    // H02: K8s/Nomad deployment door resource mapping + operation ledger + runtime door.
    deployment_runtime_resources: 'runtime',
    deployment_runtime_operations: 'runtime',
    runtime_door_provisionings: 'runtime',
    // H02: runtime-app GC run ledger/state and app health probe history/state.
    runtime_app_gc_runs: 'runtime',
    runtime_app_gc_state: 'runtime',
    runtime_app_health_probe_runs: 'runtime',
    runtime_app_health_probe_state: 'runtime',
    // H03: runtime-app self-service backups, secrets, storage and DB lifecycle tables.
    runtime_app_volume_backups: 'runtime',
    runtime_app_volume_backup_runs: 'runtime',
    runtime_app_owned_secrets: 'runtime',
    runtime_app_owned_secret_bindings: 'runtime',
    runtime_app_platform_secret_bindings: 'runtime',
    runtime_app_step_up_proofs: 'runtime',
    runtime_app_database_credential_leases: 'runtime',
    managed_database_runtime_resources: 'runtime',
    managed_database_runtime_operations: 'runtime',
    runtime_app_volume_snapshot_operations: 'runtime',
    // H04: runtime-app hostname requests, webhooks, CDN purge ledger, sidecars/public ports.
    runtime_app_hostnames: 'runtime',
    runtime_app_webhook_endpoints: 'runtime',
    runtime_app_webhook_inbound_deliveries: 'runtime',
    runtime_app_webhook_subscriptions: 'runtime',
    runtime_app_webhook_deliveries: 'runtime',
    runtime_app_cdn_purge_requests: 'runtime',
    runtime_app_sidecars: 'runtime',
    runtime_app_port_publications: 'runtime',
    // H05: runtime-app metrics, collectors, access-log/log-drain ledgers, durable watch history.
    runtime_app_metric_emit_requests: 'runtime',
    runtime_app_scrape_configs: 'runtime',
    runtime_metric_history_state: 'runtime',
    runtime_metric_history_runs: 'runtime',
    runtime_collector_state: 'runtime',
    runtime_collector_runs: 'runtime',
    runtime_app_log_drain_state: 'runtime',
    runtime_app_log_drain_runs: 'runtime',
    runtime_access_log_source_state: 'runtime',
    runtime_access_log_source_runs: 'runtime',
    runtime_app_watch_heads: 'runtime',
    runtime_app_watch_events: 'runtime',
    runtime_app_watch_cursors: 'runtime',
}

/**
 * Tables read by more than one service, with the single service that may write them.
 *
 * Kept separate from `TABLE_OWNERSHIP` so the common case stays a one-word lookup and
 * the exceptions carry their justification.
 */
export const SHARED_TABLES: readonly SharedTable[] = [
    {
        table: 'organization_member',
        writer: 'identity',
        readers: ['project', 'runtime', 'bff'],
        reason: 'Every tier that scopes a query by the caller’s organization must read the membership row to prove the caller belongs to it; identity is the only writer.',
    },
    {
        table: 'environment_templates',
        writer: 'project',
        readers: ['identity'],
        reason: 'Account deletion must detect the environment templates an account created before cascading or refusing; identity reads, project remains the only writer.',
    },
    {
        table: 'variable_templates',
        writer: 'project',
        readers: ['identity'],
        reason: 'Account deletion must detect the variable templates an account created before cascading or refusing; identity reads, project remains the only writer.',
    },
    {
        table: 'group_grants',
        writer: 'project',
        readers: ['identity'],
        reason: "The caller's self-export lists the group roles granted to them; identity reads the grant row, project remains the only writer.",
    },
    {
        table: 'service_compose_reviews',
        writer: 'project',
        readers: ['runtime'],
        reason: 'the queue worker enforces the reviewed compose baseline before executing a deployment, so runtime reads the row project writes; the dashboard never owns the gate.',
    },
    {
        table: 'ingress_lane_publications',
        writer: 'fleet',
        readers: ['runtime', 'bff'],
        reason: 'fleet publishes the live lane document; runtime and the BFF read the active document through the shared Traefik config builder. The table lives under global/traefik with the ingress model, which is why it is recorded here.',
    },
    {
        table: 'ingress_routes',
        writer: 'fleet',
        readers: ['project', 'runtime'],
        reason: "a service's Networking tab lists the routes that reach it, and the service page is composed by the project tier. Only fleet decides what a route IS (it compiles them), so fleet is the single writer; project reads name, matcher, priority and source to render the read-only list. runtime-app URL read model lists routes targeting the workload service read-only.",
    },
    // ── the rest of the 22c ingress model ───────────────────────────────────
    // Fleet is the only reader and writer of these tables, but they are declared
    // under `global/traefik/` with the ingress configuration, not under
    // `global/fleet/`. The shared entry records the writer so the schema-boundary
    // rule knows fleet may reach them; their reader lists are empty on purpose.
    {
        table: 'middleware_definitions',
        writer: 'fleet',
        readers: [],
        reason: 'fleet is the only service that reads or writes middleware definitions: it validates, compiles and serves them to Traefik. The table lives under global/traefik/ with the rest of the ingress model, which is why its ownership is recorded here.',
    },
    {
        table: 'middleware_values',
        writer: 'fleet',
        readers: [],
        reason: "fleet is the only service that reads or writes a middleware's scoped values, because it owns the whole middleware model and compiles the effective configuration. The table lives under global/traefik/ with the rest of the ingress model, which is why its ownership is recorded here.",
    },
    {
        table: 'middleware_chains',
        writer: 'fleet',
        readers: [],
        reason: 'fleet is the only service that reads or writes middleware chains: a chain orders the definitions Traefik serves. The table lives under global/traefik/ with the rest of the ingress model, which is why its ownership is recorded here.',
    },
    {
        table: 'middleware_chain_entries',
        writer: 'fleet',
        readers: [],
        reason: 'fleet is the only service that reads or writes chain entries, because it owns both the chain and the definition they link. The table lives under global/traefik/ with the rest of the ingress model, which is why its ownership is recorded here.',
    },
    {
        table: 'ingress_config_snapshots',
        writer: 'fleet',
        readers: [],
        reason: 'fleet is the only service that reads or writes ingress configuration snapshots: it publishes and rolls back the document Traefik polls. The table lives under global/traefik/ with the rest of the ingress model, which is why its ownership is recorded here.',
    },
    {
        table: 'deployments',
        writer: 'runtime',
        readers: ['project', 'fleet', 'identity', 'health'],
        reason: "a project's screen shows its latest deployment and a node's shows what it hosts, so both READ it — but only runtime decides what a deployment IS. Letting project write one would give two services an opinion about a deployment's status. identity reads them to aggregate analytics reports (counts by status over a date range); that is a read-only projection, and routing it through an event pipeline would mean reports cannot cover history that predates the pipeline.",
    },
    {
        table: 'deployment_rollbacks',
        writer: 'runtime',
        readers: ['identity'],
        reason: 'identity counts rollbacks in an analytics report (rollback rate per project over a window). A rollback is decided — and therefore written — by runtime; identity only counts rows.',
    },
    {
        table: 'services',
        writer: 'project',
        readers: ['runtime', 'fleet', 'identity', 'health'],
        reason: 'runtime must resolve which project a deployment belongs to and fleet must know what it is scheduling, but the service record itself is part of the project aggregate. identity reads them only to group analytics reports by service.',
    },
    {
        table: 'projects',
        writer: 'project',
        readers: ['fleet', 'runtime', 'identity'],
        reason: 'preview provisioning resolves a service project and its settings to decide the preview topology, runtime groups deployments by project and resolves a project name for a docker view, and identity groups analytics reports by project. All three only read an id and a label; the project aggregate itself stays owned (and written) by project alone.',
    },
    {
        table: 'service_dependencies',
        writer: 'project',
        readers: ['fleet', 'runtime'],
        reason: "a preview run needs the declared dependency graph (which services to start and in which order) and runtime has to know a service's declared dependencies to order a deployment (a dependency must be running first). project owns the declaration; fleet and runtime only read the graph.",
    },
    {
        table: 'service_patches',
        writer: 'project',
        readers: ['runtime'],
        reason: 'runtime applies the saved file overlays to the build checkout, so it reads the content; the service aggregate (and therefore its overlay list) is owned and written by project. Runtime never edits a patch.',
    },
    {
        table: 'preview_environments',
        writer: 'fleet',
        readers: ['runtime'],
        reason: 'fleet owns the preview lifecycle — it provisions, refreshes and expires a preview on the provider webhook — so fleet writes the row. runtime reads it to link a deployment to the preview it produced. Fleet writes it because the lifecycle is driven by the provider integration that lives in fleet.',
    },
    {
        table: 'project_collaborators',
        writer: 'project',
        readers: ['runtime', 'identity'],
        reason: "runtime resolves who may operate a deployment's project when it accepts a deployment request; identity lists the caller's project memberships in their self-export. Both read, and neither adds or removes a row. project owns the collaborator aggregate.",
    },
    {
        table: 'environment_variables',
        writer: 'project',
        readers: ['runtime', 'identity', 'fleet'],
        reason: 'runtime injects the declared environment and build variables into a deployment; identity reads them for its member exports; fleet validates preview-secret bindings reference existing environment variables. project owns the declaration and the edit path.',
    },
    {
        table: 'secret_references',
        writer: 'project',
        readers: ['runtime'],
        reason: 'runtime resolves a whole-value ${{secrets.NAME}} reference to the sealed variable it binds at deploy dispatch, in memory, after the build split; the stored service row keeps only the reference and project is still the only writer.',
    },
    {
        table: 'service_environments',
        writer: 'project',
        readers: ['runtime'],
        reason: "runtime resolves a service's per-environment settings (ports, resources, health) when it runs a deployment. The rows are part of the project aggregate and only project writes them.",
    },
    {
        table: 'group_settings',
        writer: 'project',
        readers: ['runtime', 'fleet'],
        reason: 'runtime resolves the effective group-level settings for a deployment. project owns the settings hierarchy; runtime reads the resolved values only.',
    },
    {
        table: 'groups',
        writer: 'project',
        readers: ['runtime', 'identity', 'fleet'],
        reason: 'runtime resolves which project and group a service belongs to when it accepts a deployment. The group tree is part of the project aggregate; only project mutates it.',
    },
    {
        table: 'group_environments',
        writer: 'project',
        readers: ['runtime'],
        reason: 'runtime reads the declared environment names a service was placed in so a deploy outside that placement is refused. project owns the declarations.',
    },
    {
        table: 'group_service_environments',
        writer: 'project',
        readers: ['runtime'],
        reason: 'runtime reads the tree placement that decides which environments a service may deploy into; project writes the rows through the group tree.',
    },
    {
        table: 'service_settings',
        writer: 'project',
        readers: ['runtime'],
        reason: 'runtime resolves the effective service settings (runtime shape, autoscaling, restart policy) for a deployment. project owns the settings; runtime reads them to build the spec.',
    },
    {
        table: 'github_apps',
        writer: 'fleet',
        readers: ['runtime'],
        reason: 'runtime uses the GitHub App installation to clone a private repository at build time. fleet owns the installation and its credentials; runtime reads the connection details for the clone only.',
    },
    {
        table: 'gitlab_apps',
        writer: 'fleet',
        readers: ['runtime'],
        reason: 'runtime uses the GitLab App connection to clone a private repository at build time. fleet owns the connection; runtime reads it for the clone only.',
    },
    {
        table: 'bitbucket_apps',
        writer: 'fleet',
        readers: ['runtime'],
        reason: 'runtime uses the Bitbucket workspace account to clone a private repository at build time (the build runs in this service). fleet owns the account and its credentials; runtime reads the connection details for the clone only.',
    },
    {
        table: 'gitea_apps',
        writer: 'fleet',
        readers: ['runtime'],
        reason: 'runtime uses the Gitea instance account to clone a private repository at build time (the build runs in this service). fleet owns the account and its credentials; runtime reads the connection details for the clone only.',
    },
    {
        table: 'registries',
        writer: 'fleet',
        readers: ['runtime'],
        reason: 'runtime pulls the exact image and credentials for a registry-backed deployment or scan. fleet owns the registry record; runtime reads the endpoint and credential reference, never the write path.',
    },
    {
        table: 'environments',
        writer: 'project',
        readers: ['runtime', 'identity', 'health'],
        reason: 'a deployment targets an environment, so runtime cannot describe a deployment without resolving which environment it ran against. Same shape as the `services` entry: project owns the record, runtime only reads it to label the deployment.',
    },
    {
        table: 'resource_ownership_index',
        writer: 'fleet',
        readers: ['runtime'],
        reason: "runtime asks which node currently owns a resource before it schedules a deployment there. The index is fleet's view of placement, so fleet owns the rows and runtime only reads them to resolve a target.",
    },
    {
        table: 'health_checks',
        writer: 'health',
        readers: ['identity', 'bff'],
        reason: 'fleet is the sole writer of every probe row: it owns the declared health probe scheduler and the history its runner appends. identity reads the latest row and the 24h probe ratio for analytics only; the BFF reads bounded history and uptime to compose the service Health tab and never writes.',
    },
    {
        table: 'service_health_configs',
        writer: 'health',
        readers: ['identity', 'bff'],
        reason: 'the fleet probe runner owns probe cadence, timeouts, retries and the alert switches, so it is the only writer. The BFF reads the alert state to render the service Health tab. The identity process hosts the shared notification dispatcher, whose syncAlertRules reads alertOnFailure and alertWebhookUrl from this row when a service.down or service.up event is handled; it never writes.',
    },
    {
        table: 'github_deployment_rules',
        writer: 'fleet',
        readers: ['project'],
        reason: 'FEAT-089 exports deployment rules as part of a project document. The project service reads the fleet-owned rows for that document and, during an import, inserts the copied rows inside the same project transaction so a half-imported project cannot publish rules for a project that was rolled back. Normal rule writes stay with fleet.',
    },
    {
        table: 'service_schedules',
        writer: 'runtime',
        readers: ['project'],
        reason: 'FEAT-089 exports a service schedule with its project. The project service reads the runtime-owned rows for the document and copies them inside the import transaction; a schedule is meaningless without the service row the same transaction creates, so the copy must commit or roll back with it. Normal schedule writes stay with runtime.',
    },
    {
        table: 'preview_secret_bindings',
        writer: 'fleet',
        readers: ['runtime'],
        reason: 'F05: fleet owns preview-scoped secret bindings (sealed values / env-var references); runtime reads them when injecting preview environment values and refuses missing required secret config.',
    },
    {
        table: 'preview_dependency_bindings',
        writer: 'fleet',
        readers: ['runtime'],
        reason: 'F05: fleet owns preview dependency bindings; runtime applies stored mode/seed/external-url/link-config overrides to a preview run plan and enforces previews.dependencies.',
    },
    {
        table: 'docker_runtime_activities',
        writer: 'runtime',
        readers: ['bff'],
        reason: 'F04: runtime persists every node-tagged engine/network activity; the BFF fleet events read model queries this table directly for SQL filtering, node tagging and true paged totals.',
    },
    {
        table: 'docker_event_log_policies',
        writer: 'bff',
        readers: ['runtime'],
        reason: 'F04: the BFF writes the single fleet event-log retention policy row; the runtime retention scheduler reads it each tick and falls back to the 7-day default when absent.',
    },
    {
        table: 'docker_image_scan_policies',
        writer: 'bff',
        readers: ['runtime'],
        reason: 'F04: the BFF writes the single fleet image-scan lifecycle policy row; the runtime scan-policy scheduler reads it to prune history and schedule age-based rescans.',
    },
    {
        table: 'docker_image_security_scans',
        writer: 'runtime',
        readers: ['bff'],
        reason: 'F04: runtime writes current image scans; the BFF fleet scan rollup reads them read-only to aggregate fleet vulnerability counts and never writes them.',
    },
    {
        table: 'docker_image_security_lifecycle',
        writer: 'runtime',
        readers: ['bff'],
        reason: 'F04: runtime maintains image lifecycle generations; the BFF fleet scan rollup reads alive lifecycle rows read-only to know which images are tracked and which generation is current.',
    },
    {
        table: 'runtime_capability_policies',
        writer: 'bff',
        readers: ['runtime'],
        reason: 'G01: the BFF operator control plane writes capability policies; the runtime app policy endpoint reads the effective policy for node-agent.',
    },
    {
        table: 'feature_flags',
        writer: 'bff',
        readers: ['runtime'],
        reason: 'G01: runtime app flag evaluation/snapshot reads flags; the BFF remains the operator writer for feature flag rows.',
    },
    {
        table: 'deployment_retry_policies',
        writer: 'runtime',
        readers: [],
        reason: 'G07: runtime owns the persisted deployment queue retry-policy rows; no other tier reads or writes them.',
    },
    {
        table: 'template_registry_sources',
        writer: 'project',
        readers: [],
        reason: 'G07: project owns template marketplace registry source rows and sync events.',
    },
    {
        table: 'template_registry_events',
        writer: 'project',
        readers: [],
        reason: 'G07: project records template registry sync/publish/verify events as the registry event ledger.',
    },
    {
        table: 'template_rollouts',
        writer: 'project',
        readers: [],
        reason: 'G07: project records template upgrade rollout state and per-service results.',
    },
    {
        table: 'runtime_usage_samples',
        writer: 'runtime',
        readers: ['bff'],
        reason: 'G02: runtime records node-agent door usage counters; the BFF reads them for the app usage/quota view and never writes.',
    },
    {
        table: 'runtime_health_reports',
        writer: 'health',
        readers: ['bff'],
        reason: 'G02: the health tier records workload health reports/history; the BFF reads them for the app health history view and never writes.',
    },
    {
        table: 'metric_samples',
        writer: 'bff',
        readers: ['runtime'],
        reason: 'G02: the runtime app metrics route reads platform metric samples for the workload own service; the BFF remains sole writer.',
    },
    {
        table: 'metric_rollups',
        writer: 'bff',
        readers: ['runtime'],
        reason: 'G02: the runtime app metrics series route reads platform metric rollups for the workload own service; the BFF remains sole writer.',
    },
    {
        table: 'otlp_trace_spans',
        writer: 'runtime',
        readers: ['bff'],
        reason: 'H08: runtime OTLP ingestion is the sole writer of persisted spans; the BFF trace explorer reads them scoped to currentOrganizationId and never writes.',
    },
    {
        table: 'cluster_nodes',
        writer: 'fleet',
        readers: ['identity', 'runtime'],
        reason: 'H06/I02-4: identity enforces node-selector grants and runtime evaluates fleet admission capacity from cluster_nodes read-only; fleet remains the sole writer.',
    },
    {
        table: 'cluster_server_allocations',
        writer: 'fleet',
        readers: ['runtime'],
        reason: 'I02-4: runtime fleet-capacity admission reads persisted server allocations to reject deployments that would exceed node capacity; fleet remains the sole writer.',
    },
    {
        table: 'node_drain_states',
        writer: 'fleet',
        readers: ['runtime'],
        reason: 'I02-4: runtime fleet-capacity admission reads node drain state so drained nodes are not offered as placement targets; fleet remains the sole writer.',
    },
    {
        table: 'group_setting_allows',
        writer: 'project',
        readers: ['runtime'],
        reason: 'I02-4: runtime fleet-capacity admission reads project group setting allowances for project quota context; project remains the sole writer.',
    },
    {
        table: 'project_domains',
        writer: 'project',
        readers: ['runtime'],
        reason: "runtime-app URL read model lists the workload service's own hostnames and must not write project domain rows.",
    },
    {
        table: 'service_domain_mappings',
        writer: 'project',
        readers: ['runtime'],
        reason: "runtime-app URL read model lists the workload service's own domain mappings read-only.",
    },
    {
        table: 'domain_certificates',
        writer: 'project',
        readers: ['runtime'],
        reason: 'runtime-app URL read model reports probed TLS certificate metadata read-only.',
    },
    {
        table: 'tls_certificate_versions',
        writer: 'fleet',
        readers: ['runtime'],
        reason: 'runtime-app URL read model reports active assigned TLS certificate metadata read-only.',
    },
    {
        table: 'tls_certificate_assignments',
        writer: 'fleet',
        readers: ['runtime'],
        reason: 'runtime-app URL read model resolves hostname TLS assignments read-only.',
    },
]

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
    // A shared table may be declared ONLY in SHARED_TABLES (preview_environments is).
    // Its writer is its owner: the writer is the only service allowed to mutate it.
    return SHARED_TABLES.find((entry) => entry.table === table)?.writer
}

/** Whether `table` is shared infrastructure any owner may read and write. */
export function isInfrastructure(table: string): boolean {
    return INFRASTRUCTURE_TABLES.some((entry) => entry.table === table)
}

/** Whether `service` may WRITE `table`, honouring infrastructure and shared writers. */
export function mayWrite(table: string, service: TableOwner): boolean {
    if (isInfrastructure(table)) return true
    const shared = SHARED_TABLES.find((entry) => entry.table === table)
    if (shared !== undefined) return shared.writer === service
    return TABLE_OWNERSHIP[table] === service
}

/** Whether `service` may READ `table`. */
export function mayRead(table: string, service: TableOwner): boolean {
    if (isInfrastructure(table)) return true
    const shared = SHARED_TABLES.find((entry) => entry.table === table)
    if (shared !== undefined)
        return shared.writer === service || shared.readers.includes(service)
    return TABLE_OWNERSHIP[table] === service
}
