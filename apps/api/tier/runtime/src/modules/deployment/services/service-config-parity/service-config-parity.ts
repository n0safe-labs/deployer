import {
    providerConfigSchemaById,
    runnerConfigSchemaById,
    serviceObjectShape,
} from '@deployer/contracts-entities'

/**
 * PROJ-040: the saved service config is the only thing a deploy reads, so every
 * stored field must have a declared relationship to deployment. This table IS
 * that declaration; `service-config-parity.spec.ts` fails when a schema field
 * is missing from it, when a `plan` field does not actually reach the resolved
 * plan, or when a `project`/`refused` field starts changing it.
 *
 * Verdicts:
 *  - `plan`          the field becomes part of the sealed plan
 *                    (`effectiveConfig` / `runtimeRunnerOptions` / source).
 *  - `deploy-other`  consumed elsewhere in the deploy path (env injection,
 *                    sealed manifest, trigger policy, retention, routing,
 *                    build inputs) but not by the plan resolver.
 *  - `project`       owned by svc-project/UI (identity, hierarchy, DNS, preview
 *                    topology, masking); never a deploy input.
 *  - `refused`       the write path refuses a new value; nothing is stored for
 *                    a consumer that does not exist.
 *  - `pending`       stored and not read yet, with the roadmap item that owns
 *                    wiring or deleting it. This is the only bucket allowed to
 *                    shrink into `plan` without a spec change.
 */
export type ServiceConfigVerdict =
    | { readonly kind: 'plan'; readonly readBy: string }
    | { readonly kind: 'deploy-other'; readonly readBy: string }
    | { readonly kind: 'project'; readonly readBy: string }
    | { readonly kind: 'refused'; readonly reason: string }
    | {
          readonly kind: 'pending'
          readonly item: string
          readonly reason: string
      }

const plan = (readBy: string): ServiceConfigVerdict => ({
    kind: 'plan',
    readBy,
})
const deployOther = (readBy: string): ServiceConfigVerdict => ({
    kind: 'deploy-other',
    readBy,
})
const project = (readBy: string): ServiceConfigVerdict => ({
    kind: 'project',
    readBy,
})
const refused = (reason: string): ServiceConfigVerdict => ({
    kind: 'refused',
    reason,
})
const pending = (item: string, reason: string): ServiceConfigVerdict => ({
    kind: 'pending',
    item,
    reason,
})

export const SERVICE_CONFIG_PARITY: Readonly<
    Record<string, ServiceConfigVerdict>
> = {
    // ── identity and hierarchy (svc-project owns them) ─────────────────────
    id: project('primary key'),
    projectId: project('tenant scope'),
    name: project('identity'),
    description: project('identity'),
    type: project(
        'UI composition hint; the builder/runner ids decide both the build and the run'
    ),
    parentId: project('sub-service hierarchy'),
    parentPath: project('sub-service hierarchy'),
    depth: project('sub-service hierarchy'),
    createdAt: project('row metadata'),
    updatedAt: project('row metadata'),
    // H07 persisted draft lifecycle metadata (owned by svc-project; never a deploy input).
    state: project(
        'H07 service state active|draft; deploy gate reads it, not the plan'
    ),
    revision: project(
        'H07 optimistic draft revision; API conflict metadata only'
    ),
    setup: project(
        'H07 server draft setup metadata; publish clears it before deploy'
    ),
    createdBy: project('H07 draft author audit metadata; never a deploy input'),

    // ── source and build (resolved into the plan) ──────────────────────────
    providerId: plan('effectiveConfig.providerId + source selection'),
    providerConfig: plan('nested providerConfig.* below'),
    builderId: plan('effectiveConfig.builderId -> builder/runner'),
    builderConfig: plan('nested builderConfig.* below'),

    // ── runtime shape (resolved into the plan) ─────────────────────────────
    port: plan('effectiveConfig.port + health probe port'),
    processes: plan('effectiveConfig.processes + options.processes'),
    portMappings: plan('effectiveConfig.portMappings + options.portMappings'),
    sidecars: plan('effectiveConfig.sidecars + options.sidecars'),
    configFiles: plan(
        'effectiveConfig.configFiles (name/target/sha256) + options.configFiles (content)'
    ),
    patches: plan(
        'effectiveConfig.patches (path/sha256) + executionPlan.patches (content); applied to the checkout before builder detection'
    ),
    replicas: plan('effectiveConfig.replicas + options.replicas'),
    restartPolicy: plan('effectiveConfig.restartPolicy + options.restart*'),
    resourceLimits: plan(
        'options.cpuShares/memoryLimitBytes + reservations; `storage` is refused on write (no runner enforces a quota)'
    ),
    healthCheckPath: plan('effectiveConfig.healthCheck.path'),
    healthCheckInterval: plan('effectiveConfig.healthCheck.intervalSeconds'),
    healthCheckTimeout: plan('effectiveConfig.healthCheck.timeoutSeconds'),
    healthCheckRetries: plan('effectiveConfig.healthCheck.retries'),
    healthCheckMethod: plan('effectiveConfig.healthCheck.method'),
    healthCheckScheme: plan('effectiveConfig.healthCheck.scheme'),
    healthCheckHost: plan('effectiveConfig.healthCheck.host'),
    healthCheckPort: plan('effectiveConfig.healthCheck.port'),
    healthCheckStartPeriod: plan(
        'effectiveConfig.healthCheck.startPeriodSeconds'
    ),
    healthCheckExpectedStatus: plan(
        'effectiveConfig.healthCheck.expectedStatus'
    ),
    healthCheckExpectedText: plan('effectiveConfig.healthCheck.expectedText'),
    healthCheckCommand: plan('effectiveConfig.healthCheck.command'),

    // ── consumed by the deploy path, not by the plan ───────────────────────
    environmentVariables: deployOther(
        'environment resolution + sealed manifest hashes'
    ),
    secretEnvironmentVariables: project(
        'PROJ-021 masking policy for the values above; the runtime reads the stored column, not this list'
    ),
    environmentVariableScopes: deployOther(
        'PROJ-025 build/runtime split in resolveBuildInputs: the builder gets build args + BuildKit secrets, the workload never gets a build-only key'
    ),
    environmentVariablesAudit: project(
        'per-key last-changed display; server-written, never a deploy input'
    ),
    deploymentRetention: deployOther(
        'deployment-retention.service + image garbage collection'
    ),
    customDomains: deployOther('route/traefik labels via the config resolver'),
    isActive: deployOther('deploy-hook gate (service inactive = refused)'),
    metadata: deployOther(
        'storage policy + resources fallback read by the configuration accessor'
    ),

    // ── not deploy inputs (other services own the consumer) ────────────────
    network: project('DNS provider/zone/base domain (service-network)'),
    implementsContract: project(
        'contract identity for mock/sub-service replacement'
    ),
    preview: project('preview topology template'),

    // ── refused on write: no consumer exists ───────────────────────────────
    traefikConfig: refused(
        'no reader and no editor; routes come from customDomains'
    ),

    // ── stored, unread, owned by a roadmap item ────────────────────────────
    environmentStrategies: pending(
        'DEPLOY-065',
        'the per-environment rollout strategy is read from environment rules, not from this field'
    ),

    // ── providerConfig.* ───────────────────────────────────────────────────
    'providerConfig.providerAppId': project(
        'GitHub App selection for repository operations (svc-fleet)'
    ),
    'providerConfig.sourceUrl': plan('source.repositoryUrl'),
    'providerConfig.branch': plan(
        'source.branch (unless the trigger names a ref)'
    ),
    'providerConfig.rootPath': plan('effectiveConfig.rootPath'),
    'providerConfig.buildContext': plan('effectiveConfig.buildContext'),
    'providerConfig.dockerfilePath': plan('effectiveConfig.dockerfilePath'),
    'providerConfig.image': plan('source custom image for registry providers'),
    'providerConfig.autoSyncEnabled': deployOther('deployment trigger policy'),
    'providerConfig.webhookEnabled': deployOther('deployment trigger policy'),
    'providerConfig.authSecretRef': pending(
        'PROJ-023',
        'no secret-reference resolver exists; the wizard stores the default'
    ),
    'providerConfig.watchPaths': plan(
        'effectiveConfig.watchPaths (PROJ-046 push/watch filter)'
    ),
    'providerConfig.previewBranches': deployOther(
        'GitHub push preview-branch selection in the fleet webhook'
    ),

    // ── builderConfig.* shared execution fields ────────────────────────────
    'builderConfig.strategy': plan('options.deploymentStrategy.mode'),
    'builderConfig.placement': plan(
        'options.placement (constraints + spread) via parsePlacement'
    ),
    'builderConfig.updateConfig': plan(
        'options.updateParallelism/delay/monitor/order/failureAction/maxFailureRatio'
    ),
    'builderConfig.strategyOptions': plan(
        'options.deploymentStrategy numeric knobs'
    ),
    'builderConfig.environmentStrategies': deployOther(
        'the target environment override is selected at resolution; the service default is the plan baseline'
    ),
    'builderConfig.autoSleep': plan('options.autoSleep'),
    'builderConfig.autoUpdate': deployOther(
        'the image auto-update sweep reads the policy; it is not part of a deployment plan'
    ),
    'builderConfig.environmentAutoSleep': deployOther(
        'the target environment policy is merged into options.autoSleep at resolution'
    ),
    'builderConfig.autoscaling': plan('options.autoscaling'),
    'builderConfig.securityScan': plan(
        'the sealed plan.securityScan the build result is gated against'
    ),
    'builderConfig.builder': plan(
        'the explicit toolchain for a manual service changes the builder and runner'
    ),
    'builderConfig.startCommand': plan(
        'effectiveConfig.startCommand + options.startupCommand'
    ),
    'builderConfig.args': plan('effectiveConfig.args'),
    'builderConfig.ports': plan(
        'effectiveConfig.ports (first port is the fallback)'
    ),
    'builderConfig.volumes': pending(
        'PROJ-044',
        'typed volumes are stored and read by svc-project for teardown; the runtime plan still reads legacy volumeMounts'
    ),
    'builderConfig.volumeMounts': plan(
        'effectiveConfig.volumes + PROJ-044 stable volume names'
    ),
    'builderConfig.secretRefs': plan(
        'effectiveConfig.secretRefs -> swarm secret mounts'
    ),
    'builderConfig.networkMode': plan('options.networkMode'),
    'builderConfig.gracefulShutdownSeconds': plan(
        'options.stopGraceSeconds via resolveRuntimeRunnerOptions'
    ),
    'builderConfig.preDeployCommand': plan(
        'lifecycleCommands.preDeployCommand'
    ),
    'builderConfig.preDeploySnapshot': plan(
        'lifecycleCommands.preDeploySnapshot -> workflow takes a managed-database backup before the migration'
    ),
    'builderConfig.requirePreDeployMigration': plan(
        'lifecycleCommands.requirePreDeployMigration -> workflow refuses to route without a migration'
    ),
    'builderConfig.postDeployCommand': plan(
        'lifecycleCommands.postDeployCommand'
    ),
    'builderConfig.lifecycleCommandTimeoutSeconds': deployOther(
        'bounds the pre/post deploy executor (DEPLOY-054); execution setting, not plan input'
    ),
    'builderConfig.buildArgs': deployOther(
        'build inputs (DEPLOY-048), never the plan'
    ),
    'builderConfig.buildResources': plan(
        'effectiveConfig.buildResources -> artifact builder timeout/CPU/memory limits'
    ),
    'builderConfig.buildSecrets': deployOther(
        'BuildKit secrets resolved per environment (DEPLOY-048)'
    ),
    'builderConfig.replicas': deployOther(
        'runtime configuration accessor -> desired replicas'
    ),

    // ── builderConfig.* of the cluster-API runners ──────────────────────────
    'builderConfig.namespace': plan(
        'runtimeRunnerOptions.kubernetes.namespace -> Kubernetes target namespace'
    ),
    'builderConfig.deploymentName': plan(
        'runtimeRunnerOptions.kubernetes.deploymentName -> Deployment/Service name'
    ),
    'builderConfig.serviceAccountName': plan(
        'runtimeRunnerOptions.kubernetes.serviceAccountName -> pod service account'
    ),
    'builderConfig.queueName': refused(
        'the worker-runtime runner is unavailable (PROJ-041)'
    ),
    'builderConfig.concurrency': refused(
        'the worker-runtime runner is unavailable (PROJ-041)'
    ),
    'builderConfig.maxRetries': refused(
        'the worker-runtime runner is unavailable (PROJ-041)'
    ),
    'builderConfig.jobName': plan(
        'runtimeRunnerOptions.nomad.jobName -> Nomad job id'
    ),
    'builderConfig.datacenter': plan(
        'runtimeRunnerOptions.nomad.datacenter -> Nomad datacenter'
    ),
    'builderConfig.nomadNamespace': plan(
        'runtimeRunnerOptions.nomad.nomadNamespace -> Nomad namespace'
    ),
    'builderConfig.buildCommand': plan(
        'runtimeRunnerOptions.staticSite.buildCommand -> generated Dockerfile'
    ),
    'builderConfig.outputDir': plan(
        'runtimeRunnerOptions.staticSite.outputDir -> generated Dockerfile'
    ),
    'builderConfig.indexFile': plan(
        'runtimeRunnerOptions.staticSite.indexFile -> directory index + SPA fallback'
    ),
    'builderConfig.errorPage': plan(
        'runtimeRunnerOptions.staticSite.errorPage -> generated nginx 404'
    ),
    'builderConfig.buildImage': plan(
        'runtimeRunnerOptions.staticSite.buildImage -> generated Dockerfile'
    ),
    'builderConfig.spaFallback': plan(
        'runtimeRunnerOptions.staticSite.spaFallback -> generated nginx fallback'
    ),
    'builderConfig.trailingSlash': plan(
        'runtimeRunnerOptions.staticSite.trailingSlash -> generated nginx rewrite'
    ),
    'builderConfig.cleanUrls': plan(
        'runtimeRunnerOptions.staticSite.cleanUrls -> generated nginx try_files'
    ),
    'builderConfig.cacheControl': plan(
        'runtimeRunnerOptions.staticSite.cacheControl -> generated nginx Cache-Control'
    ),
    'builderConfig.headers': plan(
        'runtimeRunnerOptions.staticSite.headers -> generated nginx add_header'
    ),
    'builderConfig.redirects': plan(
        'runtimeRunnerOptions.staticSite.redirects -> generated nginx redirects'
    ),
    'builderConfig.appName': pending(
        'PROJ-040',
        'the compose runner derives the project name'
    ),
    'builderConfig.composeFile': pending(
        'PROJ-040',
        'the compose runner auto-detects the file instead of reading this path'
    ),
    'builderConfig.composeContent': pending(
        'PROJ-040',
        'pasted compose content is stored and never written to the checkout'
    ),
    'builderConfig.composeProjectName': pending(
        'PROJ-040',
        'the compose runner derives the project name'
    ),
    'builderConfig.profiles': pending(
        'PROJ-040',
        'compose profiles are stored; the resolver never sets dockerCompose.profiles'
    ),
    'builderConfig.environment': pending(
        'PROJ-040',
        'compose-level env is stored; the service env chain is the injected one'
    ),
    'builderConfig.declaredServices': pending(
        'PROJ-040',
        'read-model of the compose file; never consumed'
    ),
    'builderConfig.subServices': pending(
        'PROJ-040',
        'orchestrator children are real service rows; this list is a read-model'
    ),
    'builderConfig.autoDeploySubtree': pending(
        'PROJ-040',
        'no trigger reads the subtree scope'
    ),
    'builderConfig.previewScope': pending(
        'PROJ-040',
        'no preview resolver reads this scope'
    ),
    'builderConfig.implements': refused(
        'the mock runner is unavailable (PROJ-041): mocks are a preview mode, not a deployable runner'
    ),
    'builderConfig.engine': refused(
        'the mock runner is unavailable (PROJ-041)'
    ),
    'builderConfig.source': refused(
        'the mock runner is unavailable (PROJ-041)'
    ),
    'builderConfig.behavior': refused(
        'the mock runner is unavailable (PROJ-041)'
    ),
    'builderConfig.previewOnly': refused(
        'the mock runner is unavailable (PROJ-041)'
    ),
}

/**
 * Every stored key the parity table must classify: the service DTO's own keys,
 * every provider-config key and every runner-config key, across all unions.
 */
export function storedServiceConfigKeys(): string[] {
    const keys = new Set(Object.keys(serviceObjectShape.shape))
    for (const schema of Object.values(providerConfigSchemaById)) {
        for (const key of Object.keys(schema.shape)) {
            keys.add(`providerConfig.${key}`)
        }
    }
    for (const schema of Object.values(runnerConfigSchemaById)) {
        for (const key of Object.keys(schema.shape)) {
            keys.add(`builderConfig.${key}`)
        }
    }
    return [...keys].sort()
}
