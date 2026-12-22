import {
    runtimeFeatureSchema,
    runtimeScopeSchema,
    type RuntimeAppPolicy,
    type RuntimeAppPolicyScopeKind,
} from '@deployer/bff-contracts/modules/runtime-app'

/**
 * Pure model helpers for the runtime capability policy screen.
 *
 * Drafts hold select values as strings (empty means "not chosen yet") so the
 * form can render before a target is picked. Validation mirrors the server's
 * scope-coherence rules; feature and scope membership comes from the shared
 * runtime-app schemas so the form cannot drift from the contract.
 */

export type RuntimePolicyFeature = RuntimeAppPolicy['allowedFeatures'][number]
export type RuntimePolicyScope = RuntimeAppPolicy['allowedScopes'][number]

export type RuntimePolicyDraft = {
    readonly scopeKind: RuntimeAppPolicyScopeKind
    readonly projectId: string
    readonly deploymentId: string
    readonly allowedFeatures: RuntimePolicyFeature[]
    readonly deniedProcedures: string[]
    readonly allowedScopes: RuntimePolicyScope[]
    readonly revision: number | null
}

export const RUNTIME_POLICY_SCOPE_KIND_OPTIONS: readonly {
    readonly value: RuntimeAppPolicyScopeKind
    readonly label: string
    readonly hint: string
}[] = [
    {
        value: 'organization',
        label: 'Organization',
        hint: 'Applies to every workload in the organization.',
    },
    {
        value: 'project',
        label: 'Project',
        hint: 'Applies to workloads in one project; deployment policies are more specific.',
    },
    {
        value: 'deployment',
        label: 'Deployment',
        hint: 'Applies to one deployment; the most specific policy.',
    },
]

const FEATURE_COPY: Readonly<
    Record<
        RuntimePolicyFeature,
        { readonly label: string; readonly hint: string }
    >
> = {
    identity: {
        label: 'Identity',
        hint: 'Call whoami and deployment metadata.',
    },
    discovery: {
        label: 'Discovery',
        hint: 'Resolve and list services on the runtime socket.',
    },
    config: {
        label: 'Config',
        hint: 'Read the app configuration snapshot and watch changes.',
    },
    flags: {
        label: 'Flags',
        hint: 'Evaluate flags and read flag snapshots.',
    },
    logs: {
        label: 'Logs',
        hint: 'Query and stream the workload logs.',
    },
    metrics: {
        label: 'Metrics',
        hint: 'Query own metrics and the scrape descriptor.',
    },
    health: {
        label: 'Health',
        hint: 'Read own health and readiness history.',
    },
    processes: {
        label: 'Processes',
        hint: 'Read the process list for the workload.',
    },
    jobs: {
        label: 'Jobs',
        hint: 'Run jobs and read job status.',
    },
    schedules: {
        label: 'Schedules',
        hint: 'Read and manage app schedules.',
    },
    events: {
        label: 'Events',
        hint: 'Publish events and subscribe to streams.',
    },
    storage: {
        label: 'Storage',
        hint: 'Use app storage volumes and presigned URLs.',
    },
    usage: {
        label: 'Usage',
        hint: 'Read own request and quota usage.',
    },
    database: {
        label: 'Databases',
        hint: 'Use managed databases, helpers, rotation and branches.',
    },
    secrets: {
        label: 'Secrets',
        hint: 'List, read and rotate workload secrets.',
    },
    auth: {
        label: 'Auth',
        hint: 'Mint and verify peer workload assertions.',
    },
    access_log: {
        label: 'Access log',
        hint: 'Query sampled access logs for the service host.',
    },
    gateway: {
        label: 'Remote runtime gateway',
        hint: 'Exchange runtime tokens for short-lived gateway sessions and inspect sessions.',
    },
    network: {
        label: 'App network',
        hint: 'Own URLs, hostnames, TLS routes and public child ports.',
    },
    webhooks: {
        label: 'Webhooks',
        hint: 'Use inbound public webhook endpoints and outbound event subscriptions and deliveries.',
    },
    cdn: {
        label: 'CDN',
        hint: 'Request self-service CDN purges for own hosts.',
    },
    sidecars: {
        label: 'Sidecars',
        hint: 'Manage dynamic sidecar lifecycle attached to the workload.',
    },
}

export const RUNTIME_FEATURE_OPTIONS: readonly {
    readonly value: RuntimePolicyFeature
    readonly label: string
    readonly hint: string
}[] = runtimeFeatureSchema.options.map((feature) => ({
    value: feature,
    label: FEATURE_COPY[feature].label,
    hint: FEATURE_COPY[feature].hint,
}))

export const RUNTIME_SCOPE_LABELS: Readonly<
    Record<RuntimePolicyScope, string>
> = {
    identity: 'Identity',
    discovery: 'Discovery',
    'config.read': 'Config read',
    'flags.read': 'Flags read',
    'logs.read': 'Logs read',
    'logs.write': 'Logs write',
    'metrics.read': 'Metrics read',
    'metrics.write': 'Metrics write',
    'usage.read': 'Usage read',
    'health.read': 'Health read',
    'health.report': 'Health report',
    'storage.read': 'Storage read',
    'storage.write': 'Storage write',
    'database.read': 'Database read',
    'database.write': 'Database write',
    'secrets.metadata': 'Secrets metadata',
    'secrets.read': 'Secrets read',
    'secrets.write': 'Secrets write',
    'secrets.rotate': 'Secrets rotate',
    'processes.read': 'Processes read',
    'processes.write': 'Processes write',
    'processes.exec': 'Processes exec',
    'jobs.read': 'Jobs read',
    'jobs.write': 'Jobs write',
    'schedules.read': 'Schedules read',
    'schedules.manage': 'Schedules manage',
    'events.read': 'Events read',
    'events.publish': 'Events publish',
    'auth.peer': 'Auth peer',
    'auth.verify': 'Auth verify',
    'access_log.read': 'Access log read',
    'gateway.exchange': 'Gateway exchange',
    'gateway.read': 'Gateway read',
    'gateway.revoke': 'Gateway revoke',
    'network.read': 'Network read',
    'network.manage': 'Network manage',
    'webhooks.read': 'Webhooks read',
    'webhooks.manage': 'Webhooks manage',
    'cdn.read': 'CDN read',
    'cdn.write': 'CDN write',
    'sidecars.read': 'Sidecars read',
    'sidecars.manage': 'Sidecars manage',
}

export const RUNTIME_SCOPE_OPTIONS: readonly {
    readonly value: RuntimePolicyScope
    readonly label: string
}[] = runtimeScopeSchema.options.map((scope) => ({
    value: scope,
    label: RUNTIME_SCOPE_LABELS[scope],
}))

export function createPolicyDraftDefaults(
    scopeKind: RuntimeAppPolicyScopeKind = 'organization'
): RuntimePolicyDraft {
    return {
        scopeKind,
        projectId: '',
        deploymentId: '',
        allowedFeatures: [],
        deniedProcedures: [],
        allowedScopes: [],
        revision: null,
    }
}

export function policyDraftFromPolicy(
    policy: RuntimeAppPolicy
): RuntimePolicyDraft {
    return {
        scopeKind: policy.scopeKind,
        projectId: policy.projectId ?? '',
        deploymentId: policy.deploymentId ?? '',
        allowedFeatures: [...policy.allowedFeatures],
        deniedProcedures: [...policy.deniedProcedures],
        allowedScopes: [...policy.allowedScopes],
        revision: policy.revision,
    }
}

/** Toggle one value in a draft list without mutating the input list. */
export function toggleListValue<T>(list: readonly T[], value: T): T[] {
    return list.includes(value)
        ? list.filter((candidate) => candidate !== value)
        : [...list, value]
}

export type PolicyDraftIssue = {
    readonly field: 'projectId' | 'deploymentId' | 'deniedProcedures'
    readonly message: string
}

/**
 * Domain errors the form shows before posting. When `validProcedureIds` is
 * supplied, denied procedure ids are checked against the runtime registry;
 * without it only the non-empty string rule is enforced.
 */
export function validatePolicyDraft(
    draft: RuntimePolicyDraft,
    validProcedureIds?: readonly string[]
): PolicyDraftIssue[] {
    const issues: PolicyDraftIssue[] = []

    if (draft.scopeKind === 'project' && draft.projectId.trim() === '') {
        issues.push({
            field: 'projectId',
            message: 'Choose the project this policy applies to.',
        })
    }
    if (draft.scopeKind === 'deployment' && draft.deploymentId.trim() === '') {
        issues.push({
            field: 'deploymentId',
            message: 'Choose the deployment this policy applies to.',
        })
    }

    if (draft.deniedProcedures.some((entry) => entry.trim() === '')) {
        issues.push({
            field: 'deniedProcedures',
            message: 'Remove empty denied procedure entries.',
        })
    } else if (validProcedureIds !== undefined) {
        const unknown = draft.deniedProcedures.filter(
            (procedure) => !validProcedureIds.includes(procedure)
        )
        if (unknown.length > 0) {
            issues.push({
                field: 'deniedProcedures',
                message: `Unknown runtime procedure${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}.`,
            })
        }
    }

    return issues
}

export function policySummary(policy: RuntimeAppPolicy): string {
    return `${policy.allowedFeatures.length} features · ${policy.deniedProcedures.length} denied procedures · ${policy.allowedScopes.length} scopes`
}

function shortRef(ref: string): string {
    return ref.length > 10 ? ref.slice(0, 8) : ref
}

export function scopeLabel(
    policy: Pick<
        RuntimeAppPolicy,
        'scopeKind' | 'scopeRef' | 'projectId' | 'deploymentId'
    >
): string {
    switch (policy.scopeKind) {
        case 'organization':
            return 'Organization'
        case 'project':
            return `Project ${shortRef(policy.projectId ?? policy.scopeRef)}`
        case 'deployment':
            return `Deployment ${shortRef(policy.deploymentId ?? policy.scopeRef)}`
    }
}
