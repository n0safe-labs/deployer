import z from 'zod/v4'

import {
    deploymentStrategyModeSchema,
    serviceConfigFileSchema,
    serviceConfigFilesInputSchema,
    servicePatchSchema,
    servicePatchesInputSchema,
    servicePortMappingSchema,
    serviceProcessSchema,
    serviceSidecarSchema,
    serviceSidecarsInputSchema,
} from '@deployer/contracts-entities'
import {
    serviceDraftSetupSchema,
    serviceStateSchema,
} from '@deployer/contracts-entities/entities/service/index'
import {
    MASKED_ENV_VALUE,
    environmentVariableEntrySchema,
    environmentVariableReferenceSchema,
} from '@deployer/project-contracts/modules/project/environment-variables/shared'

import { releaseStatusSchema } from '../releases/board'

/**
 * The screen shapes for a service and its project-backed context.
 *
 * The procedures that used these schemas lived under the old `projects` namespace; that public
 * router is gone. These are the types the service screens and the BFF composition still share.
 *
 * ── WHY EVERY BLOCK THAT CAN FAIL CARRIES ITS OWN FAILURE ───────────────────
 * A project page composes five services' worth of rows. When one source does not
 * answer, its block is empty AND named in `notChecked`, so the screen says "not
 * checked" rather than drawing a healthy-looking nothing.
 *
 * ── WHY THE MUTATIONS ANSWER SMALL ──────────────────────────────────────────
 * The owning service validates and enforces; the BFF forwards and answers what the
 * screen needs to refresh itself (an id, or `ok`). The screen refetches the view.
 *
 * Every exported symbol is prefixed `project…` so `export *` in the package index
 * cannot collide with another concept.
 */

// ── shared row shapes ────────────────────────────────────────────────────────

export const projectRoleSchema = z.enum([
    'owner',
    'maintainer',
    'deployer',
    'member',
])
export const projectAssignableRoleSchema = z.enum([
    'maintainer',
    'deployer',
    'member',
])
export type ProjectRoleName = z.output<typeof projectRoleSchema>

export const projectLatestReleaseSchema = z.object({
    id: z.string(),
    status: releaseStatusSchema,
    createdAt: z.string(),
})

export type ProjectLatestRelease = z.output<typeof projectLatestReleaseSchema>

export const projectSummarySchema = z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    baseDomain: z.string().nullable(),
    /** True when the project is archived (read-only history). */
    archived: z.boolean(),
    ownerId: z.string(),
    services: z.number(),
    environments: z.number(),
    members: z.number(),
    latestRelease: projectLatestReleaseSchema.nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type ProjectSummary = z.output<typeof projectSummarySchema>

export const projectEnvironmentKindSchema = z.enum([
    'stable',
    'preview',
    'ephemeral',
])

export const projectEnvironmentRowSchema = z.object({
    id: z.string(),
    name: z.string(),
    slug: z.string(),
    kind: projectEnvironmentKindSchema,
    description: z.string().nullable(),
    /** Paused environments take no new deploys. */
    active: z.boolean(),
    requireApproval: z.boolean(),
    status: z.string(),
})
export type ProjectEnvironmentRow = z.output<typeof projectEnvironmentRowSchema>

export const projectServiceRowSchema = z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    /** `application`, `compose`, `database`… as the service stores it. */
    type: z.string(),
    providerId: z.string(),
    port: z.number().nullable(),
    active: z.boolean(),
    /** H07: `draft` rows are persisted but cannot deploy. */
    state: serviceStateSchema.optional(),
    revision: z.number().int().min(1).optional(),
    setup: serviceDraftSetupSchema.nullable().optional(),
    createdBy: z.string().nullable().optional(),
    updatedAt: z.string(),
    /** Null when the service has no release, or when `releases` is in `notChecked`. */
    latestRelease: projectLatestReleaseSchema.nullable(),
})
export type ProjectServiceRow = z.output<typeof projectServiceRowSchema>

export const projectDomainRowSchema = z.object({
    id: z.string(),
    domain: z.string(),
    verification: z.enum(['pending', 'verified', 'failed']),
    verificationMethod: z.enum(['txt_record', 'cname_record']),
    /** The token to publish in DNS; the exact record is shown when the domain is added. */
    verificationToken: z.string(),
    primary: z.boolean(),
    allowedSubdomains: z.array(z.string()),
    verifiedAt: z.string().nullable(),
    lastCheckedAt: z.string().nullable(),
})
export type ProjectDomainRow = z.output<typeof projectDomainRowSchema>

// ── list ─────────────────────────────────────────────────────────────────────

export const projectListQuerySchema = z.object({
    search: z.string().trim().max(200).optional(),
    sortBy: z.enum(['updatedAt', 'createdAt', 'name']).default('updatedAt'),
    sortDirection: z.enum(['asc', 'desc']).default('desc'),
    limit: z.coerce.number().int().positive().max(100).default(20),
    offset: z.coerce.number().int().nonnegative().default(0),
})
/** What a caller sends: every field optional, defaults applied server-side. (`z.input` would widen the coerced numbers to `unknown`.) */
export type ProjectListQuery = {
    search?: string
    sortBy?: 'updatedAt' | 'createdAt' | 'name'
    sortDirection?: 'asc' | 'desc'
    limit?: number
    offset?: number
}

export const projectListViewSchema = z.object({
    items: z.array(projectSummarySchema),
    /** Every project the caller can see, not just this page. */
    total: z.number(),
})
export type ProjectListView = z.output<typeof projectListViewSchema>

// ── project detail ───────────────────────────────────────────────────────────

export const projectDetailNotCheckedSchema = z.enum([
    'services',
    'releases',
    'environments',
    'domains',
])

export const projectDetailViewSchema = z.object({
    project: projectSummarySchema,
    /** The caller's own id, so the screen can tell "you" and the owner apart. */
    viewerId: z.string(),
    viewerIsOwner: z.boolean(),
    services: z.array(projectServiceRowSchema),
    environments: z.array(projectEnvironmentRowSchema),
    domains: z.array(projectDomainRowSchema),
    notChecked: z.array(projectDetailNotCheckedSchema),
    generatedAt: z.string(),
})
export type ProjectDetailView = z.output<typeof projectDetailViewSchema>

// ── members ──────────────────────────────────────────────────────────────────

export const projectMemberSchema = z.object({
    userId: z.string(),
    /** Null when the identity service did not answer (see `notChecked`). */
    name: z.string().nullable(),
    email: z.string().nullable(),
    role: projectRoleSchema,
    isOwner: z.boolean(),
    /** `pending` is an invitation that was not accepted yet. */
    state: z.enum(['active', 'pending']),
    invitedAt: z.string(),
    acceptedAt: z.string().nullable(),
})
export type ProjectMember = z.output<typeof projectMemberSchema>

export const projectMembersViewSchema = z.object({
    members: z.array(projectMemberSchema),
    viewerId: z.string(),
    viewerIsOwner: z.boolean(),
    notChecked: z.array(z.enum(['names'])),
    generatedAt: z.string(),
})
export type ProjectMembersView = z.output<typeof projectMembersViewSchema>

// ── service detail ───────────────────────────────────────────────────────────

export const projectServiceReleaseSchema = z.object({
    id: z.string(),
    name: z.string(),
    environment: z.string(),
    status: releaseStatusSchema,
    branch: z.string().nullable(),
    commit: z.string().nullable(),
    url: z.string().nullable(),
    createdAt: z.string(),
})

export const projectServiceDomainSchema = z.object({
    id: z.string(),
    projectDomainId: z.string(),
    domain: z.string(),
    subdomain: z.string().nullable(),
    basePath: z.string().nullable(),
    url: z.string(),
    primary: z.boolean(),
    sslEnabled: z.boolean(),
})
export type ProjectServiceDomain = z.output<typeof projectServiceDomainSchema>

export const projectServiceImpactSchema = z.object({
    children: z.array(z.object({ id: z.string(), name: z.string() })),
    dependents: z.array(
        z.object({
            id: z.string(),
            name: z.string(),
            required: z.boolean(),
        })
    ),
    volumes: z.array(
        z.object({
            name: z.string(),
            mountPath: z.string(),
            deletable: z.boolean(),
        })
    ),
})

export const projectServiceViewSchema = z.object({
    project: z.object({ id: z.string(), name: z.string() }),
    service: z.object({
        id: z.string(),
        name: z.string(),
        description: z.string().nullable(),
        type: z.string(),
        providerId: z.string(),
        builderId: z.string(),
        port: z.number().nullable(),
        active: z.boolean(),
        state: serviceStateSchema.optional(),
        revision: z.number().int().min(1).optional(),
        setup: serviceDraftSetupSchema.nullable().optional(),
        createdBy: z.string().nullable().optional(),
        healthCheckPath: z.string().nullable(),
        sourceUrl: z.string().nullable(),
        branch: z.string().nullable(),
        image: z.string().nullable(),
        /** The saved source config; the Build tab edits a subset of it. */
        providerConfig: z.record(z.string(), z.unknown()).nullable(),
        /** The saved runner config (build args, start command, volumes). */
        builderConfig: z.record(z.string(), z.unknown()).nullable(),
        /** POD: the sidecars this service runs beside its primary container. */
        sidecars: z.array(serviceSidecarSchema).nullable().optional(),
        /** POD: files mounted read-only at their target in every pod container. */
        configFiles: z.array(serviceConfigFileSchema).nullable().optional(),
        /** FEAT-046: file overlays applied to the checkout before the build. */
        patches: z.array(servicePatchSchema).nullable().optional(),
        /** PROJ-048: the declared process roles (empty = one implicit process). */
        processes: z.array(serviceProcessSchema).nullable().optional(),
        /** PROJ-048: extra container ports / host-port mappings. */
        portMappings: z.array(servicePortMappingSchema).nullable().optional(),
        /** Desired replicas; 0 parks the service without pausing it. */
        replicas: z.number().int(),
        resourceLimits: z
            .object({
                memory: z.string().optional(),
                cpu: z.string().optional(),
                storage: z.string().optional(),
                reservations: z
                    .object({
                        memory: z.string().optional(),
                        cpu: z.string().optional(),
                    })
                    .optional(),
            })
            .nullable(),
        restartPolicy: z
            .object({
                condition: z.enum(['none', 'on-failure', 'any']).optional(),
                maxAttempts: z.number().int().nonnegative().optional(),
                delaySeconds: z.number().nonnegative().optional(),
            })
            .nullable(),
        healthCheckInterval: z.number().int().nullable(),
        healthCheckTimeout: z.number().int().nullable(),
        healthCheckRetries: z.number().int().nullable(),
        healthCheckMethod: z.enum(['GET', 'HEAD', 'POST']).nullable(),
        healthCheckScheme: z.enum(['http', 'https']).nullable(),
        healthCheckPort: z.number().int().nullable(),
        healthCheckStartPeriod: z.number().int().nullable(),
        healthCheckExpectedStatus: z.number().int().nullable(),
        /** A shell command run in the container instead of an HTTP probe. */
        healthCheckCommand: z.string().nullable(),
        parentId: z.string().nullable(),
        createdAt: z.string(),
        updatedAt: z.string(),
    }),
    domains: z.array(projectServiceDomainSchema),
    /** Verified project domains a mapping can be added under. */
    attachableDomains: z.array(
        z.object({ id: z.string(), domain: z.string() })
    ),
    releases: z.array(projectServiceReleaseSchema),
    releasesTotal: z.number(),
    impact: projectServiceImpactSchema.nullable(),
    notChecked: z.array(
        z.enum(['domains', 'projectDomains', 'releases', 'impact'])
    ),
    generatedAt: z.string(),
})
export type ProjectServiceView = z.output<typeof projectServiceViewSchema>

// ── variables ────────────────────────────────────────────────────────────────

export const projectVariableSchema = z.object({
    id: z.string(),
    /** `null` = environment layer; a service id = that service's override. */
    serviceId: z.string().nullable().optional(),
    key: z.string(),
    isSecret: z.boolean(),
    /** Never set for a secret: its value is write-only. */
    value: z.string().nullable(),
    /** What is safe to show in place of a secret. */
    masked: z.string(),
    hasValue: z.boolean(),
    description: z.string().nullable(),
    previewOnly: z.boolean(),
    // Dynamic variables: the resolved value itself never appears here — it is
    // server-side material and usually the credential. The editor gets the
    // template, the outcome and a display-only mask instead.
    isDynamic: z.boolean(),
    /** The `${ … }` template; null for a fixed value. */
    template: z.string().nullable(),
    // The project contract owns the status enum; deriving it here keeps one source.
    resolutionStatus: environmentVariableEntrySchema.shape.resolutionStatus,
    resolutionError: z.string().nullable(),
    /** ISO timestamp of the last successful resolution, null when never resolved. */
    lastResolved: z.string().nullable(),
    /** The dependency list, in first-appearance order. */
    references: z.array(environmentVariableReferenceSchema),
    /** Display-only placeholder for a resolved value; NEVER the value itself. */
    maskedResolved: z.string().nullable(),
    /** A resolved value exists, whether or not it is readable. */
    hasResolvedValue: z.boolean(),
    // ── Secret generations (SEC-016) ────────────────────────────────────────
    secretVersion: z.number().int().positive(),
    previousVersion: z.number().int().positive().nullable(),
    /** A previous generation is retained until the next successful deploy. */
    hasPreviousValue: z.boolean(),
    rotationPending: z.boolean(),
    /** When the active generation replaced the previous one. */
    rotatedAt: z.string().nullable(),
    /** Credential shapes found in a NON-secret legacy value; the value is withheld. */
    scanFindings: z.array(
        z.object({
            provider: z.string(),
            label: z.string(),
            confidence: z.enum(['high', 'medium', 'low']),
        })
    ),
    valueRedacted: z.boolean(),
    // E07: a FIXED row whose whole stored value is `${{secrets.NAME}}` pointing
    // at the project's declarative secret registry. Additive and optional so
    // every existing consumer compiles unchanged. `resolvesTo` is the binding
    // (environment + variable key) the name resolves through, or null when no
    // binding exists (or the registry leg could not be read). The resolved
    // PLAINTEXT is never part of this shape — it is substituted only into the
    // deploy-time runtime map. `readRule` is the platform rule that governs
    // variable reads (project read access); `canRead` is present only when the
    // read method knows the caller identity.
    secretReference: z
        .object({
            name: z.string(),
            resolvesTo: z
                .object({
                    environmentId: z.string(),
                    environmentName: z.string().nullable(),
                    variableKey: z.string(),
                })
                .nullable(),
            readRule: z.literal('project-read'),
            canRead: z.boolean().optional(),
        })
        .optional(),
})
export type ProjectVariable = z.output<typeof projectVariableSchema>
export type ProjectVariableSecretReference = NonNullable<
    ProjectVariable['secretReference']
>

export const projectVariablesViewSchema = z.object({
    project: z.object({ id: z.string(), name: z.string() }),
    environment: projectEnvironmentRowSchema,
    variables: z.array(projectVariableSchema),
    generatedAt: z.string(),
})
export type ProjectVariablesView = z.output<typeof projectVariablesViewSchema>

// ── acknowledgements ─────────────────────────────────────────────────────────

export const projectAckSchema = z.object({
    ok: z.boolean(),
    message: z.string().nullable(),
})
export const projectCreatedSchema = z.object({
    id: z.string(),
    name: z.string(),
})

// ── inputs ───────────────────────────────────────────────────────────────────

const nameSchema = z.string().trim().min(1).max(100)

export const projectCreateInputSchema = z.object({
    name: nameSchema,
    description: z.string().trim().max(500).optional(),
    baseDomain: z.string().trim().max(255).optional(),
})
export const projectUpdateInputSchema = z.object({
    name: nameSchema.optional(),
    description: z.string().trim().max(500).nullable().optional(),
    baseDomain: z.string().trim().max(255).nullable().optional(),
    /** True archives, false restores. */
    archived: z.boolean().optional(),
})
export const projectInviteInputSchema = z.object({
    email: z.email(),
    role: projectAssignableRoleSchema,
})
export const projectChangeRoleInputSchema = z.object({
    role: projectAssignableRoleSchema,
})
export const projectTransferInputSchema = z.object({
    userId: z.string().min(1),
})
export const projectEnvironmentCreateInputSchema = z.object({
    name: nameSchema,
    kind: projectEnvironmentKindSchema.default('stable'),
    description: z.string().trim().max(500).optional(),
    requireApproval: z.boolean().optional(),
})
export const projectEnvironmentUpdateInputSchema = z.object({
    active: z.boolean().optional(),
    requireApproval: z.boolean().optional(),
})
/**
 * The dynamic/template rule shared by the BFF's create and update bodies. It
 * mirrors the project write contract (which cannot be imported here without a
 * dependency cycle); the resolver owns the full reference grammar.
 */
function refineDynamicVariable(
    variable: {
        isDynamic?: boolean | undefined
        template?: string | null | undefined
    },
    ctx: z.RefinementCtx
): void {
    const template = variable.template
    if (variable.isDynamic === true) {
        if (
            template === undefined ||
            template === null ||
            template.trim() === ''
        ) {
            ctx.addIssue({
                code: 'custom',
                path: ['template'],
                message:
                    'a dynamic variable needs a template, e.g. "${DATABASE_URL}"',
            })
            return
        }
        if (!hasBalancedReferences(template)) {
            ctx.addIssue({
                code: 'custom',
                path: ['template'],
                message:
                    'a reference starts with ${ and ends with }, and one is unclosed',
            })
            return
        }
        if (/\$\{\{?\s*\}\}?/.test(template)) {
            ctx.addIssue({
                code: 'custom',
                path: ['template'],
                message: 'a reference cannot be empty',
            })
        }
        return
    }
    // `template: null` is the "clear it" signal for a fixed row.
    if (typeof template === 'string' && template !== '') {
        ctx.addIssue({
            code: 'custom',
            path: ['template'],
            message:
                'a fixed value cannot carry a template; set isDynamic to true',
        })
    }
}

/**
 * Whether every reference brace is closed, in BOTH accepted spellings:
 * `${ … }` (the editor's form) and `${{ … }}` (the build-arg form). Double
 * braces are scanned first so `${{` is not counted again as a single `${`, and
 * `}}` is not counted as two `}`. A closer with no opener is literal text.
 */
function hasBalancedReferences(template: string): boolean {
    let doubleOpens = 0
    let doubleCloses = 0
    let singleOpens = 0
    let singleCloses = 0
    let index = 0
    while (index < template.length) {
        if (template.startsWith('${{', index)) {
            doubleOpens += 1
            index += 3
            continue
        }
        if (template.startsWith('${', index)) {
            singleOpens += 1
            index += 2
            continue
        }
        if (template.startsWith('}}', index)) {
            doubleCloses += 1
            index += 2
            continue
        }
        if (template[index] === '}') singleCloses += 1
        index += 1
    }
    return (
        (doubleOpens === 0 || doubleOpens === doubleCloses) &&
        (singleOpens === 0 || singleOpens === singleCloses)
    )
}

export const projectVariableCreateInputSchema = z
    .object({
        key: z
            .string()
            .min(1)
            .max(256)
            .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'not a valid variable name'),
        value: z.string(),
        isSecret: z.boolean().default(false),
        description: z.string().trim().max(500).optional(),
        /** Dynamic variables: `value` is ignored once a template resolves. */
        isDynamic: z.boolean().default(false),
        /** The `${ … }` template; null/absent for a fixed value. */
        template: z.string().min(1).max(4096).nullable().optional(),
    })
    .superRefine((variable, ctx) => {
        refineDynamicVariable(variable, ctx)
        if (!variable.isSecret) return
        if (variable.value === MASKED_ENV_VALUE) {
            ctx.addIssue({
                code: 'custom',
                path: ['value'],
                message:
                    'a secret cannot be the mask sentinel; send the real value',
            })
        }
        // A dynamic row's literal `value` is unused — the template is the source
        // — so `''` is its correct, and only, wire state. Refusing it would make
        // a dynamic secret uncreatable; a blank FIXED secret is still refused.
        if (variable.value === '' && !variable.isDynamic) {
            ctx.addIssue({
                code: 'custom',
                path: ['value'],
                message: 'a secret cannot be empty; send the real value',
            })
        }
    })
export const projectVariableUpdateInputSchema = z
    .object({
        key: projectVariableCreateInputSchema.shape.key.optional(),
        /** Absent keeps the stored value (the only way to edit a secret). */
        value: z.string().optional(),
        isSecret: z.boolean().optional(),
        description: z.string().trim().max(500).nullable().optional(),
        /** Dynamic variables: `value` is ignored once a template resolves. */
        isDynamic: z.boolean().optional(),
        /** The `${ … }` template; null clears it for a fixed row. */
        template: z.string().min(1).max(4096).nullable().optional(),
    })
    .superRefine((variable, ctx) => {
        refineDynamicVariable(variable, ctx)
        // A patch may omit `isSecret`; the owning service owns that case. When
        // the caller DOES say it is a secret, the trust boundary applies.
        if (variable.isSecret === true && variable.value !== undefined) {
            if (variable.value === MASKED_ENV_VALUE) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['value'],
                    message:
                        'a secret cannot be the mask sentinel; omit the value to keep the stored one',
                })
            }
            // A dynamic row's literal `value` is unused — the template is the
            // source — so `''` is its correct, and only, wire state. The
            // exemption needs an EXPLICIT `isDynamic: true`: a partial patch may
            // target an already-dynamic row, and only the service knows that.
            if (variable.value === '' && variable.isDynamic !== true) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['value'],
                    message:
                        'a secret cannot be empty; send a value, or omit it to keep the stored one',
                })
            }
        }
    })

/**
 * A new secret generation. The previous value stays valid until the service's
 * next successful deployment; `retirePrevious` replaces an overlap that never
 * deployed instead of keeping a third generation.
 */
export const projectVariableRotateInputSchema = z
    .object({
        value: z.string().min(1).max(65_536),
        retirePrevious: z.boolean().optional(),
    })
    .strict()
export type ProjectVariableRotateInput = z.infer<
    typeof projectVariableRotateInputSchema
>
/**
 * A rollout strategy as the create/update screens send it. `mode` is the
 * sequence; the numbers are the knobs that sequence reads. `perEnvironment`
 * overrides the mode for one environment without a second service row.
 */
export const projectDeploymentStrategyInputSchema = z
    .object({
        mode: deploymentStrategyModeSchema,
        progressDeadlineSeconds: z.number().int().positive().optional(),
        drainSeconds: z.number().int().nonnegative().optional(),
        canaryPauseSeconds: z.number().int().nonnegative().optional(),
        canaryWeight: z.number().int().min(1).max(99).optional(),
        maxUnavailable: z.number().int().nonnegative().optional(),
        maxSurge: z.number().int().nonnegative().optional(),
        /** Environment name → mode; an environment not listed uses `mode`. */
        perEnvironment: z
            .record(z.string().min(1).max(63), deploymentStrategyModeSchema)
            .optional(),
    })
    .strict()
export type ProjectDeploymentStrategyInput = z.infer<
    typeof projectDeploymentStrategyInputSchema
>

const staticTrailingSlashSchema = z.enum(['always', 'never', 'ignore'])
const staticCacheControlInputSchema = z
    .object({
        /** `Cache-Control` for HTML and files outside `/assets/`. */
        default: z.string().trim().min(1).max(300).optional(),
        /** `Cache-Control` for `/assets/`; absent keeps the immutable default. */
        assets: z.string().trim().min(1).max(300).optional(),
    })
    .strict()

export const projectServiceCreateInputSchema = z.object({
    name: nameSchema,
    description: z.string().trim().max(500).optional(),
    source: z.enum(['git', 'image']),
    /** For `git`: the repository URL. */
    repositoryUrl: z.string().trim().max(500).optional(),
    /** For `git`: the GitHub app (or PAT row) that may read a private repository. */
    providerAppId: z.string().trim().max(100).optional(),
    /**
     * For `git`: which git provider owns the repository. Absent keeps the
     * historical `github` default for older callers.
     */
    provider: z.enum(['github', 'gitlab', 'bitbucket', 'gitea']).optional(),
    branch: z.string().trim().max(200).optional(),
    dockerfilePath: z.string().trim().max(300).optional(),
    /** For `image`: the container image reference. */
    image: z.string().trim().max(500).optional(),
    port: z.number().int().min(1).max(65535).optional(),
    healthCheckPath: z.string().trim().max(300).optional(),
    /**
     * What the service is: an `application` (serves traffic), a `worker` (no port,
     * no HTTP health check) or a `database` (a container image). Stored as the
     * service type; every kind runs as a container with the manual runner.
     */
    kind: z.enum(['application', 'worker', 'database']).default('application'),
    /** Overrides the image's own command. */
    startCommand: z.string().trim().max(1000).optional(),
    /** A memory cap such as `512m` or `1g` (a bare number is bytes). */
    memoryLimit: z
        .string()
        .trim()
        .max(20)
        .regex(/^\d+(\.\d+)?\s*[kmgKMG]?$/, 'like 512m or 1g')
        .optional(),
    /** A CPU cap in cores, such as `0.5` or `2`. */
    cpuLimit: z
        .string()
        .trim()
        .max(10)
        .regex(/^\d+(\.\d+)?$/, 'like 0.5 or 2')
        .optional(),
    /** `none` never restarts, `on-failure` restarts after a crash, `any` always restarts. */
    restartPolicy: z.enum(['none', 'on-failure', 'any']).optional(),
    /**
     * POD: containers started beside the primary one on the shared pod network.
     * Supplying either pod list makes the service a compose-runner pod — a
     * single-container runner would refuse it at deploy time.
     */
    sidecars: serviceSidecarsInputSchema.optional(),
    /** POD: files materialized per deployment and bind-mounted read-only. */
    configFiles: serviceConfigFilesInputSchema.optional(),
    /**
     * FEAT-046: files written into the checkout before the builder runs.
     * Each patch adds or replaces one relative path; the same count/byte bounds
     * as the entity contract apply. Omitting the field leaves a stored list as
     * it is (create has none).
     */
    patches: servicePatchesInputSchema.optional(),
    /**
     * PROJ-048: the process list of a multi-process service. A declared list
     * runs one container per process; the single `web` process owns the route
     * and the health gate.
     */
    processes: z.array(serviceProcessSchema).optional(),
    /** PROJ-048: extra container ports / host-port mappings to publish. */
    portMappings: z.array(servicePortMappingSchema).optional(),
    /** How a release replaces the running workload (mode + rollout knobs). */
    deploymentStrategy: projectDeploymentStrategyInputSchema.optional(),
    /**
     * `auto` (default) detects a Dockerfile, `dockerfile` pins it, and `static`
     * builds the repository with a command and serves the publish directory
     * through nginx.
     */
    builder: z
        .enum([
            'auto',
            'dockerfile',
            'static',
            'compose',
            'nixpacks',
            'railpack',
            'buildpack',
        ])
        .optional(),
    /** Compose builder: the compose file inside the repository. */
    composeFile: z.string().trim().min(1).max(300).optional(),
    /** Compose builder: profiles activated for the stack. */
    composeProfiles: z
        .array(z.string().trim().min(1).max(100))
        .max(20)
        .optional(),
    /** Static builder: shell command that produces the publish directory. */
    buildCommand: z.string().trim().min(1).max(2000).optional(),
    /** Static builder: directory the build writes (defaults to `dist`). */
    outputDir: z.string().trim().min(1).max(300).optional(),
    /** Static builder: directory index and SPA fallback document (defaults to `index.html`). */
    indexFile: z.string().trim().min(1).max(200).optional(),
    /** Static builder: document served for a 404 (e.g. `404.html`). */
    errorPage: z.string().trim().min(1).max(200).optional(),
    /** Static builder: toolchain image the build command runs in. */
    buildImage: z.string().trim().min(1).max(300).optional(),
    /** Static builder: serve `indexFile` for unknown paths (default true). */
    spaFallback: z.boolean().optional(),
    /** Static builder: canonical trailing slash (default `ignore`). */
    trailingSlash: staticTrailingSlashSchema.optional(),
    /** Static builder: serve `/about` from `/about.html` (default false). */
    cleanUrls: z.boolean().optional(),
    /** Static builder: Cache-Control for the default and `/assets/` classes. */
    cacheControl: staticCacheControlInputSchema.optional(),
    /** H07: when present the row is persisted as a draft (state='draft'). */
    draft: serviceDraftSetupSchema.optional(),
})
export const projectServiceUpdateInputSchema = z.object({
    name: nameSchema.optional(),
    description: z.string().trim().max(500).nullable().optional(),
    port: z.number().int().min(1).max(65535).nullable().optional(),
    healthCheckPath: z.string().trim().max(300).nullable().optional(),
    /** False pauses the service, true resumes it. */
    active: z.boolean().optional(),
    /**
     * A PATCH of the source/build config (repository, root path, Dockerfile, watch list). Merged
     * with what is stored, then validated by the owner: a field left out keeps its saved value.
     */
    providerConfig: z.record(z.string(), z.unknown()).optional(),
    /** A PATCH of the runner config (build args, start command, volumes, shutdown grace). */
    builderConfig: z.record(z.string(), z.unknown()).optional(),
    replicas: z.number().int().min(0).max(100).optional(),
    resourceLimits: z.record(z.string(), z.unknown()).nullable().optional(),
    restartPolicy: z
        .object({
            condition: z.enum(['none', 'on-failure', 'any']).optional(),
            maxAttempts: z.number().int().nonnegative().optional(),
            delaySeconds: z.number().nonnegative().optional(),
        })
        .nullable()
        .optional(),
    healthCheckInterval: z.number().int().positive().nullable().optional(),
    healthCheckTimeout: z.number().int().positive().nullable().optional(),
    healthCheckRetries: z.number().int().nonnegative().nullable().optional(),
    healthCheckMethod: z.enum(['GET', 'HEAD', 'POST']).nullable().optional(),
    healthCheckScheme: z.enum(['http', 'https']).nullable().optional(),
    healthCheckPort: z.number().int().min(1).max(65535).nullable().optional(),
    healthCheckStartPeriod: z
        .number()
        .int()
        .nonnegative()
        .nullable()
        .optional(),
    healthCheckExpectedStatus: z
        .number()
        .int()
        .min(100)
        .max(599)
        .nullable()
        .optional(),
    /** A shell command run in the container instead of an HTTP probe. */
    healthCheckCommand: z.string().trim().max(500).nullable().optional(),
    /**
     * POD: replace the whole sidecar list (`[]` or null clears it). The two
     * lists are independent, so a PATCH of one leaves the other untouched.
     */
    sidecars: serviceSidecarsInputSchema.nullable().optional(),
    /** POD: replace the whole config-file list (`[]` or null clears it). */
    configFiles: serviceConfigFilesInputSchema.nullable().optional(),
    /** FEAT-046: replace the whole patch list (`[]` or null clears it). */
    patches: servicePatchesInputSchema.nullable().optional(),
    /** PROJ-048: replace the whole process list (`[]` or null clears it). */
    processes: z.array(serviceProcessSchema).nullable().optional(),
    /** PROJ-048: replace the whole port-mapping list (`[]` or null clears it). */
    portMappings: z.array(servicePortMappingSchema).nullable().optional(),
    /** Replace the rollout strategy; `null` restores the default (`rolling`). */
    deploymentStrategy: projectDeploymentStrategyInputSchema
        .nullable()
        .optional(),
    /** `auto`/`dockerfile`/`static`/`compose`; absent keeps the saved builder. */
    builder: z
        .enum([
            'auto',
            'dockerfile',
            'static',
            'compose',
            'nixpacks',
            'railpack',
            'buildpack',
        ])
        .optional(),
    /** Compose builder fields; `null` clears one. */
    composeFile: z.string().trim().min(1).max(300).nullable().optional(),
    composeProfiles: z
        .array(z.string().trim().min(1).max(100))
        .max(20)
        .nullable()
        .optional(),
    /** Static builder fields; `null` clears one. */
    buildCommand: z.string().trim().min(1).max(2000).nullable().optional(),
    outputDir: z.string().trim().min(1).max(300).nullable().optional(),
    indexFile: z.string().trim().min(1).max(200).nullable().optional(),
    errorPage: z.string().trim().min(1).max(200).nullable().optional(),
    buildImage: z.string().trim().min(1).max(300).nullable().optional(),
    spaFallback: z.boolean().nullable().optional(),
    trailingSlash: staticTrailingSlashSchema.nullable().optional(),
    cleanUrls: z.boolean().nullable().optional(),
    cacheControl: staticCacheControlInputSchema.nullable().optional(),
})
export const projectDomainAddInputSchema = z.object({
    domain: z.string().trim().min(1).max(255),
    verificationMethod: z
        .enum(['txt_record', 'cname_record'])
        .default('txt_record'),
    isPrimary: z.boolean().default(false),
})
export const projectDomainAddedSchema = z.object({
    id: z.string(),
    domain: z.string(),
    method: z.enum(['txt_record', 'cname_record']),
    recordName: z.string(),
    recordValue: z.string(),
    instructions: z.string(),
})
export const projectDomainVerifiedSchema = z.object({
    verified: z.boolean(),
    message: z.string(),
})
export const projectServiceDomainAttachInputSchema = z.object({
    projectDomainId: z.uuid(),
    subdomain: z.string().trim().max(63).nullable(),
    basePath: z.string().trim().max(255).nullable(),
    isPrimary: z.boolean().default(false),
})
export const projectServiceDomainAttachedSchema = z.object({
    id: z.string(),
    url: z.string(),
    /** Set when another service already answers on the same address. */
    warning: z.string().nullable(),
})

// ── builders ─────────────────────────────────────────────────────────────────
