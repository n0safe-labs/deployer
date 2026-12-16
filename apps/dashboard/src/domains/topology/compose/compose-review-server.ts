import {
    fingerprintOf,
    snapshotOfCompose,
    type ComposeDiff,
    type ComposeSnapshot,
    type ComposeSource,
} from './compose-source'

/**
 * The server's compose review, as the screen consumes it.
 *
 * The gate used to be the local `source.pending` flag. That flag is still the
 * cache the panel reads, but it is no longer the authority: the server row is.
 * This module maps the server answer to the local model and decides whether a
 * compose service may deploy.
 *
 * `unavailable` is a UI-only status: the server could not be read. For a compose
 * service that fails CLOSED — a gate we cannot evaluate is not a gate we may
 * skip.
 */

export type ServerComposeReviewStatus = 'reviewed' | 'pending' | 'missing'

export type ComposeGateStatus = ServerComposeReviewStatus | 'unavailable'

export interface ServerComposePending {
    snapshot: ComposeSnapshot
    diff: ComposeDiff
    fingerprint: string
    at: string
}

/** The subset of the BFF/project view this module needs. */
export interface ServerComposeReviewView {
    serviceId: string
    status: ServerComposeReviewStatus
    provider: string
    appId: string
    owner: string
    repo: string
    branch: string
    path: string
    fingerprint: string | null
    reviewedFingerprint: string | null
    serviceConfigHash: string | null
    baselineSnapshot: ComposeSnapshot | null
    pending: ServerComposePending | null
    version: number
    checkedAt: string | null
    reviewedAt: string | null
    reviewedBy: string | null
}

export function composeGateStatusOf(
    view: ServerComposeReviewView | undefined
): ComposeGateStatus {
    return view === undefined ? 'unavailable' : view.status
}

/** A compose service may deploy only when the server says its baseline is reviewed. */
export function composeGateBlocks(
    status: ComposeGateStatus,
    hasCompose: boolean
): boolean {
    return hasCompose && status !== 'reviewed'
}

export function composeGateReason(status: ComposeGateStatus): string {
    switch (status) {
        case 'pending':
            return 'The compose file changed since a reviewer accepted it. Review the change before deploying.'
        case 'missing':
            return 'This compose service has no reviewed baseline yet. Open the service and review its compose source before deploying.'
        case 'unavailable':
            return 'The compose review could not be read, so the deployment is blocked until the API answers.'
        case 'reviewed':
            return 'The compose file matches the baseline a reviewer accepted.'
    }
}

/** The plan/apply body's source identity, with the path the snapshot actually names. */
export function composeReviewSourcePayload(
    source: Pick<ComposeSource, 'appId' | 'owner' | 'repo' | 'branch' | 'path'>,
    snapshot: ComposeSnapshot
): {
    provider: 'github'
    appId: string
    owner: string
    repo: string
    branch: string
    path: string
} {
    return {
        provider: 'github',
        appId: source.appId,
        owner: source.owner,
        repo: source.repo,
        branch: source.branch,
        path: snapshot.path,
    }
}

/**
 * Fold a server answer into the local cache. The server's baseline wins; a
 * missing row leaves the local model alone (the server has nothing to say about
 * where the file lives until the first apply).
 */
export function composeSourceFromServer(
    view: ServerComposeReviewView,
    fallback: ComposeSource
): ComposeSource | null {
    if (view.baselineSnapshot === null) return null
    const fingerprint = view.fingerprint ?? fingerprintOf(view.baselineSnapshot)
    return {
        provider: 'github',
        appId: view.appId === '' ? fallback.appId : view.appId,
        ...(fallback.connectionId === undefined
            ? {}
            : { connectionId: fallback.connectionId }),
        owner: view.owner === '' ? fallback.owner : view.owner,
        repo: view.repo === '' ? fallback.repo : view.repo,
        branch: view.branch,
        path: view.baselineSnapshot.path,
        snapshot: view.baselineSnapshot,
        fingerprint,
        reviewedFingerprint: view.reviewedFingerprint ?? fingerprint,
        reviewedAt: view.reviewedAt,
        checkedAt: view.checkedAt,
        pending:
            view.pending === null
                ? null
                : {
                      snapshot: view.pending.snapshot,
                      diff: view.pending.diff,
                      at: view.pending.at,
                  },
    }
}

/**
 * Reconstruct the source identity of a legacy compose service from its saved
 * configuration: `providerConfig.sourceUrl` + `branch` and
 * `builderConfig.composeFile`. The import itself was the first review, so the
 * service page can plan/apply this snapshot once to give the server a baseline.
 */
export function composeSourceIdentityFromService(service: {
    providerConfig: Record<string, unknown> | null
    builderConfig: Record<string, unknown> | null
}): {
    appId: string
    owner: string
    repo: string
    branch: string
    path: string
} | null {
    const provider = service.providerConfig ?? {}
    const builder = service.builderConfig ?? {}
    const sourceUrl =
        typeof provider.sourceUrl === 'string' ? provider.sourceUrl.trim() : ''
    const composeFile =
        typeof builder.composeFile === 'string'
            ? builder.composeFile.trim()
            : ''
    if (sourceUrl === '' || composeFile === '') return null
    const clean = sourceUrl
        .replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+\//i, '')
        .replace(/\.git$/, '')
        .replace(/\/+$/, '')
    const [owner = '', repo = ''] = clean.split('/')
    if (owner === '' || repo === '') return null
    return {
        appId:
            typeof provider.connectionId === 'string'
                ? provider.connectionId
                : typeof provider.appId === 'string'
                  ? provider.appId
                  : '',
        owner,
        repo,
        branch:
            typeof provider.branch === 'string' ? provider.branch.trim() : '',
        path: composeFile,
    }
}

/**
 * A stand-in source for a legacy compose service whose identity survives only in
 * its saved configuration. The snapshot is empty on purpose: the first read of
 * the real file (and the server's first `apply`) becomes the reviewed baseline,
 * so the panel has something to render and the queue gate stops refusing.
 */
export function provisionalComposeSource(
    identity: ReturnType<typeof composeSourceIdentityFromService> & object
): ComposeSource {
    const snapshot = snapshotOfCompose(identity.path, [])
    const fingerprint = fingerprintOf(snapshot)
    return {
        provider: 'github',
        appId: identity.appId,
        owner: identity.owner,
        repo: identity.repo,
        branch: identity.branch,
        path: identity.path,
        snapshot,
        fingerprint,
        reviewedFingerprint: fingerprint,
        reviewedAt: null,
        checkedAt: null,
        pending: null,
    }
}
