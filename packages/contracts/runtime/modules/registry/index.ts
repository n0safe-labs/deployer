import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * FEAT-043 — the optional embedded OCI registry.
 *
 * ── WHY THIS IS A RUNTIME PROCEDURE ─────────────────────────────────────────
 * The registry is a Swarm service over the runtime's own engine, and its credential is a row in
 * the SAME `registries` table `RegistryCredentials` already reads. Runtime owns both, so this
 * control surface lives here rather than in fleet (which owns the credential CRUD and knows
 * nothing about the engine).
 *
 * ── WHAT A CALLER MAY SEE ───────────────────────────────────────────────────
 * The generated basic-auth password is written to the sealed `registries.password` column and is
 * NEVER returned. The read model carries the username and the public facts an operator needs
 * (phase, URL, volume, storage); rotation answers the username and the moment it happened, not
 * the secret. There is no reveal procedure by design: the engine-internal credential is enough
 * for a service to pull, which is the only consumer this registry exists to serve.
 *
 * ── THE TWO ADDRESSES, AND WHY THEY DIFFER ──────────────────────────────────
 * `url` is the mesh address (`http://deployer-registry:5000`) the API and mesh consumers use.
 * `pullUrl` is the image-host address (`127.0.0.1:5000`) a Docker daemon must put in an image
 * reference: the daemon resolves it on its own node, where the published ingress port fronts
 * the single registry task. A daemon that has removed the default `127.0.0.0/8` insecure-registry
 * entry must be configured to trust this host; `daemonTrust` says whether it does and how to fix
 * it. The platform never edits the host daemon configuration itself.
 *
 * Every exported symbol is prefixed `embeddedRegistry…` so the package barrel can `export *`
 * without collisions.
 */

/** What the control API is looking at right now. */
export const embeddedRegistryPhaseSchema = z.enum([
    /** No Swarm control plane on this engine: nothing can be scheduled. */
    'unsupported',
    /** Not configured, or configured but disabled. */
    'disabled',
    /** Enabled and converging; the service has no running task yet. */
    'enabled',
    /** Enabled, running, and the daemon trusts the pull host. */
    'running',
    /** Running, but image pulls cannot work (the daemon does not trust the pull host). */
    'degraded',
])
export type EmbeddedRegistryPhase = z.output<typeof embeddedRegistryPhaseSchema>

/** The swarm service, when it exists. */
export const embeddedRegistryServiceStateSchema = z.object({
    name: z.string().min(1),
    /** The engine id, or null when the service is absent. */
    id: z.string().nullable(),
    runningTasks: z.number().int().nonnegative(),
    desiredTasks: z.number().int().nonnegative(),
})
export type EmbeddedRegistryServiceState = z.output<
    typeof embeddedRegistryServiceStateSchema
>

/** The dedicated volume's usage, as the registry container reports it. */
export const embeddedRegistryStorageStateSchema = z.object({
    usedBytes: z.number().int().nonnegative().nullable(),
    /** Why the usage is not known; null when `usedBytes` is present. */
    reason: z.string().nullable(),
})
export type EmbeddedRegistryStorageState = z.output<
    typeof embeddedRegistryStorageStateSchema
>

/**
 * Whether this node's Docker daemon accepts the plain-HTTP pull host.
 *
 * `trusted: null` is an honest "the daemon did not report its registry configuration", not a
 * failure. `false` carries the exact remediation; the platform never modifies the daemon.
 */
export const embeddedRegistryDaemonTrustSchema = z.object({
    trusted: z.boolean().nullable(),
    /** The image host the daemon would dial, `127.0.0.1:<port>`. */
    host: z.string().min(1),
    reason: z.string().nullable(),
})
export type EmbeddedRegistryDaemonTrust = z.output<
    typeof embeddedRegistryDaemonTrustSchema
>

export const embeddedRegistryStatusSchema = z.object({
    phase: embeddedRegistryPhaseSchema,
    /** True when the local engine is an active Swarm manager. */
    supported: z.boolean(),
    /** True when a sealed credential row exists for the embedded host. */
    configured: z.boolean(),
    /** True when that credential row is active. */
    enabled: z.boolean(),
    /** True when a registry task is running. */
    running: z.boolean(),
    /** `phase === "running"`: enabled, running and trusted. */
    healthy: z.boolean(),
    /** The mesh address (`http://deployer-registry:5000`); null until configured. */
    url: z.string().nullable(),
    /** The image-host address (`127.0.0.1:5000`) every node's daemon dials; null until configured. */
    pullUrl: z.string().nullable(),
    /** The dedicated registry volume. */
    volumeName: z.string().min(1),
    /** The image the service runs. */
    image: z.string().min(1),
    /** The basic-auth user; never the password. */
    username: z.string().nullable(),
    /** The Swarm service, or null when it has not been created. */
    service: embeddedRegistryServiceStateSchema.nullable(),
    storage: embeddedRegistryStorageStateSchema,
    daemonTrust: embeddedRegistryDaemonTrustSchema,
    /** The sentence that explains `phase`; null when everything is healthy. */
    reason: z.string().nullable(),
    /** Non-fatal facts an operator should act on (daemon trust, unmeasurable storage). */
    warnings: z.array(z.string()),
    checkedAt: z.string(),
})
export type EmbeddedRegistryStatus = z.output<
    typeof embeddedRegistryStatusSchema
>

/** A live `GET /v2/` against the mesh address, with the sealed credential. Never returns it. */
export const embeddedRegistryConnectionResultSchema = z.object({
    reachable: z.boolean(),
    /** The registry's HTTP status; null when the request itself did not complete. */
    status: z.number().int().nullable(),
    detail: z.string().nullable(),
    checkedAt: z.string(),
})
export type EmbeddedRegistryConnectionResult = z.output<
    typeof embeddedRegistryConnectionResultSchema
>

/**
 * A rotation answer: identity and time, never the secret.
 *
 * A caller cannot read the new password back — it lives only in the sealed column and the
 * derived Swarm secret. The status is included so the screen redraws from the new truth.
 */
export const embeddedRegistryRotationResultSchema = z.object({
    username: z.string().min(1),
    rotatedAt: z.string(),
    status: embeddedRegistryStatusSchema,
})
export type EmbeddedRegistryRotationResult = z.output<
    typeof embeddedRegistryRotationResultSchema
>

/**
 * One registry blob-GC run.
 *
 * `dryRun` defaults to true: the first run reports what it WOULD delete. A real
 * run deletes manifests and blobs that no deployment, artifact, promotion or
 * rollback target references and that are older than the retention grace.
 */
export const embeddedRegistryGcInputSchema = z.object({
    dryRun: z.boolean().default(true),
    /** Images younger than this many days are kept even when unreferenced. */
    retentionDays: z.int().min(0).max(90).default(7),
})
export type EmbeddedRegistryGcInput = z.output<
    typeof embeddedRegistryGcInputSchema
>

export const embeddedRegistryGcResultSchema = z.object({
    dryRun: z.boolean(),
    scannedRepositories: z.number().int().nonnegative(),
    scannedManifests: z.number().int().nonnegative(),
    deletedTags: z.number().int().nonnegative(),
    deletedManifests: z.number().int().nonnegative(),
    deletedBlobs: z.number().int().nonnegative(),
    /** Bytes the deleted blobs occupied; also added to metering's cumulative counter. */
    reclaimedBytes: z.number().int().nonnegative(),
    keptManifests: z.number().int().nonnegative(),
    protectedManifests: z.number().int().nonnegative(),
    graceManifests: z.number().int().nonnegative(),
    skippedReason: z.string().nullable(),
    finishedAt: z.string(),
})
export type EmbeddedRegistryGcResult = z.output<
    typeof embeddedRegistryGcResultSchema
>

const embeddedRegistryOps = standard.zod(
    embeddedRegistryStatusSchema,
    'embeddedRegistry'
)
const embeddedRegistryRotationOps = standard.zod(
    embeddedRegistryRotationResultSchema,
    'embeddedRegistryRotation'
)
const embeddedRegistryConnectionOps = standard.zod(
    embeddedRegistryConnectionResultSchema,
    'embeddedRegistryConnection'
)
const embeddedRegistryGcOps = standard.zod(
    embeddedRegistryGcResultSchema,
    'embeddedRegistryGc'
)

/** GET /registry */
export const embeddedRegistryStatusContract = embeddedRegistryOps
    .read()
    .path('/')
    .input(z.object({}))
    .output(embeddedRegistryStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /registry/enable — generate the credential on first use, then converge the service. */
export const embeddedRegistryEnableContract = embeddedRegistryOps
    .create()
    .path('/enable')
    .input(z.object({}))
    .output(embeddedRegistryStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /registry/disable — keep the volume and credential; stop the task. */
export const embeddedRegistryDisableContract = embeddedRegistryOps
    .create()
    .path('/disable')
    .input(z.object({}))
    .output(embeddedRegistryStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /registry/rotate — seal a new password and roll the service onto its hash. */
export const embeddedRegistryRotateContract = embeddedRegistryRotationOps
    .create()
    .path('/rotate')
    .input(z.object({}))
    .output(embeddedRegistryRotationResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /registry/test — a live authenticated probe; reports, never raises an upstream failure. */
export const embeddedRegistryTestContract = embeddedRegistryConnectionOps
    .create()
    .path('/test')
    .input(z.object({}))
    .output(embeddedRegistryConnectionResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /registry/gc — reference-counted blob GC; dry-run unless the caller opts in. */
export const embeddedRegistryGcContract = embeddedRegistryGcOps
    .create()
    .path('/gc')
    .input((b) => b.body(embeddedRegistryGcInputSchema))
    .output(embeddedRegistryGcResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const embeddedRegistryContract = oc
    .meta(openapi({ tags: ['Registry'], prefix: '/registry' }))
    .router({
        status: embeddedRegistryStatusContract,
        enable: embeddedRegistryEnableContract,
        disable: embeddedRegistryDisableContract,
        rotate: embeddedRegistryRotateContract,
        test: embeddedRegistryTestContract,
        gc: embeddedRegistryGcContract,
    })

export type EmbeddedRegistryContract = typeof embeddedRegistryContract

export {
    projectRegistryCredentialContract,
    projectRegistryCredentialListContract,
    projectRegistryCredentialListSchema,
    projectRegistryCredentialRemoveContract,
    projectRegistryCredentialRemoveSchema,
    projectRegistryCredentialSaveContract,
    projectRegistryCredentialSaveSchema,
    projectRegistryCredentialSchema,
} from './credentials'
export type {
    ProjectRegistryCredential,
    ProjectRegistryCredentialContract,
    ProjectRegistryCredentialList,
    ProjectRegistryCredentialRemove,
    ProjectRegistryCredentialSave,
} from './credentials'
export {
    projectRegistryDeleteTagContract,
    projectRegistryDeleteTagQuerySchema,
    projectRegistryDeleteTagResultSchema,
    projectRegistryGcBodySchema,
    projectRegistryGcContract,
    projectRegistryGcResultSchema,
    projectRegistryImageInspectContract,
    projectRegistryImageInspectQuerySchema,
    projectRegistryImageInspectSchema,
    projectRegistryImageListContract,
    projectRegistryImageListQuerySchema,
    projectRegistryImageListSchema,
    projectRegistryImageSchema,
    projectRegistryImagesContract,
    projectVulnerabilitiesContract,
    projectVulnerabilitiesQuerySchema,
    projectVulnerabilitySummarySchema,
} from './images'
export type {
    ProjectRegistryDeleteTagQuery,
    ProjectRegistryDeleteTagResult,
    ProjectRegistryGcBody,
    ProjectRegistryGcResult,
    ProjectRegistryImage,
    ProjectRegistryImageInspect,
    ProjectRegistryImageInspectQuery,
    ProjectRegistryImageList,
    ProjectRegistryImageListQuery,
    ProjectRegistryImagesContract,
    ProjectVulnerabilitiesQuery,
    ProjectVulnerabilitySummary,
} from './images'

import {
    projectRegistryCredentialListContract,
    projectRegistryCredentialRemoveContract,
    projectRegistryCredentialSaveContract,
} from './credentials'
import {
    projectRegistryDeleteTagContract,
    projectRegistryGcContract,
    projectRegistryImageInspectContract,
    projectRegistryImageListContract,
    projectVulnerabilitiesContract,
} from './images'

/**
 * The project registry surface consumed by the builds screen's registry panel.
 *
 * Kept as a flat router so `ServiceClientRegistry.effectFor('runtime', …)`
 * exposes each call at the root. It is deliberately separate from
 * `embeddedRegistryContract` (the platform's own registry service): one is a
 * platform operator surface, the other is project-scoped and forwards the
 * caller's membership.
 */
export const projectRegistryContract = oc.router({
    credentials: projectRegistryCredentialListContract,
    saveCredential: projectRegistryCredentialSaveContract,
    removeCredential: projectRegistryCredentialRemoveContract,
    images: projectRegistryImageListContract,
    image: projectRegistryImageInspectContract,
    deleteTag: projectRegistryDeleteTagContract,
    gc: projectRegistryGcContract,
    vulnerabilities: projectVulnerabilitiesContract,
})

export type ProjectRegistryContract = typeof projectRegistryContract
