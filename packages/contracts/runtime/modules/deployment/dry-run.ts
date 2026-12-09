import z from 'zod/v4'

import {
    supplyChainEvidenceSchema,
    supplyChainPolicySchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The server-side deploy dry-run.
 *
 * One resolver reads the saved service, the target environment, the live release
 * and the three verdicts (approval, freeze, image scan), then answers what the
 * release WOULD do. It never builds, pulls, writes a row or starts a container:
 * `writes: false` is part of the answer, not a promise in a comment.
 */

export const deploymentDryRunSourceSchema = z.object({
    sourceType: z.string().min(1),
    repositoryUrl: z.string().nullable(),
    /** The branch/tag/commit/image the release would run. */
    ref: z.string().nullable(),
    refKind: z.enum([
        'branch',
        'commit',
        'tag',
        'pull-request',
        'image',
        'upload',
        'unknown',
    ]),
})
export type DeploymentDryRunSource = z.infer<
    typeof deploymentDryRunSourceSchema
>

export const deploymentDryRunImageSchema = z.object({
    /** The image reference the runner would use, when it is known before a build. */
    reference: z.string().nullable(),
    /** The digest already recorded on the live release, when the reference matches. */
    digest: z.string().nullable(),
    /** `resolved` means the digest is the exact bytes; a build still produces it. */
    resolved: z.boolean(),
    reason: z.string().nullable(),
})
export type DeploymentDryRunImage = z.infer<typeof deploymentDryRunImageSchema>

export const deploymentDryRunRouteSchema = z.object({
    host: z.string().min(1),
    basePath: z.string().nullable(),
    primary: z.boolean(),
    ssl: z.boolean(),
})
export type DeploymentDryRunRoute = z.infer<typeof deploymentDryRunRouteSchema>

/**
 * C10: the boundary network the release would join. `egress` is the resolved
 * `network.egress` mode; `rules` names the enforcement the runner would apply.
 */
export const deploymentDryRunNetworkSchema = z.object({
    egress: z.enum(['platform', 'static', 'none']),
    internal: z.boolean(),
    interface: z.string().nullable(),
    subnet: z.string().nullable(),
    staticDestinations: z.array(z.string()),
    /** `none`/`static` install an iptables chain; `platform` keeps the default NAT path. */
    enforcement: z.enum(['iptables', 'internal', 'default']),
})
export type DeploymentDryRunNetwork = z.infer<
    typeof deploymentDryRunNetworkSchema
>

/**
 * C10: the supply-chain gate the release would use, plus the last recorded evidence
 * for the live image (when the release manifest carries it).
 */
export const deploymentDryRunSupplyChainSchema = z.object({
    policy: supplyChainPolicySchema,
    last: supplyChainEvidenceSchema.nullable(),
})
export type DeploymentDryRunSupplyChain = z.infer<
    typeof deploymentDryRunSupplyChainSchema
>

export const deploymentDryRunPortSchema = z.object({
    container: z.number().int().min(1),
    host: z.number().int().min(1).nullable().optional(),
    protocol: z.enum(['tcp', 'udp']).optional(),
})
export type DeploymentDryRunPort = z.infer<typeof deploymentDryRunPortSchema>

export const deploymentDryRunApprovalVerdictSchema = z.object({
    required: z.boolean(),
    approvers: z.number().int().min(0).max(10),
    satisfiable: z.boolean(),
    problem: z.string().nullable(),
    sources: z.array(z.string()),
    /** The resolved per-environment allow-list; empty means any eligible role may decide. */
    allowList: z.array(z.string()),
})
export type DeploymentDryRunApprovalVerdict = z.infer<
    typeof deploymentDryRunApprovalVerdictSchema
>

export const deploymentDryRunFreezeVerdictSchema = z.object({
    decision: z.enum(['allow', 'block', 'queue']),
    /**
     * Which hold decided: a release-calendar freeze or a maintenance window.
     * `null` on an allow and on an older server that only merged freezes.
     */
    source: z.enum(['freeze', 'maintenance']).nullable().optional(),
    window: z.string().nullable(),
    reason: z.string().nullable(),
    until: z.string().nullable(),
})
export type DeploymentDryRunFreezeVerdict = z.infer<
    typeof deploymentDryRunFreezeVerdictSchema
>

export const deploymentDryRunScanVerdictSchema = z.object({
    enabled: z.boolean(),
    threshold: z.string(),
    failOnScannerError: z.boolean(),
    /**
     * The policy's answer for the NEXT release: `block` means a finding at the
     * threshold would stop it. A dry-run has not built or scanned anything, so
     * this is never a recorded scan result — read `lastScan` for that.
     */
    verdict: z.enum(['block', 'report', 'disabled']),
    /** Why the scan is on/off for this release, in the user's terms. */
    reason: z.string().nullable().optional(),
    /** What the target environment's live release recorded, when it recorded one. */
    lastScan: z
        .object({
            status: z.enum(['blocked', 'warning', 'passed', 'disabled']),
            scannedAt: z.string().nullable(),
            totalFindings: z.number().int().nonnegative(),
            skipReason: z.string().nullable().optional(),
        })
        .nullable()
        .optional(),
})
export type DeploymentDryRunScanVerdict = z.infer<
    typeof deploymentDryRunScanVerdictSchema
>

export const deploymentDryRunDiffSchema = z.object({
    /** The release in force the diff is against; null when the environment has none. */
    previousReleaseId: z.uuid().nullable(),
    changes: z.array(
        z.object({
            kind: z.enum(['config', 'environment']),
            key: z.string(),
        })
    ),
    truncated: z.boolean(),
})
export type DeploymentDryRunDiff = z.infer<typeof deploymentDryRunDiffSchema>

export const deploymentDryRunResultSchema = z.object({
    serviceId: z.uuid(),
    environment: z
        .object({
            id: z.uuid(),
            name: z.string(),
            type: z.string(),
            kind: z.string(),
        })
        .nullable(),
    source: deploymentDryRunSourceSchema,
    image: deploymentDryRunImageSchema,
    runner: z.object({
        builder: z.string().nullable(),
        runner: z.string().nullable(),
        replicas: z.number().int().min(0).nullable(),
        strategy: z.string().nullable(),
        command: z.array(z.string()).nullable(),
        resources: z.object({
            cpu: z.number().nullable(),
            memory: z.number().nullable(),
            cpuReserve: z.number().nullable(),
            memoryReserve: z.number().nullable(),
        }),
    }),
    /** The workload environment with secret values masked. */
    environmentVariables: z.array(
        z.object({
            key: z.string(),
            value: z.string(),
            masked: z.boolean(),
        })
    ),
    ports: z.array(deploymentDryRunPortSchema),
    routes: z.array(deploymentDryRunRouteSchema),
    /** C10: absent only for a legacy resolver call; the server always returns it. */
    network: deploymentDryRunNetworkSchema.optional(),
    /** C10: the supply-chain policy and the live image's last evidence. */
    supplyChain: deploymentDryRunSupplyChainSchema.optional(),
    verdicts: z.object({
        approval: deploymentDryRunApprovalVerdictSchema,
        freeze: deploymentDryRunFreezeVerdictSchema,
        scan: deploymentDryRunScanVerdictSchema,
    }),
    diff: deploymentDryRunDiffSchema,
    /** Always false: the resolver is a read. */
    writes: z.literal(false),
    generatedAt: z.string(),
})
export type DeploymentDryRunResult = z.infer<
    typeof deploymentDryRunResultSchema
>

export const deploymentDryRunInputSchema = z.object({
    serviceId: z.uuid(),
    /** The environment id/slug/name; omitted means the service's default (`production`). */
    environmentId: z.string().trim().min(1).max(128).optional(),
    branch: z.string().trim().min(1).max(255).optional(),
    commitSha: z.string().trim().min(4).max(64).optional(),
    tag: z.string().trim().min(1).max(255).optional(),
})
export type DeploymentDryRunInput = z.infer<typeof deploymentDryRunInputSchema>

const deploymentDryRunOps = standard.zod(
    deploymentDryRunResultSchema,
    'deploymentDryRun'
)

/** Read-only: resolve what a release WOULD do. Nothing is created, built or pulled. */
export const deploymentDryRunContract = deploymentDryRunOps
    .create()
    .path('/dry-run')
    .summary('Resolve a release without writing anything')
    .input((b) => b.body(deploymentDryRunInputSchema))
    .output(deploymentDryRunResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
