import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { deploymentStatusSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * C02 — the runtime half of replay, rollback-from-manifest and the deployment passport.
 *
 * ── WHY THESE ARE STANDALONE CONTRACTS ─────────────────────────────────────
 * The deployment module's aggregate router is already at the compiler's declaration
 * serialisation limit (see `index.ts`). These three procedures are exported both as
 * individual contracts (for the module router) and as `deploymentReleaseActionsRouter`
 * (a router the BFF can mount without importing the aggregate). Paths here are
 * RELATIVE (`/:id/replay`); the aggregate router / this router's prefix supplies
 * `/deployments`.
 *
 * ── THE PASSPORT NEVER THROWS FOR A MANIFEST REFUSAL ───────────────────────
 * A missing, tampered or foreign sealed manifest is a `manifestRefusal` on the read
 * model, not a 409: the screen still needs the deployment's timeline, attempts and
 * approvals to explain what happened. A 404 is reserved for an unknown deployment.
 */

export const deploymentManifestScanVerdictSchema = z.enum([
    'passed',
    'blocked',
    'warning',
    'disabled',
    'error',
    'unknown',
])
export type DeploymentManifestScanVerdict = z.output<
    typeof deploymentManifestScanVerdictSchema
>

export const deploymentManifestRefusalCodeSchema = z.enum([
    'manifest_missing',
    'manifest_tampered',
    'manifest_foreign',
])
export type DeploymentManifestRefusalCode = z.output<
    typeof deploymentManifestRefusalCodeSchema
>

export const deploymentManifestViewSchema = z.object({
    id: z.uuid(),
    integrityHash: z.string(),
    verified: z.boolean(),
    schemaVersion: z.number().int().positive(),
    sealedAt: z.string(),
    imageRef: z.string().nullable(),
    imageDigest: z.string().nullable(),
    sourceType: z.string(),
    sourceRef: z.string().nullable(),
    configHash: z.string().nullable(),
    planHash: z.string().nullable(),
    scanVerdict: deploymentManifestScanVerdictSchema.nullable(),
    actor: z.object({
        userId: z.string().nullable(),
        systemActor: z.string().nullable(),
    }),
    runnerOptions: z.record(z.string(), z.unknown()).nullable(),
})
export type DeploymentManifestView = z.output<
    typeof deploymentManifestViewSchema
>

export const deploymentPassportStepSchema = z.object({
    at: z.string(),
    kind: z.enum([
        'created',
        'queued',
        'claimed',
        'heartbeat',
        'approval',
        'scan',
        'build',
        'deploy',
        'step',
        'outcome',
        'manifest',
    ]),
    title: z.string(),
    detail: z.string().nullable(),
    status: z.enum(['info', 'success', 'warning', 'error']).nullable(),
})
export type DeploymentPassportStep = z.output<
    typeof deploymentPassportStepSchema
>

export const deploymentPassportSchema = z.object({
    deploymentId: z.uuid(),
    serviceId: z.uuid(),
    environment: z.string(),
    status: deploymentStatusSchema,
    actor: z.object({
        userId: z.string().nullable(),
        systemActor: z.string().nullable(),
    }),
    outcome: z.object({
        status: deploymentStatusSchema,
        startedAt: z.string().nullable(),
        completedAt: z.string().nullable(),
        errorMessage: z.string().nullable(),
    }),
    manifest: deploymentManifestViewSchema.nullable(),
    manifestRefusal: z
        .object({
            code: deploymentManifestRefusalCodeSchema,
            reason: z.string(),
        })
        .nullable(),
    plan: z
        .object({
            planHash: z.string().nullable(),
            builder: z.string().nullable(),
            runner: z.string().nullable(),
            runtimeRunnerOptions: z.record(z.string(), z.unknown()).nullable(),
            securityScan: z.record(z.string(), z.unknown()).nullable(),
        })
        .nullable(),
    approvals: z
        .object({
            status: z.enum(['pending', 'approved', 'rejected', 'expired']),
            requiredRole: z.string(),
            requiredApprovals: z.number().int(),
            requestedBy: z.string().nullable(),
            requestedBySystem: z.string().nullable(),
            decidedBy: z.string().nullable(),
            decidedAt: z.string().nullable(),
            expiresAt: z.string(),
            votes: z.array(
                z.object({
                    userId: z.string(),
                    decision: z.enum(['approved', 'rejected', 'break_glass']),
                    comment: z.string().nullable(),
                    decidedAt: z.string(),
                })
            ),
        })
        .nullable(),
    scan: z.record(z.string(), z.unknown()).nullable(),
    attempts: z.array(
        z.object({
            attempt: z.number().int(),
            status: z.string(),
            workerId: z.string().nullable(),
            startedAt: z.string().nullable(),
            completedAt: z.string().nullable(),
            error: z.string().nullable(),
        })
    ),
    steps: z.array(deploymentPassportStepSchema),
    replayOfDeploymentId: z.uuid().nullable(),
    generatedAt: z.string(),
})
export type DeploymentPassport = z.output<typeof deploymentPassportSchema>

export const deploymentReplayOutputSchema = z.object({
    deploymentId: z.uuid(),
    message: z.string(),
})

export const deploymentRollbackFromManifestOutputSchema = z.object({
    rollbackDeploymentId: z.uuid(),
    message: z.string(),
})

const replayOps = standard.zod(deploymentReplayOutputSchema, 'deploymentReplay')

/**
 * Replay a SUCCESSFUL attempt from its sealed manifest. Nothing is rebuilt: the
 * recorded image, plan and runner options are queued again behind the same
 * approval/freeze/capacity gates a fresh trigger passes.
 */
export const deploymentReplayContract = replayOps
    .create()
    .path('/:id/replay')
    .summary('Replay a successful deployment from its sealed manifest')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(
            z.object({
                reason: z.string().max(500).optional(),
            })
        )
    )
    .output(deploymentReplayOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const rollbackFromManifestOps = standard.zod(
    deploymentRollbackFromManifestOutputSchema,
    'deploymentRollbackFromManifest'
)

/**
 * Revert to the release a specific sealed manifest describes. The manifest must
 * belong to a successful deployment of the same service; the replay itself is the
 * existing manifest-driven rollback, so policy, schedule and approval gates still
 * apply.
 */
export const deploymentRollbackFromManifestContract = rollbackFromManifestOps
    .create()
    .path('/:id/rollback-from-manifest')
    .summary('Roll back to the release a sealed manifest recorded')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(
            z.object({
                manifestId: z.uuid(),
                reason: z.string().max(500).optional(),
            })
        )
    )
    .output(deploymentRollbackFromManifestOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const passportOps = standard.zod(deploymentPassportSchema, 'deploymentPassport')

/**
 * The audit passport of one attempt: actor, outcome, sealed manifest, plan,
 * approvals, scan, attempts, and a deterministic timeline. A manifest problem is
 * reported as `manifestRefusal` (never a thrown 409).
 */
export const deploymentPassportContract = passportOps
    .read()
    .path('/:id/passport')
    .summary('Read the deployment passport')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(deploymentPassportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The three procedures as their own router, so the BFF can mount them without
 * importing the aggregate deployment router. In this repository's `@orpc/contract`
 * version the router prefix and tag live in `openapi` meta (`oc.prefix`/`oc.tag`
 * do not exist); paths above stay relative.
 */
export const deploymentReleaseActionsRouter = oc
    .meta(openapi({ tags: ['Deployment'], prefix: '/deployments' }))
    .router({
        replay: deploymentReplayContract,
        rollbackFromManifest: deploymentRollbackFromManifestContract,
        getPassport: deploymentPassportContract,
    })
