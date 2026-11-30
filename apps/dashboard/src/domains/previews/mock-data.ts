import { hexId, series, timeline } from '@/mocks/random'
import { createStore, nextId } from '@/mocks/store'

import {
    DEFAULT_URL_PATTERN,
    diffVariables,
    overridesToRecord,
    parseTtl,
    prNumberFromHost,
    prNumberFromUrl,
    slugify,
    type TtlOption,
    type VariableDiffRow,
} from './model'

import type { ReleasePreview } from '@deployer/bff-contracts'

/**
 * Sample data for the preview screens, and the one place that turns a real `ReleasePreview`
 * into the row the screens draw. The real list (extend, destroy) is merged with previews created
 * by hand in this tab, which live in memory until reload.
 */

// ── rows ─────────────────────────────────────────────────────────────────────

export type PreviewStatus = 'building' | 'live' | 'failed' | 'expired'

export interface PreviewRow {
    id: string
    host: string
    url: string
    projectId: string
    projectName: string | null
    serviceName: string
    /** Known for previews created here; the real list does not carry it. */
    serviceId: string | null
    branch: string | null
    prNumber: number | null
    prUrl: string | null
    commit: string
    status: PreviewStatus
    /** Why a preview failed, when it did. */
    statusNote: string | null
    releaseId: string | null
    expiresAt: string | null
    createdAt: string
    /** True when the row exists only in this tab (not from the backend). */
    mocked: boolean
}

/** What this tab did to a preview: a redeploy, a promotion, an extension. */
export interface PreviewLocal {
    redeployedAtMs?: number
    promotedAtMs?: number
}

export const BUILD_MS = 4_000

export const localStore = createStore<Record<string, PreviewLocal>>(() => ({}))

export function updateLocal(id: string, patch: PreviewLocal): void {
    localStore.update((all) => ({ ...all, [id]: { ...all[id], ...patch } }))
}

function withLocalStatus(
    status: PreviewStatus,
    local: PreviewLocal | undefined,
    now: number
): PreviewStatus {
    if (local?.redeployedAtMs === undefined || status === 'expired') return status
    if (now < local.redeployedAtMs + BUILD_MS) return 'building'
    // A redeploy that was started from a failed preview ends live: the sample build succeeds.
    return status === 'failed' ? 'live' : status
}

export function fromRealPreview(
    preview: ReleasePreview,
    local: PreviewLocal | undefined,
    now: number
): PreviewRow {
    const expired =
        !preview.isActive ||
        (preview.expiresAt !== null && Date.parse(preview.expiresAt) < now)
    const base: PreviewStatus = expired
        ? 'expired'
        : preview.provisioning === 'failed'
          ? 'failed'
          : preview.provisioning === 'provisioning'
            ? 'building'
            : 'live'
    return {
        id: preview.id,
        host: preview.host,
        url: `https://${preview.host}`,
        projectId: preview.projectId,
        projectName: preview.projectName,
        serviceName: preview.serviceName,
        serviceId: null,
        branch: preview.branch,
        prNumber: prNumberFromUrl(preview.pullRequestUrl) ?? prNumberFromHost(preview.host),
        prUrl: preview.pullRequestUrl,
        commit: hexId(preview.releaseId, 7),
        status: withLocalStatus(base, local, now),
        statusNote: preview.provisioningError,
        releaseId: preview.releaseId,
        expiresAt: preview.expiresAt,
        createdAt: preview.createdAt,
        mocked: false,
    }
}

// ── previews created by hand ─────────────────────────────────────────────────

export interface MockPreview {
    id: string
    projectId: string
    projectName: string | null
    serviceId: string
    serviceName: string
    host: string
    branch: string
    commit: string
    createdAtMs: number
    expiresAtMs: number | null
    overrides: Record<string, string>
}

export const mockPreviewsStore = createStore<MockPreview[]>(() => [])

export function fromMockPreview(
    preview: MockPreview,
    local: PreviewLocal | undefined,
    now: number
): PreviewRow {
    const expired = preview.expiresAtMs !== null && preview.expiresAtMs <= now
    const base: PreviewStatus = expired
        ? 'expired'
        : now < preview.createdAtMs + BUILD_MS
          ? 'building'
          : 'live'
    return {
        id: preview.id,
        host: preview.host,
        url: `https://${preview.host}`,
        projectId: preview.projectId,
        projectName: preview.projectName,
        serviceName: preview.serviceName,
        serviceId: preview.serviceId,
        branch: preview.branch,
        prNumber: null,
        prUrl: null,
        commit: preview.commit,
        status: withLocalStatus(base, local, now),
        statusNote: null,
        releaseId: null,
        expiresAt: preview.expiresAtMs === null ? null : new Date(preview.expiresAtMs).toISOString(),
        createdAt: new Date(preview.createdAtMs).toISOString(),
        mocked: true,
    }
}

export interface NewPreviewInput {
    projectId: string
    projectName: string | null
    serviceId: string
    serviceName: string
    branch: string
    ttl: TtlOption
    overrides: readonly { key: string; value: string }[]
    baseDomain: string | null
}

export function createManualPreview(input: NewPreviewInput): MockPreview {
    const now = Date.now()
    const hours = parseTtl(input.ttl)
    const id = nextId('preview')
    const preview: MockPreview = {
        id,
        projectId: input.projectId,
        projectName: input.projectName,
        serviceId: input.serviceId,
        serviceName: input.serviceName,
        host: `${slugify(input.branch) || 'preview'}.${slugify(input.serviceName) || 'service'}.${input.baseDomain ?? 'preview.local'}`,
        branch: input.branch,
        commit: hexId(`${id}:${input.branch}`, 7),
        createdAtMs: now,
        // "Until merged" has no clock; a hand-made preview has no pull request, so it gets a week.
        expiresAtMs: now + (hours ?? 168) * 3_600_000,
        overrides: overridesToRecord(input.overrides),
    }
    mockPreviewsStore.update((all) => [preview, ...all])
    recordEvent(id, {
        kind: 'opened',
        title: 'Preview created by hand',
        detail: `Branch ${input.branch}`,
        actor: 'You',
    })
    return preview
}

export function extendMockPreview(id: string, hours: number): void {
    mockPreviewsStore.update((all) =>
        all.map((preview) => {
            if (preview.id !== id) return preview
            const from = Math.max(Date.now(), preview.expiresAtMs ?? Date.now())
            return { ...preview, expiresAtMs: from + hours * 3_600_000 }
        })
    )
}

export function removeMockPreview(id: string): void {
    mockPreviewsStore.update((all) => all.filter((preview) => preview.id !== id))
}

// ── events ───────────────────────────────────────────────────────────────────

export type PreviewEventKind =
    | 'opened'
    | 'building'
    | 'domain'
    | 'live'
    | 'failed'
    | 'extended'
    | 'redeployed'
    | 'promoted'
    | 'comment'

export interface PreviewEvent {
    id: string
    kind: PreviewEventKind
    at: string
    title: string
    detail?: string
    actor: string
}

type NewEvent = Omit<PreviewEvent, 'id' | 'at'> & { at?: string }

export const eventsStore = createStore<Record<string, PreviewEvent[]>>(() => ({}))

export function recordEvent(id: string, event: NewEvent): void {
    const entry: PreviewEvent = {
        id: nextId('event'),
        at: event.at ?? new Date().toISOString(),
        kind: event.kind,
        title: event.title,
        actor: event.actor,
        ...(event.detail === undefined ? {} : { detail: event.detail }),
    }
    eventsStore.update((all) => ({ ...all, [id]: [...(all[id] ?? []), entry] }))
}

/** Every event of a preview, oldest first: the ones the platform would have written, then yours. */
export function previewEvents(
    row: PreviewRow,
    local: readonly PreviewEvent[],
    now: number,
    commentOnPullRequest: boolean
): PreviewEvent[] {
    const created = Date.parse(row.createdAt)
    const offsets = row.mocked
        ? { building: 400, domain: 1_800, live: BUILD_MS }
        : { building: 2_000, domain: 48_000, live: 94_000 }
    const stamp = (offset: number) => new Date(created + offset).toISOString()
    const events: PreviewEvent[] = []
    const add = (kind: PreviewEventKind, offset: number, title: string, actor: string, detail?: string) => {
        if (created + offset > now) return
        events.push({
            id: `${row.id}:${kind}`,
            kind,
            at: stamp(offset),
            title,
            actor,
            ...(detail === undefined ? {} : { detail }),
        })
    }
    if (!row.mocked) {
        add(
            'opened',
            0,
            row.prNumber === null ? 'Preview created' : `Pull request #${String(row.prNumber)} opened`,
            row.prNumber === null ? 'Deployer' : 'Webhook',
            row.branch === null ? undefined : `Branch ${row.branch}`
        )
    }
    add('building', offsets.building, 'Build started', 'Deployer', `Commit ${row.commit}`)
    if (row.status !== 'failed') add('domain', offsets.domain, 'Address issued', 'Deployer', row.host)
    if (row.status === 'failed') {
        add('failed', offsets.live, 'Build failed', 'Deployer', row.statusNote ?? 'The build did not finish')
    } else {
        add('live', offsets.live, 'Preview is live', 'Deployer', row.url)
        if (commentOnPullRequest && row.prNumber !== null) {
            add('comment', offsets.live + 1_500, `Commented on pull request #${String(row.prNumber)}`, 'Deployer', row.url)
        }
    }
    return [...events, ...local].sort((a, b) => a.at.localeCompare(b.at))
}

// ── rules ────────────────────────────────────────────────────────────────────

export type PreviewProtection = 'none' | 'password' | 'signin'

export interface PreviewRules {
    autoPullRequests: boolean
    autoBranches: boolean
    branchPatterns: string[]
    /** `null` means every service in the project. */
    serviceIds: string[] | null
    ttl: TtlOption
    destroyOnClose: boolean
    maxConcurrent: number
    urlPattern: string
    copyVariables: boolean
    overrides: { key: string; value: string }[]
    protection: PreviewProtection
    requireApproval: boolean
    commentOnPullRequest: boolean
}

export function defaultRules(): PreviewRules {
    return {
        autoPullRequests: true,
        autoBranches: false,
        branchPatterns: [],
        serviceIds: null,
        ttl: '24h',
        destroyOnClose: true,
        maxConcurrent: 5,
        urlPattern: DEFAULT_URL_PATTERN,
        copyVariables: true,
        overrides: [],
        protection: 'none',
        requireApproval: false,
        commentOnPullRequest: true,
    }
}

export const rulesStore = createStore<Record<string, PreviewRules>>(() => ({}))

export function getRules(projectId: string): PreviewRules {
    return rulesStore.get()[projectId] ?? defaultRules()
}

export function saveRules(projectId: string, rules: PreviewRules): PreviewRules {
    const saved: PreviewRules = {
        ...rules,
        branchPatterns: [...rules.branchPatterns],
        overrides: rules.overrides.map((row) => ({ ...row })),
        serviceIds: rules.serviceIds === null ? null : [...rules.serviceIds],
    }
    rulesStore.update((all) => ({ ...all, [projectId]: saved }))
    return saved
}

// ── variables ────────────────────────────────────────────────────────────────

const SECRET_KEY = /(PASSWORD|PASSWD|TOKEN|SECRET|KEY|CREDENTIAL|PRIVATE|DATABASE_URL)/i

export function isSecretKey(key: string): boolean {
    return SECRET_KEY.test(key)
}

function productionVariables(seed: string): Record<string, string> {
    return {
        NODE_ENV: 'production',
        PORT: '3000',
        LOG_LEVEL: 'info',
        DATABASE_URL: `postgres://app:${hexId(`${seed}:db`, 10)}@db.internal:5432/app`,
        SESSION_SECRET: hexId(`${seed}:session`, 32),
        STRIPE_API_KEY: `sk_live_${hexId(`${seed}:stripe`, 24)}`,
        NEXT_PUBLIC_API_URL: 'https://api.example.com',
    }
}

export interface PreviewVariableRow extends VariableDiffRow {
    secret: boolean
}

/** What the preview runs with: production (when copied), your overrides, and what the platform adds. */
export function previewVariables(
    row: PreviewRow,
    rules: PreviewRules,
    own: Readonly<Record<string, string>>
): PreviewVariableRow[] {
    const production = productionVariables(row.projectId + row.serviceName)
    const overrides: Record<string, string> = {
        ...overridesToRecord(rules.overrides),
        ...own,
        PREVIEW: 'true',
        PREVIEW_URL: row.url,
    }
    return diffVariables(production, overrides, rules.copyVariables).map((entry) => ({
        ...entry,
        secret: isSecretKey(entry.key),
    }))
}

// ── logs and resources ───────────────────────────────────────────────────────

/** The build output a preview has before it serves traffic. */
export function buildLogLines(row: PreviewRow): string[] {
    const branch = row.branch ?? 'main'
    const failed = row.status === 'failed'
    return [
        `Cloning branch ${branch} at ${row.commit}`,
        'Restoring build cache',
        'Installing dependencies',
        `Building ${row.serviceName}`,
        failed
            ? `error: ${row.statusNote ?? 'the build exited with code 1'}`
            : 'Build finished, pushing the image',
        ...(failed
            ? []
            : [
                  `Starting ${row.serviceName} with ${row.mocked ? 'the manual settings' : 'the preview rules'}`,
                  `Issuing the address ${row.host}`,
                  'Health check passed, routing traffic',
              ]),
    ]
}

export interface PreviewResources {
    cpu: number[]
    memory: number[]
    times: string[]
}

export function previewResources(id: string): PreviewResources {
    const points = 48
    return {
        cpu: series(`${id}:cpu`, points, { base: 14, swing: 7, jitter: 3, min: 1, max: 100 }),
        memory: series(`${id}:mem`, points, { base: 210, swing: 25, jitter: 6, min: 40, max: 512 }),
        times: timeline(points, 5 * 60_000),
    }
}
