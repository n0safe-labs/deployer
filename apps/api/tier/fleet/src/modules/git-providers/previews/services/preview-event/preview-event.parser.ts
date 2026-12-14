/**
 * Pull-request webhook parser — ONE common event for the four git providers.
 *
 * The body arriving here was already VERIFIED (signature + connection
 * selection) by `GitProviderSignatureService`; this file does not trust a
 * header for a FACT. The provider event header is only the discriminator that
 * says which payload shape to read, and the delivery id is taken from the
 * provider's own delivery header (with a stable payload fingerprint as the
 * fallback), because that is the only honest identifier a redelivery repeats.
 *
 * Everything is read through narrowing helpers: a malformed body, a missing
 * action or an event this surface does not act on answers `null`, never a
 * thrown parser error. The lifecycle then acknowledges the delivery without
 * inventing a preview.
 */
import { createHash } from 'node:crypto'

import type { GitProviderWebhookHeaderBag } from '@/modules/git-providers/services/git-provider-signature/git-provider-signature.service'
import type { GitProviderName } from '@/modules/git-providers/services/git-provider.types'

export type PreviewEventAction =
    'opened' | 'synchronize' | 'reopened' | 'closed' | 'merged' | 'other'

/** One verified pull-request delivery, provider-neutral. */
export type ParsedPullRequestEvent = {
    provider: GitProviderName
    action: PreviewEventAction
    repositoryFullName: string
    repositoryUrl: string
    repositoryExternalId: string | null
    pullRequestNumber: number
    headSha: string
    headBranch: string | null
    baseBranch: string
    baseSha: string | null
    pullRequestUrl: string | null
    isFork: boolean
    /** The provider delivery id, or a stable fingerprint of the facts. */
    deliveryId: string
}

export type ParsePreviewEventInput = {
    provider: GitProviderName
    headers: GitProviderWebhookHeaderBag
    payload: unknown
}

// ─── Narrowing helpers (never throw) ───────────────────────────────────────

function asRecord(value: unknown): Record<string, unknown> | null {
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        return value as Record<string, unknown>
    }
    return null
}

function text(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : null
}

function numberValue(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value)
    return null
}

function idValue(value: unknown): string | null {
    const asNumber = numberValue(value)
    if (asNumber !== null) return String(asNumber)
    return text(value)
}

function isForkFlag(value: unknown): boolean {
    return value === true
}

/** The provider's payload object, parsed when the wire carried JSON text. */
function payloadRecord(payload: unknown): Record<string, unknown> | null {
    if (typeof payload === 'string') {
        try {
            return asRecord(JSON.parse(payload) as unknown)
        } catch {
            return null
        }
    }
    return asRecord(payload)
}

function headerValue(
    headers: GitProviderWebhookHeaderBag,
    name: string
): string | null {
    const direct = headers[name]
    if (typeof direct === 'string' && direct.length > 0) return direct
    if (Array.isArray(direct)) {
        const first = direct[0]
        if (typeof first === 'string' && first.length > 0) return first
    }
    // The ORPC codec lower-cases header names, but a direct caller may not.
    for (const [key, value] of Object.entries(headers)) {
        if (key.toLowerCase() !== name) continue
        if (typeof value === 'string' && value.length > 0) return value
        if (Array.isArray(value) && typeof value[0] === 'string') {
            return value[0]
        }
    }
    return null
}

function eventHeaderMatches(
    headers: GitProviderWebhookHeaderBag,
    name: string,
    expected: string
): boolean {
    return (headerValue(headers, name) ?? '').toLowerCase() === expected
}

/**
 * A delivery id a redelivery repeats. The provider header is authoritative;
 * the fingerprint is a stable answer for a provider that sends none, and it
 * cannot collide with a real delivery because it is namespaced.
 */
function deliveryIdOf(
    headers: GitProviderWebhookHeaderBag,
    headerNames: readonly string[],
    fingerprintFacts: readonly (string | number | null)[]
): string {
    for (const name of headerNames) {
        const value = headerValue(headers, name)
        if (value !== null) return value
    }
    const fingerprint = createHash('sha256')
        .update(fingerprintFacts.map((fact) => String(fact ?? '')).join(':'))
        .digest('hex')
    return `fingerprint-${fingerprint}`
}

/** The delivery ids are computed after the event is known, so the fingerprint keeps every fact. */
function withDeliveryId(
    input: ParsePreviewEventInput,
    event: Omit<ParsedPullRequestEvent, 'provider' | 'deliveryId'>,
    headerNames: readonly string[]
): ParsedPullRequestEvent {
    return {
        provider: input.provider,
        ...event,
        deliveryId: deliveryIdOf(input.headers, headerNames, [
            input.provider,
            event.repositoryFullName,
            event.pullRequestNumber,
            event.headSha,
            event.action,
        ]),
    }
}

// ─── Actions ───────────────────────────────────────────────────────────────

const GITHUB_ACTIONS: Record<string, PreviewEventAction> = {
    opened: 'opened',
    synchronize: 'synchronize',
    reopened: 'reopened',
    closed: 'closed',
}

const GITLAB_ACTIONS: Record<string, PreviewEventAction> = {
    open: 'opened',
    update: 'synchronize',
    reopen: 'reopened',
    merge: 'merged',
    close: 'closed',
}

const BITBUCKET_ACTIONS: Record<string, PreviewEventAction> = {
    'pullrequest:created': 'opened',
    'pullrequest:updated': 'synchronize',
    'pullrequest:fulfilled': 'merged',
    'pullrequest:rejected': 'closed',
}

const GITEA_ACTIONS: Record<string, PreviewEventAction> = {
    opened: 'opened',
    synchronized: 'synchronize',
    reopened: 'reopened',
    closed: 'closed',
}

// ─── GitHub ────────────────────────────────────────────────────────────────

type ProviderFacts = Omit<
    ParsedPullRequestEvent,
    'provider' | 'deliveryId' | 'isFork'
> & { isFork: boolean }

function parseGithub(input: ParsePreviewEventInput): ProviderFacts | null {
    if (!eventHeaderMatches(input.headers, 'x-github-event', 'pull_request')) {
        return null
    }
    const body = payloadRecord(input.payload)
    if (body === null) return null
    const action = GITHUB_ACTIONS[text(body.action) ?? '']
    if (action === undefined) return null
    const pullRequest = asRecord(body.pull_request)
    const repository = asRecord(body.repository)
    if (pullRequest === null || repository === null) return null

    const number = numberValue(pullRequest.number)
    const head = asRecord(pullRequest.head)
    const base = asRecord(pullRequest.base)
    const headSha = text(head?.sha)
    const baseBranch = text(base?.ref)
    const repositoryFullName = text(repository.full_name)
    const repositoryUrl =
        text(repository.clone_url) ??
        text(repository.html_url) ??
        text(repository.ssh_url) ??
        repositoryFullName
    if (
        number === null ||
        number <= 0 ||
        headSha === null ||
        baseBranch === null ||
        repositoryFullName === null ||
        repositoryUrl === null
    ) {
        return null
    }

    return {
        action:
            action === 'closed' && pullRequest.merged === true
                ? 'merged'
                : action,
        repositoryFullName,
        repositoryUrl,
        repositoryExternalId: idValue(repository.id),
        pullRequestNumber: number,
        headSha,
        headBranch: text(head?.ref),
        baseBranch,
        baseSha: text(base?.sha),
        pullRequestUrl: text(pullRequest.html_url),
        isFork: isForkFlag(asRecord(head?.repo)?.fork),
    }
}

// ─── GitLab ────────────────────────────────────────────────────────────────

function parseGitlab(input: ParsePreviewEventInput): ProviderFacts | null {
    const body = payloadRecord(input.payload)
    if (body === null) return null
    const headerEvent = headerValue(input.headers, 'x-gitlab-event')
    const isMergeRequest =
        (headerEvent !== null &&
            headerEvent.toLowerCase() === 'merge request hook') ||
        text(body.object_kind) === 'merge_request'
    if (!isMergeRequest) return null

    const attributes = asRecord(body.object_attributes)
    const project = asRecord(body.project)
    if (attributes === null || project === null) return null
    const action =
        GITLAB_ACTIONS[
            (
                text(attributes.action) ??
                text(attributes.state) ??
                ''
            ).toLowerCase()
        ]
    if (action === undefined) return null

    const number = numberValue(attributes.iid)
    const headSha =
        text(asRecord(attributes.last_commit)?.id) ?? text(attributes.sha)
    const baseBranch = text(attributes.target_branch)
    const repositoryFullName = text(project.path_with_namespace)
    const repositoryUrl =
        text(project.web_url) ??
        text(project.git_http_url) ??
        text(project.http_url_to_repo)
    if (
        number === null ||
        number <= 0 ||
        headSha === null ||
        baseBranch === null ||
        repositoryFullName === null ||
        repositoryUrl === null
    ) {
        return null
    }

    const sourceProjectId = numberValue(attributes.source_project_id)
    const targetProjectId = numberValue(attributes.target_project_id)
    return {
        action,
        repositoryFullName,
        repositoryUrl,
        repositoryExternalId: idValue(project.id),
        pullRequestNumber: number,
        headSha,
        headBranch: text(attributes.source_branch),
        baseBranch,
        baseSha: text(asRecord(attributes.diff_refs)?.base_sha),
        pullRequestUrl: text(attributes.url),
        isFork:
            sourceProjectId !== null &&
            targetProjectId !== null &&
            sourceProjectId !== targetProjectId,
    }
}

// ─── Bitbucket ─────────────────────────────────────────────────────────────

function parseBitbucket(input: ParsePreviewEventInput): ProviderFacts | null {
    const eventKey = headerValue(input.headers, 'x-event-key')
    const action =
        eventKey === null
            ? undefined
            : BITBUCKET_ACTIONS[eventKey.toLowerCase()]
    if (action === undefined) return null

    const body = payloadRecord(input.payload)
    if (body === null) return null
    const pullRequest = asRecord(body.pullrequest)
    const repository = asRecord(body.repository)
    if (pullRequest === null || repository === null) return null

    const number = numberValue(pullRequest.id)
    const source = asRecord(pullRequest.source)
    const destination = asRecord(pullRequest.destination)
    const headSha = text(asRecord(source?.commit)?.hash)
    const baseBranch = text(asRecord(destination?.branch)?.name)
    const repositoryLinks = asRecord(repository.links)
    const pullRequestLinks = asRecord(pullRequest.links)
    const repositoryFullName = text(repository.full_name)
    const repositoryUrl =
        text(asRecord(repositoryLinks?.html)?.href) ??
        text(asRecord(pullRequestLinks?.html)?.href) ??
        repositoryFullName
    if (
        number === null ||
        number <= 0 ||
        headSha === null ||
        baseBranch === null ||
        repositoryFullName === null ||
        repositoryUrl === null
    ) {
        return null
    }

    const sourceRepository = asRecord(source?.repository)
    const sourceFullName = text(sourceRepository?.full_name)
    const sourceExternalId = idValue(sourceRepository?.uuid)
    const targetExternalId = idValue(repository.uuid)
    return {
        action,
        repositoryFullName,
        repositoryUrl,
        repositoryExternalId: targetExternalId,
        pullRequestNumber: number,
        headSha,
        headBranch: text(asRecord(source?.branch)?.name),
        baseBranch,
        baseSha: text(asRecord(destination?.commit)?.hash),
        pullRequestUrl: text(asRecord(pullRequestLinks?.html)?.href),
        isFork:
            sourceFullName !== null &&
            sourceFullName.toLowerCase() !== repositoryFullName.toLowerCase()
                ? true
                : sourceExternalId !== null &&
                  targetExternalId !== null &&
                  sourceExternalId !== targetExternalId,
    }
}

// ─── Gitea ─────────────────────────────────────────────────────────────────

function parseGitea(input: ParsePreviewEventInput): ProviderFacts | null {
    if (!eventHeaderMatches(input.headers, 'x-gitea-event', 'pull_request')) {
        return null
    }
    const body = payloadRecord(input.payload)
    if (body === null) return null
    const action = GITEA_ACTIONS[text(body.action) ?? '']
    if (action === undefined) return null
    const pullRequest = asRecord(body.pull_request)
    const repository = asRecord(body.repository)
    if (pullRequest === null || repository === null) return null

    const number = numberValue(pullRequest.number)
    const head = asRecord(pullRequest.head)
    const base = asRecord(pullRequest.base)
    const headSha = text(head?.sha)
    const baseBranch = text(base?.ref)
    const repositoryFullName = text(repository.full_name)
    const repositoryUrl =
        text(repository.clone_url) ??
        text(repository.html_url) ??
        text(repository.ssh_url) ??
        repositoryFullName
    if (
        number === null ||
        number <= 0 ||
        headSha === null ||
        baseBranch === null ||
        repositoryFullName === null ||
        repositoryUrl === null
    ) {
        return null
    }

    return {
        action:
            action === 'closed' && pullRequest.merged === true
                ? 'merged'
                : action,
        repositoryFullName,
        repositoryUrl,
        repositoryExternalId: idValue(repository.id),
        pullRequestNumber: number,
        headSha,
        headBranch: text(head?.ref),
        baseBranch,
        baseSha: text(base?.sha),
        pullRequestUrl: text(pullRequest.html_url),
        isFork: isForkFlag(asRecord(head?.repo)?.fork),
    }
}

// ─── Entry point ───────────────────────────────────────────────────────────

const DELIVERY_HEADERS: Record<GitProviderName, readonly string[]> = {
    github: ['x-github-delivery'],
    gitlab: ['x-gitlab-event-uuid', 'idempotency-key'],
    bitbucket: ['x-request-uuid'],
    gitea: ['x-gitea-delivery'],
}

/**
 * Parse one verified delivery. `null` means "nothing this surface acts on":
 * another event type, an action it does not handle, or a body that cannot be
 * read. It is never an error — the webhook route acknowledges and ignores it.
 */
export function parsePreviewEvent(
    input: ParsePreviewEventInput
): ParsedPullRequestEvent | null {
    try {
        const facts =
            input.provider === 'github'
                ? parseGithub(input)
                : input.provider === 'gitlab'
                  ? parseGitlab(input)
                  : input.provider === 'bitbucket'
                    ? parseBitbucket(input)
                    : parseGitea(input)
        if (facts === null) return null
        return withDeliveryId(input, facts, DELIVERY_HEADERS[input.provider])
    } catch {
        // A payload that makes a narrow read throw is a malformed body, not a
        // reason to fail the delivery: the provider gets its 200 and nothing runs.
        return null
    }
}

/** `pull_request`/`merge_request`/`pullrequest:*`/`pull_request` → the provider event key, for the ack. */
export function previewEventKey(
    provider: GitProviderName,
    headers: GitProviderWebhookHeaderBag
): string {
    switch (provider) {
        case 'github':
            return headerValue(headers, 'x-github-event') ?? 'unknown'
        case 'gitlab':
            return headerValue(headers, 'x-gitlab-event') ?? 'unknown'
        case 'bitbucket':
            return headerValue(headers, 'x-event-key') ?? 'unknown'
        case 'gitea':
            return headerValue(headers, 'x-gitea-event') ?? 'unknown'
    }
}

/**
 * The delivery id for a delivery the parser ignored. It is only used in the
 * acknowledgement (nothing is written), so the provider header is enough; the
 * event key keeps two ignored deliveries distinguishable in a log.
 */
export function previewDeliveryId(
    provider: GitProviderName,
    headers: GitProviderWebhookHeaderBag
): string {
    for (const name of DELIVERY_HEADERS[provider]) {
        const value = headerValue(headers, name)
        if (value !== null) return value
    }
    return `unparsed-${previewEventKey(provider, headers)}`
}
