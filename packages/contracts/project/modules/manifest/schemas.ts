import z from 'zod/v4'

import {
    serviceProviderTypeSchema,
    serviceRunnerTypeSchema,
    serviceTypeSchema,
    environmentKindSchema,
} from '@deployer/contracts-common'
import { previewSourceTemplateSchema } from '@deployer/contracts-entities'

import { manifestReleasePolicySchema } from './release-policy/release-policy'

/**
 * `deployer.yaml` — the declarative description of a project.
 *
 * ── WHAT THIS FILE IS, AND IS NOT ───────────────────────────────────────────
 * It is the SCHEMA plus the plan/apply/generate/drift contract of the first
 * production slice (`FEAT-087` / `PROJ-053`). The repo file is the source
 * (`DEC-FEAT-4`): a project described by a manifest is "file-managed", and the
 * UI is read-only for every field the file owns.
 *
 * It deliberately does NOT own:
 *  - the git-backed config store (another agent; `repository` is metadata only),
 *  - preview execution / teardown (`PROJ-164`; the per-dependency policy is
 *    described here and compiled into the existing topology resolver's shape),
 *  - secrets encryption (`sync: false` means "never read or write the value").
 *
 * ── VERSIONING ──────────────────────────────────────────────────────────────
 * `apiVersion` is a literal. A v2 shape is a NEW literal in a new module, never
 * a silent widening of this one: the schema is public surface.
 */
export const DEPLOYER_MANIFEST_API_VERSION = 'deployer/v1' as const

/** A scalar config value. `null` unsets the key when levels merge. */
export const manifestConfigValueSchema = z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
])
export type ManifestConfigValue = z.infer<typeof manifestConfigValueSchema>

/**
 * CONFIG LEVELS — organization defaults → project → service.
 *
 * Merge rule: shallow, key by key; a later level replaces an earlier one and
 * `null` removes the key. Service-level maps live under the service NAME, so a
 * rename is an explicit diff instead of a silent move.
 */
export const manifestConfigSchema = z
    .object({
        /**
         * The lock marker (`DEC-FEAT-4`). `file` = the repo file is the source
         * and UI writes to owned fields are refused. There is no other value
         * in v1: a manifest that does not want the lock should not be applied.
         */
        managedBy: z.literal('file').default('file'),
        organization: z
            .record(z.string(), manifestConfigValueSchema)
            .default({}),
        project: z.record(z.string(), manifestConfigValueSchema).default({}),
        services: z
            .record(z.string(), z.record(z.string(), manifestConfigValueSchema))
            .default({}),
    })
    .strict()
export type ManifestConfig = z.infer<typeof manifestConfigSchema>

/**
 * PREVIEW STRATEGY — per-PR vs per-branch, reuse vs create per dependency,
 * TTL and quota (`PROJ-164`). The per-dependency `mode` below refines it.
 */
export const manifestPreviewStrategySchema = z.enum([
    'per-pr',
    'per-branch',
    'disabled',
])
export type ManifestPreviewStrategy = z.infer<
    typeof manifestPreviewStrategySchema
>

export const manifestPreviewSchema = z
    .object({
        strategy: manifestPreviewStrategySchema.default('per-pr'),
        /** Whether a dependency is reused or created for a new preview. */
        dependencyMode: z.enum(['reuse', 'create']).default('create'),
        ttlHours: z
            .int()
            .positive()
            .max(24 * 30)
            .default(72),
        quota: z
            .object({
                maxEnvironments: z.int().positive().optional(),
                cpus: z.number().positive().optional(),
                memory: z.string().optional(),
                storage: z.string().optional(),
            })
            .strict()
            .optional(),
    })
    .strict()
export type ManifestPreview = z.infer<typeof manifestPreviewSchema>

/**
 * DEPENDENCY MODES (`PROJ-164`). Resolved through the existing preview/topology
 * resolver, never ad hoc:
 *  - `isolated` / `ephemeral` → `linked-preview` (a per-preview instance),
 *  - `staging`               → `fixed` to `staging`,
 *  - `shared`                → `fixed` to the dependency's environment
 *                              (default `production`),
 *  - `external`              → outside the platform; no topology node, the link
 *                              values are injected as environment refs.
 */
export const manifestDependencyModeSchema = z.enum([
    'shared',
    'staging',
    'isolated',
    'ephemeral',
    'external',
])
export type ManifestDependencyMode = z.infer<
    typeof manifestDependencyModeSchema
>

export const manifestDependencySeedSchema = z.enum([
    'none',
    'schema',
    'latest-backup',
])
export type ManifestDependencySeed = z.infer<
    typeof manifestDependencySeedSchema
>

/**
 * What teardown does with a target the edge created. Aligned with PROJ-164's
 * `service_dependencies.target_config.lifecycle` so apply writes the SAME
 * shape the preview engine reads — no translation table, no drift.
 */
export const manifestDependencyLifecycleSchema = z.enum(['destroy', 'keep'])
export type ManifestDependencyLifecycle = z.infer<
    typeof manifestDependencyLifecycleSchema
>

export const manifestDependencyQuotaSchema = z
    .object({
        cpus: z.number().positive().optional(),
        memory: z.string().optional(),
        storage: z.string().optional(),
        maxInstances: z.int().positive().optional(),
    })
    .strict()

/**
 * `link: { DATABASE_URL: "${{db.url}}" }` — the ENV names a preview injects.
 * Values are templates resolved by the preview engine to environment refs;
 * they are never plaintext secrets.
 */
export const manifestDependencyLinkSchema = z.record(
    z.string().min(1),
    z
        .string()
        .regex(
            /^\$\{\{[^{}]+\}\}$/,
            'link values must be references like ${{db.url}}, never plaintext'
        )
)

export const manifestDependencySchema = z
    .object({
        service: z.string().min(1),
        mode: manifestDependencyModeSchema.default('shared'),
        /** Target environment for `staging` / `shared`, target ref for `external`. */
        environment: z.string().min(1).optional(),
        link: manifestDependencyLinkSchema.default({}),
        seed: manifestDependencySeedSchema.default('none'),
        lifecycle: manifestDependencyLifecycleSchema.default('destroy'),
        /** Preview-engine resource ceiling for a target this edge creates. */
        quota: manifestDependencyQuotaSchema.optional(),
    })
    .strict()
    .superRefine((dependency, ctx) => {
        if (dependency.mode === 'staging' && !dependency.environment) {
            ctx.addIssue({
                code: 'custom',
                path: ['environment'],
                message: "mode 'staging' requires the environment to reuse.",
            })
        }
        if (
            dependency.mode === 'external' &&
            dependency.lifecycle === 'destroy'
        ) {
            ctx.addIssue({
                code: 'custom',
                path: ['lifecycle'],
                message:
                    "mode 'external' cannot own teardown: set lifecycle 'keep'.",
            })
        }
    })
export type ManifestDependency = z.infer<typeof manifestDependencySchema>

/** A literal env value, a ref to an existing value, or a manually-owned secret. */
export const manifestEnvRefSchema = z
    .object({
        ref: z.enum(['project', 'environment', 'service']),
        key: z.string().min(1),
        /** `ref: 'service'`: which service's value to read. */
        service: z.string().min(1).optional(),
    })
    .strict()
export type ManifestEnvRef = z.infer<typeof manifestEnvRefSchema>

/**
 * `sync: false` — the key is declared but its VALUE is never read or written by
 * plan/apply. This is the "secrets as refs" rule from `FEAT-087`: a generated
 * manifest carries `{ sync: false }` instead of a secret.
 */
export const manifestEnvManualSchema = z
    .object({
        sync: z.literal(false),
        /** The key to check for presence; defaults to the map key. */
        key: z.string().min(1).optional(),
    })
    .strict()
export type ManifestEnvManual = z.infer<typeof manifestEnvManualSchema>

export const manifestEnvEntrySchema = z.union([
    z.string(),
    manifestEnvRefSchema,
    manifestEnvManualSchema,
])
export type ManifestEnvEntry = z.infer<typeof manifestEnvEntrySchema>

/**
 * P0-4 layer 1 — a manifest volume source is either a named volume or an
 * absolute host path under an explicit allowlist.
 *
 * Inventory of generated manifests (`manifest-diff.ts` `mountToVolume`, from
 * legacy `volumeMounts`) shows named volumes `data`, `cache`, `uploads`,
 * `deployer_<id8>_<slug>`, `shop-data` and binds under `/srv`, `/data`,
 * `/cache`. Nothing outside that set is evidence, so `/home`, `/var`, `/app`,
 * `/etc`, `/root`, `/opt` and `/mnt` are refused by the allowlist.
 *
 * The deny rules run FIRST and independently of the allowlist: widening the
 * allowlist later must not re-admit the Docker socket, the agent runtime
 * directories or the kernel pseudo filesystems. This is layer 1 (schema); the
 * runner-side guard is layer 2, owned by svc-runtime.
 */
const manifestVolumeNamePattern = /^[a-z0-9][a-z0-9_-]*$/
const manifestVolumeHostPathAllowlist = ['/srv', '/data', '/cache'] as const

const isManifestVolumePathWithin = (value: string, root: string): boolean =>
    value === root || value.startsWith(`${root}/`)

function manifestVolumeSourceViolation(value: string): string | null {
    if (value.includes('\0')) {
        return 'volume source must not contain a NUL byte.'
    }
    if (value.split('/').includes('..')) {
        return 'volume source must not contain ".." traversal.'
    }
    if (value === '/var/run/docker.sock') {
        return 'volume source must not be the Docker socket (/var/run/docker.sock).'
    }
    if (
        isManifestVolumePathWithin(value, '/run/deployer-node') ||
        isManifestVolumePathWithin(value, '/run/deployer-runtime')
    ) {
        return 'volume source must not be the node agent/runtime directory (/run/deployer-node, /run/deployer-runtime).'
    }
    if (
        isManifestVolumePathWithin(value, '/proc') ||
        isManifestVolumePathWithin(value, '/sys') ||
        isManifestVolumePathWithin(value, '/dev')
    ) {
        return 'volume source must not be the kernel/pseudo filesystem (/proc, /sys, /dev).'
    }
    if (value.startsWith('/')) {
        return manifestVolumeHostPathAllowlist.some((root) =>
            isManifestVolumePathWithin(value, root)
        )
            ? null
            : 'absolute volume sources must be under the host path allowlist /srv, /data or /cache.'
    }
    if (manifestVolumeNamePattern.test(value)) {
        return null
    }
    return 'volume source must be a named volume or an absolute allowlisted host path.'
}

export const manifestVolumeSchema = z
    .object({
        source: z
            .string()
            .min(1)
            .superRefine((value, ctx) => {
                const issue = manifestVolumeSourceViolation(value)
                if (issue !== null) {
                    ctx.addIssue({ code: 'custom', message: issue })
                }
            }),
        target: z.string().min(1),
        readOnly: z.boolean().optional(),
    })
    .strict()
export type ManifestVolume = z.infer<typeof manifestVolumeSchema>

export const manifestHealthSchema = z
    .object({
        path: z.string().min(1).optional(),
        interval: z.int().positive().optional(),
        timeout: z.int().positive().optional(),
        retries: z.int().nonnegative().optional(),
    })
    .strict()

export const manifestProviderSchema = z
    .object({
        id: serviceProviderTypeSchema,
        /** Partial provider config, merged over the provider's defaults. */
        config: z.record(z.string(), z.unknown()).optional(),
    })
    .strict()

export const manifestBuilderSchema = z
    .object({
        id: serviceRunnerTypeSchema,
        /** Partial runner config, merged over the runner's defaults. */
        config: z.record(z.string(), z.unknown()).optional(),
    })
    .strict()

export const manifestServiceSchema = z
    .object({
        name: z.string().min(1).max(100),
        /**
         * The declared group this service sits in. `null` (or omitted) = the
         * project's own root group, so a file without groups still means
         * "everything at the top".
         */
        group: z.string().min(1).nullable().optional(),
        type: serviceTypeSchema.default('application'),
        description: z.string().nullable().optional(),
        provider: manifestProviderSchema,
        builder: manifestBuilderSchema,
        port: z.int().positive().max(65535).optional(),
        env: z.record(z.string(), manifestEnvEntrySchema).optional(),
        volumes: z.array(manifestVolumeSchema).default([]),
        health: manifestHealthSchema.optional(),
        /** Shorthand edges; default policy `isolated`. */
        dependsOn: z.array(z.string().min(1)).default([]),
        /** Rich edges (`PROJ-164`). A rich entry wins over the shorthand. */
        dependencies: z.array(manifestDependencySchema).default([]),
        /** Service-level custom domains. */
        domains: z.array(z.string().min(1)).default([]),
        /** The existing per-service preview template (resolver input). */
        preview: previewSourceTemplateSchema.optional(),
        /**
         * WHEN a release starts, plus its freeze windows, concurrency and hook
         * scripts. The same shape the server stores and the dashboard edits; a
         * file-managed service carries it so the repository describes the
         * release policy, not just the workload.
         */
        release: manifestReleasePolicySchema.optional(),
        resourceLimits: z
            .object({
                memory: z.string().optional(),
                cpu: z.string().optional(),
                storage: z.string().optional(),
            })
            .strict()
            .optional(),
    })
    .strict()
    .superRefine((service, ctx) => {
        const seen = new Set<string>()
        for (const dependency of service.dependencies) {
            if (seen.has(dependency.service)) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['dependencies'],
                    message: `Duplicate dependency on "${dependency.service}".`,
                })
            }
            seen.add(dependency.service)
            if (dependency.service === service.name) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['dependencies'],
                    message: 'A service cannot depend on itself.',
                })
            }
        }
        for (const name of service.dependsOn) {
            if (name === service.name) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['dependsOn'],
                    message: 'A service cannot depend on itself.',
                })
            }
        }
        if (service.env) {
            for (const [key, entry] of Object.entries(service.env)) {
                if (
                    typeof entry === 'object' &&
                    'ref' in entry &&
                    entry.ref === 'service' &&
                    !entry.service
                ) {
                    ctx.addIssue({
                        code: 'custom',
                        path: ['env', key],
                        message:
                            'An env ref to a service must name the source service.',
                    })
                }
            }
        }
    })
export type ManifestService = z.infer<typeof manifestServiceSchema>

export const manifestEnvironmentSchema = z
    .object({
        name: z.string().min(1).max(100),
        kind: environmentKindSchema.default('stable'),
        description: z.string().nullable().optional(),
    })
    .strict()
export type ManifestEnvironment = z.infer<typeof manifestEnvironmentSchema>

/**
 * A group in the project's tree. `parent: null` (or omitted) means the
 * project's own root group, so the file never names the tree above it.
 * Identity is the NAME: a rename is a remove + create, not a silent move.
 */
export const manifestGroupSchema = z
    .object({
        name: z.string().min(1).max(100),
        parent: z.string().min(1).nullable().optional(),
        description: z.string().nullable().optional(),
    })
    .strict()
export type ManifestGroup = z.infer<typeof manifestGroupSchema>

/**
 * `repository` — optional source metadata for the config-as-code feature.
 * Recorded only; the git-backed store is owned elsewhere.
 */
export const manifestRepositorySchema = z
    .object({
        repo: z.string().min(1).optional(),
        path: z.string().min(1).default('deployer.yaml'),
        commit: z.string().min(1).optional(),
    })
    .strict()

export const deployerManifestSchema = z
    .object({
        apiVersion: z.literal(DEPLOYER_MANIFEST_API_VERSION),
        kind: z.literal('Project').default('Project'),
        repository: manifestRepositorySchema.optional(),
        project: z
            .object({
                name: z.string().min(1).max(100),
                description: z.string().nullable().optional(),
                baseDomain: z.string().nullable().optional(),
            })
            .strict(),
        environments: z.array(manifestEnvironmentSchema).default([]),
        config: manifestConfigSchema.default({
            managedBy: 'file',
            organization: {},
            project: {},
            services: {},
        }),
        preview: manifestPreviewSchema.optional(),
        /** Project-level verified domains. Described; not applied in this slice. */
        domains: z.array(z.string().min(1)).default([]),
        /** The group tree below this project's own group. */
        groups: z.array(manifestGroupSchema).default([]),
        services: z.array(manifestServiceSchema).default([]),
    })
    .strict()
    .superRefine((manifest, ctx) => {
        const groupNames = new Set<string>()
        const parentOf = new Map<string, string | null>()
        for (const group of manifest.groups) {
            if (groupNames.has(group.name)) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['groups'],
                    message: `Duplicate group "${group.name}".`,
                })
            }
            groupNames.add(group.name)
            parentOf.set(group.name, group.parent ?? null)
        }
        for (const group of manifest.groups) {
            if (group.parent !== undefined && group.parent !== null) {
                if (!groupNames.has(group.parent)) {
                    ctx.addIssue({
                        code: 'custom',
                        path: ['groups'],
                        message: `Group "${group.name}" has unknown parent "${group.parent}".`,
                    })
                } else {
                    const seen = new Set<string>([group.name])
                    let cursor: string | null = group.parent
                    while (cursor !== null) {
                        if (seen.has(cursor)) {
                            ctx.addIssue({
                                code: 'custom',
                                path: ['groups'],
                                message: `Group "${group.name}" is its own ancestor.`,
                            })
                            break
                        }
                        seen.add(cursor)
                        cursor = parentOf.get(cursor) ?? null
                    }
                }
            }
        }
        for (const service of manifest.services) {
            if (
                service.group !== undefined &&
                service.group !== null &&
                !groupNames.has(service.group)
            ) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['services'],
                    message: `"${service.name}" is in unknown group "${service.group}".`,
                })
            }
        }

        const names = new Set<string>()
        for (const service of manifest.services) {
            if (names.has(service.name)) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['services'],
                    message: `Duplicate service "${service.name}".`,
                })
            }
            names.add(service.name)
        }
        for (const service of manifest.services) {
            for (const dependency of service.dependencies) {
                if (
                    dependency.mode !== 'external' &&
                    !names.has(dependency.service)
                ) {
                    ctx.addIssue({
                        code: 'custom',
                        path: ['services'],
                        message: `"${service.name}" depends on unknown service "${dependency.service}".`,
                    })
                }
            }
            for (const name of service.dependsOn) {
                if (!names.has(name)) {
                    ctx.addIssue({
                        code: 'custom',
                        path: ['services'],
                        message: `"${service.name}" depends on unknown service "${name}".`,
                    })
                }
            }
            for (const name of Object.keys(manifest.config.services)) {
                if (!names.has(name)) {
                    ctx.addIssue({
                        code: 'custom',
                        path: ['config', 'services'],
                        message: `Config override for unknown service "${name}".`,
                    })
                }
            }
        }
    })
export type DeployerManifest = z.infer<typeof deployerManifestSchema>

export const manifestIssueSchema = z.object({
    path: z.string(),
    message: z.string(),
    severity: z.enum(['error', 'warning', 'info']),
})
export type ManifestIssue = z.infer<typeof manifestIssueSchema>

export const manifestChangeFieldSchema = z.object({
    field: z.string(),
    from: z.unknown(),
    to: z.unknown(),
})
export type ManifestChangeField = z.infer<typeof manifestChangeFieldSchema>

export const manifestChangeActionSchema = z.enum([
    'create',
    'update',
    'unchanged',
    'remove',
    'manual',
])
export type ManifestChangeAction = z.infer<typeof manifestChangeActionSchema>

export const manifestChangeSchema = z.object({
    entity: z.enum([
        'project',
        'environment',
        'group',
        'service',
        'dependency',
        'release',
        'config',
        'lock',
        'domain',
    ]),
    name: z.string(),
    action: manifestChangeActionSchema,
    fields: z.array(manifestChangeFieldSchema).default([]),
})
export type ManifestChange = z.infer<typeof manifestChangeSchema>

export const manifestPlanSummarySchema = z.object({
    create: z.int().nonnegative(),
    update: z.int().nonnegative(),
    unchanged: z.int().nonnegative(),
    remove: z.int().nonnegative(),
    manual: z.int().nonnegative(),
    errors: z.int().nonnegative(),
})
export type ManifestPlanSummary = z.infer<typeof manifestPlanSummarySchema>

export const manifestResolvedConfigSchema = z.object({
    /** The merged organization → project value map (no service overrides). */
    project: z.record(z.string(), manifestConfigValueSchema),
    /** Per-service merged value map. */
    services: z.record(
        z.string(),
        z.record(z.string(), manifestConfigValueSchema)
    ),
})
export type ManifestResolvedConfig = z.infer<
    typeof manifestResolvedConfigSchema
>

/** A resolved preview hop. Names, not ids: the manifest may not exist yet. */
export const manifestPreviewNodeSchema = z.object({
    service: z.string(),
    /**
     * The resolver's own kinds, plus PROJ-164's per-edge modes when an edge
     * policy resolved directly to one.
     */
    resolution: z.enum([
        'root',
        'linked-preview',
        'fixed',
        'mock',
        'derive',
        'shared',
        'staging',
        'isolated',
        'ephemeral',
        'external',
    ]),
    targetEnvironment: z.string().optional(),
    reason: z.string().optional(),
    depth: z.int().nonnegative(),
    path: z.string(),
})
export type ManifestPreviewNode = z.infer<typeof manifestPreviewNodeSchema>

export const manifestPreviewViewSchema = z.object({
    strategy: manifestPreviewStrategySchema,
    ttlHours: z.int().positive(),
    roots: z.array(
        z.object({
            service: z.string(),
            nodes: z.array(manifestPreviewNodeSchema),
        })
    ),
})
export type ManifestPreviewView = z.infer<typeof manifestPreviewViewSchema>

/**
 * An environment value the platform resolves at DEPLOY time, not at apply time.
 * The plan lists them so the operator sees what follows the deployment (a public
 * URL, a linked service's address) instead of reading it as a literal.
 */
export const manifestDynamicEnvironmentSchema = z.object({
    service: z.string(),
    key: z.string(),
    /** The template as written, e.g. `${deployer.PUBLIC_URL}`. */
    template: z.string(),
})
export type ManifestDynamicEnvironment = z.infer<
    typeof manifestDynamicEnvironmentSchema
>

export const manifestPlanSchema = z.object({
    projectId: z.uuid(),
    /** Hash of the normalized desired manifest. Stable across formatting. */
    manifestHash: z.string().min(1),
    /**
     * Hash of the DIFF the caller approved. `apply` refuses a different one, so
     * the approved plan and the executed plan cannot diverge (`FEAT-087`).
     */
    planHash: z.string().min(1),
    /** True when applying would write nothing. */
    noop: z.boolean(),
    summary: manifestPlanSummarySchema,
    changes: z.array(manifestChangeSchema),
    issues: z.array(manifestIssueSchema),
    resolvedConfig: manifestResolvedConfigSchema,
    /** Values resolved at deploy time; a change here is a redeploy, not a diff. */
    dynamicEnvironment: z.array(manifestDynamicEnvironmentSchema).default([]),
    preview: manifestPreviewViewSchema.nullable(),
})
export type ManifestPlan = z.infer<typeof manifestPlanSchema>

export const manifestAppliedChangeSchema = z.object({
    entity: z.enum([
        'project',
        'environment',
        'group',
        'service',
        'dependency',
        'release',
        'lock',
    ]),
    name: z.string(),
    action: z.enum(['create', 'update']),
})
export type ManifestAppliedChange = z.infer<typeof manifestAppliedChangeSchema>

export const manifestApplyResultSchema = z.object({
    projectId: z.uuid(),
    manifestHash: z.string().min(1),
    planHash: z.string().min(1),
    appliedAt: z.string(),
    applied: z.array(manifestAppliedChangeSchema),
    /** Changes the slice deliberately does not perform (removal, project domains). */
    skipped: z.array(z.object({ name: z.string(), reason: z.string() })),
    issues: z.array(manifestIssueSchema),
})
export type ManifestApplyResult = z.infer<typeof manifestApplyResultSchema>

export const manifestGenerateResultSchema = z.object({
    manifest: deployerManifestSchema,
    manifestHash: z.string().min(1),
    issues: z.array(manifestIssueSchema),
})
export type ManifestGenerateResult = z.infer<
    typeof manifestGenerateResultSchema
>

/**
 * DRIFT — the live state departed from the last applied manifest. Field NAMES
 * only: a drift badge is readable with project `read`, so no values (and no
 * secrets) leak through it.
 */
export const manifestDriftSchema = z.object({
    projectId: z.uuid(),
    managed: z.boolean(),
    appliedAt: z.string().nullable(),
    manifestHash: z.string().nullable(),
    drifted: z.boolean(),
    changes: z.array(
        z.object({
            entity: z.string(),
            name: z.string(),
            action: manifestChangeActionSchema,
            fields: z.array(z.string()),
        })
    ),
})
export type ManifestDrift = z.infer<typeof manifestDriftSchema>
