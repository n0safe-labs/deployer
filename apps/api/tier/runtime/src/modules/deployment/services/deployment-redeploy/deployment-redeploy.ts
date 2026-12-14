import type {
    DeploymentRedeployBlocked,
    DeploymentRedeployCommit,
} from '@deployer/runtime-contracts/modules/deployment/depth'

/**
 * E04 — the pure half of redeploy-from-source.
 *
 * A redeploy re-runs the source the original attempt recorded: the pinned
 * commit for a git source, the stored upload for an upload source. The saved
 * service configuration and the target environment are reused as they stand
 * today; the container image and its sealed release plan are rebuilt. When the
 * recorded source cannot be reproduced (a custom trigger, or a git source that
 * names no commit) the plan refuses with the reason instead of redeploying
 * something else under the same name. This module never reads the provider:
 * the commit author was never stored, so the plan says where to find it.
 */

export type RedeploySourceDeployment = {
    status: string
    sourceType: string
    sourceConfig?: unknown
    phaseMetadata?: unknown
    environment?: string | null
}

export type RedeploySourcePlan = {
    commit: DeploymentRedeployCommit | null
    blocked: DeploymentRedeployBlocked | null
    reused: string[]
    rebuilt: string[]
}

const GIT_SOURCE_TYPES: readonly string[] = [
    'github',
    'gitlab',
    'gitea',
    'bitbucket',
    'git',
]

/** Statuses in which the attempt still owns its environment; not terminal. */
const RUNNING_STATUSES: readonly string[] = [
    'pending',
    'awaiting_approval',
    'queued',
    'building',
    'deploying',
]

const SAVED_CONFIGURATION =
    'Saved service configuration (builder, environment variables, resources, volumes, health check)'

function recordOf(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function textOf(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== ''
        ? value.trim()
        : null
}

function blockedPlan(
    code: DeploymentRedeployBlocked['code'],
    reason: string
): RedeploySourcePlan {
    // A blocked plan promises nothing: no commit is vouched for and nothing is
    // listed as reused/rebuilt, because the redeploy will not run.
    return {
        commit: null,
        blocked: { code, reason },
        reused: [],
        rebuilt: [],
    }
}

/**
 * The provider page for one commit. The recorded repository URL is normalised
 * (trailing slash and `.git` stripped) because operators paste both forms.
 */
export function commitLinkOf(
    sourceType: string,
    repositoryUrl: string | null | undefined,
    sha: string | null | undefined
): string | null {
    const url = textOf(repositoryUrl)
    const commit = textOf(sha)
    if (url === null || commit === null) return null
    const base = url
        .replace(/\/+$/, '')
        .replace(/\.git$/, '')
        .replace(/\/+$/, '')
    switch (sourceType) {
        case 'github':
            return `${base}/commit/${commit}`
        case 'gitlab':
            return `${base}/-/commit/${commit}`
        case 'gitea':
            return `${base}/commit/${commit}`
        case 'bitbucket':
            return `${base}/commits/${commit}`
        default:
            return null
    }
}

/** What a redeploy from this deployment's recorded source would do — or why it refuses. */
export function buildRedeploySourcePlan(input: {
    deployment: RedeploySourceDeployment
}): RedeploySourcePlan {
    const { deployment } = input
    const source = recordOf(deployment.sourceConfig)
    const phase = recordOf(deployment.phaseMetadata)
    const environmentName =
        textOf(deployment.environment) ?? 'the recorded environment'

    if (RUNNING_STATUSES.includes(deployment.status)) {
        return blockedPlan(
            'status_running',
            `Deployment is still ${deployment.status}; wait for it to finish before redeploying from its source.`
        )
    }

    if (deployment.sourceType === 'upload') {
        const uploadId = textOf(source?.uploadId)
        if (uploadId === null) {
            return blockedPlan(
                'source_unavailable',
                'The recorded source names no upload, so the same source cannot be re-run.'
            )
        }
        const fileName = textOf(source?.fileName) ?? uploadId
        return {
            commit: null,
            blocked: null,
            reused: [
                SAVED_CONFIGURATION,
                `Uploaded source ${fileName}`,
                `Target environment ${environmentName}`,
            ],
            rebuilt: [
                'Container image from the stored upload',
                'Release plan and sealed manifest',
            ],
        }
    }

    if (deployment.sourceType === 'custom') {
        return blockedPlan(
            'source_unavailable',
            'A custom trigger records no reproducible source; deploy the service again instead.'
        )
    }

    if (GIT_SOURCE_TYPES.includes(deployment.sourceType)) {
        const sha = textOf(source?.commitSha) ?? textOf(phase?.sourceCommit)
        if (sha === null) {
            return blockedPlan(
                'source_unavailable',
                'The recorded source names no commit, so the same source cannot be re-run.'
            )
        }
        return {
            commit: {
                sha,
                url: commitLinkOf(
                    deployment.sourceType,
                    textOf(source?.repositoryUrl),
                    sha
                ),
                authorName: null,
                authorKnown: false,
                authorReason:
                    "The provider event stored the commit ref and repository, not the commit author; open the commit link for the provider's metadata.",
            },
            blocked: null,
            reused: [
                SAVED_CONFIGURATION,
                `Source commit ${sha}`,
                `Target environment ${environmentName}`,
            ],
            rebuilt: [
                `Container image built from commit ${sha}`,
                'Release plan and sealed manifest',
            ],
        }
    }

    return blockedPlan(
        'source_unavailable',
        `Source type '${deployment.sourceType}' records no reproducible source; deploy the service again instead.`
    )
}
