import type {
    DiagnosticBundle,
    DiagnosticBundleSummary,
    DiagnosticSectionId,
    DiagnosticSectionSummary,
} from '@deployer/bff-contracts/modules/diagnostics'

/**
 * The diagnostics screen's pure view model.
 *
 * Everything here is derived from ONE collected bundle and nothing else: no
 * live read, no second source for the same fact. A section that was not
 * collected stays an explicit unknown — the triage never invents a down
 * service, a repeated error or a recent change the bundle does not carry.
 */

/** Shown first in the triage panel, word for word. */
export const DIAGNOSTIC_TRIAGE_DISCLAIMER =
    'Derived from this bundle — a starting point for triage, not a diagnosis.'

/**
 * Where a suggestion sends the operator. Verified against `@/routes`:
 * `Logs()` is `/logs`; there is no `/deployments` route — the deployments
 * screen is `Releases()` at `/releases`; this screen is
 * `/settings/diagnostics`.
 */
export const DIAGNOSTIC_LOGS_HREF = '/logs'
export const DIAGNOSTIC_DEPLOYMENTS_HREF = '/releases'
export const DIAGNOSTIC_SETTINGS_HREF = '/settings/diagnostics'

export interface DiagnosticDownService {
    name: string
    required: boolean
    reason: string | null
    latencyMs: number | null
}

export interface DiagnosticRecentChange {
    kind: 'deployment' | 'activity'
    at: string
    label: string
    detail: string | null
}

export interface DiagnosticRepeatedError {
    fingerprint: string
    serviceName: string | null
    count: number
    firstAt: string
    lastAt: string
    example: string
}

export interface DiagnosticTriageSuggestion {
    title: string
    detail: string
    href: string
}

export interface DiagnosticTriageUnknown {
    section: string
    reason: string | null
    message: string
}

export interface DiagnosticTriage {
    disclaimer: string
    generatedFrom: {
        supportReference: string
        createdAt: string
    }
    downServices: DiagnosticDownService[]
    recentChanges: DiagnosticRecentChange[]
    repeatedErrors: DiagnosticRepeatedError[]
    suggestions: DiagnosticTriageSuggestion[]
    unknowns: DiagnosticTriageUnknown[]
}

// ── Labels ───────────────────────────────────────────────────────────────────

const SECTION_LABELS: Partial<Record<DiagnosticSectionId, string>> = {
    versions: 'Versions',
    inventory: 'Inventory',
    'recent-errors': 'Recent errors',
    health: 'Health',
    config: 'Config',
    deployments: 'Deployments',
    activity: 'Activity',
}

/** A section id as words; an id the map does not know is humanised, not hidden. */
export function sectionLabel(id: DiagnosticSectionId | string): string {
    const known = SECTION_LABELS[id as DiagnosticSectionId]
    if (known !== undefined) return known
    const words = id
        .replace(/[-_]+/g, ' ')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .trim()
        .toLowerCase()
    return words === '' ? id : words.charAt(0).toUpperCase() + words.slice(1)
}

/** `Collected` / `Skipped` / `Unavailable`; an unknown status keeps its own word. */
export function sectionStatusLabel(status: string): string {
    if (status === 'collected') return 'Collected'
    if (status === 'skipped') return 'Skipped'
    if (status === 'unavailable') return 'Unavailable'
    return status
}

export interface SectionStatusMark {
    tone: 'live' | 'motion' | 'fault' | 'idle'
    word: string
}

/** The sections table's status chip: collected is done, skipped was not asked, unavailable failed. */
export function sectionStatusMark(status: string): SectionStatusMark {
    if (status === 'collected') return { tone: 'live', word: 'Collected' }
    if (status === 'skipped') return { tone: 'motion', word: 'Skipped' }
    if (status === 'unavailable') return { tone: 'fault', word: 'Unavailable' }
    return { tone: 'idle', word: sectionStatusLabel(status) }
}

/** The reference an operator quotes to support, as a labelled sentence. */
export function supportReferenceLabel(supportReference: string): string {
    return `Support reference ${supportReference}`
}

/** A bundle's one-line title for panels and dialogs. */
export function diagnosticBundleTitle(
    summary: Pick<DiagnosticBundleSummary, 'supportReference'>
): string {
    return `Diagnostics bundle ${summary.supportReference}`
}

export interface DiagnosticSectionCounts {
    total: number
    collected: number
    skipped: number
    unavailable: number
    entries: number
    byteSize: number
}

/** How much of a bundle was actually collected, from its section summaries. */
export function summarizeSections(
    sections: readonly DiagnosticSectionSummary[]
): DiagnosticSectionCounts {
    const counts: DiagnosticSectionCounts = {
        total: sections.length,
        collected: 0,
        skipped: 0,
        unavailable: 0,
        entries: 0,
        byteSize: 0,
    }
    for (const section of sections) {
        if (section.status === 'collected') counts.collected += 1
        else if (section.status === 'skipped') counts.skipped += 1
        else if (section.status === 'unavailable') counts.unavailable += 1
        counts.entries += section.entries
        counts.byteSize += section.byteSize
    }
    return counts
}

/** `7/7` — collected sections over the sections the bundle lists. */
export function sectionCollectionLabel(
    sections: readonly DiagnosticSectionSummary[]
): string {
    const counts = summarizeSections(sections)
    return `${String(counts.collected)}/${String(counts.total)}`
}

/** The archive facts the manifest itself states; nothing is summed or guessed. */
export function manifestFacts(bundle: DiagnosticBundle): {
    schemaVersion: number
    totalBytes: number
    fileCount: number
} {
    return {
        schemaVersion: bundle.manifest.schemaVersion,
        totalBytes: bundle.manifest.totalBytes,
        fileCount: bundle.manifest.files.length,
    }
}

// ── Bundle / upload status words ─────────────────────────────────────────────

/** `Ready` / `Failed` for the history table; a failed bundle has no archive. */
export function diagnosticBundleStatusMark(
    status: DiagnosticBundleSummary['status'] | string
): SectionStatusMark {
    if (status === 'ready') return { tone: 'live', word: 'Ready' }
    if (status === 'failed') return { tone: 'fault', word: 'Failed' }
    return { tone: 'idle', word: String(status) }
}

/** An upload destination as words; `none` means no attempt has been made. */
export function uploadDestinationLabel(destination: string): string {
    if (destination === 's3') return 'S3'
    if (destination === 'webhook') return 'Webhook'
    if (destination === 'none') return 'Not sent'
    return destination
}

/**
 * An upload status as words. `not_configured` is deliberately not a failure
 * and not a success: no destination was configured, so nothing was sent.
 */
export function uploadStatusMark(status: string): SectionStatusMark {
    if (status === 'uploaded') return { tone: 'live', word: 'Uploaded' }
    if (status === 'failed') return { tone: 'fault', word: 'Failed' }
    if (status === 'not_configured' || status === 'not-configured') {
        return { tone: 'motion', word: 'Not configured' }
    }
    if (status === 'not_attempted') return { tone: 'idle', word: 'Not sent' }
    return { tone: 'idle', word: status }
}

/**
 * One honest sentence about an upload attempt, from its stored state. A
 * non-`uploaded` status never reads as sent; the attempt's own detail wins
 * when the server recorded one.
 */
export function uploadStateSentence(upload: {
    readonly destination: string
    readonly status: string
    readonly detail: string | null
}): string {
    const word = uploadStatusMark(upload.status).word
    if (upload.detail !== null && upload.detail.trim() !== '') {
        return `${word}: ${upload.detail}`
    }
    if (upload.status === 'uploaded') {
        return `Uploaded to ${uploadDestinationLabel(upload.destination)}.`
    }
    if (upload.status === 'not_configured') {
        return 'Not configured: no destination is configured for diagnostics uploads, so nothing was sent.'
    }
    if (upload.status === 'failed') {
        return 'The upload failed; the bundle is still stored on this platform.'
    }
    return 'This bundle has not been sent anywhere yet.'
}

/**
 * The sentence shown after an upload attempt returns. The result's own
 * detail is the attempt's last word; a `not_configured` attempt is reported
 * as not sent, never dressed up as a success.
 */
export function uploadResultSentence(result: {
    readonly destination: string
    readonly status: string
    readonly detail: string | null
}): string {
    return uploadStateSentence(result)
}

// ── Triage ───────────────────────────────────────────────────────────────────

const HEALTH_UNKNOWN_MESSAGE =
    'Health was not collected — which services are down is unknown from this bundle.'
const RECENT_ERRORS_UNKNOWN_MESSAGE =
    'Recent errors were not collected — repeated errors are unknown from this bundle.'

const TIMESTAMP_PATTERN =
    /\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:z|[+-]\d{2}:?\d{2})?/gi
const UUID_PATTERN =
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
const LONG_HEX_PATTERN = /[0-9a-f]{16,}/gi
const NUMBER_PATTERN = /\d+/g
const WHITESPACE_PATTERN = /\s+/g

/**
 * An error message with the volatile parts replaced by `#`: timestamps,
 * uuids, long hex ids and numbers. Two failures of the same kind then share
 * a fingerprint even though every occurrence names a different id.
 */
export function normalizeErrorMessage(message: string): string {
    return message
        .toLowerCase()
        .replace(TIMESTAMP_PATTERN, '#')
        .replace(UUID_PATTERN, '#')
        .replace(LONG_HEX_PATTERN, '#')
        .replace(NUMBER_PATTERN, '#')
        .replace(WHITESPACE_PATTERN, ' ')
        .trim()
}

function sectionFor(
    bundle: DiagnosticBundle,
    id: DiagnosticSectionId
): DiagnosticSectionSummary | undefined {
    return bundle.sections.find((section) => section.id === id)
}

/** Whether a section both says it was collected and carries its data. */
function sectionCollected(
    bundle: DiagnosticBundle,
    id: DiagnosticSectionId,
    hasData: boolean
): boolean {
    const section = sectionFor(bundle, id)
    if (!hasData) return false
    return section === undefined || section.status === 'collected'
}

interface ErrorGroup {
    fingerprint: string
    serviceName: string | null
    count: number
    firstAt: string
    lastAt: string
    example: string
    exampleAt: string
}

function repeatedErrors(bundle: DiagnosticBundle): DiagnosticRepeatedError[] {
    if (bundle.recentErrors === null) return []
    const groups = new Map<string, ErrorGroup>()
    for (const error of bundle.recentErrors.errors) {
        const fingerprint = normalizeErrorMessage(error.message)
        const serviceKey = error.serviceId ?? error.serviceName ?? ''
        const key = `${serviceKey}|${fingerprint}`
        const group = groups.get(key)
        if (group === undefined) {
            groups.set(key, {
                fingerprint,
                serviceName: error.serviceName,
                count: 1,
                firstAt: error.occurredAt,
                lastAt: error.occurredAt,
                example: error.message,
                exampleAt: error.occurredAt,
            })
            continue
        }
        group.count += 1
        if (Date.parse(error.occurredAt) < Date.parse(group.firstAt)) {
            group.firstAt = error.occurredAt
        }
        if (Date.parse(error.occurredAt) >= Date.parse(group.lastAt)) {
            group.lastAt = error.occurredAt
            group.example = error.message
            group.exampleAt = error.occurredAt
        }
        if (group.serviceName === null && error.serviceName !== null) {
            group.serviceName = error.serviceName
        }
    }
    return [...groups.values()]
        .filter((group) => group.count >= 2)
        .sort((left, right) => {
            if (right.count !== left.count) return right.count - left.count
            return Date.parse(right.lastAt) - Date.parse(left.lastAt)
        })
        .map((group) => ({
            fingerprint: group.fingerprint,
            serviceName: group.serviceName,
            count: group.count,
            firstAt: group.firstAt,
            lastAt: group.lastAt,
            example: group.example,
        }))
}

function recentChanges(bundle: DiagnosticBundle): DiagnosticRecentChange[] {
    const changes: DiagnosticRecentChange[] = []
    if (bundle.deployments !== null) {
        for (const deployment of bundle.deployments.deployments) {
            const detailParts = [
                deployment.environment,
                deployment.serviceId,
            ].filter((part): part is string => part !== null && part !== '')
            changes.push({
                kind: 'deployment',
                at: deployment.createdAt,
                label: `Deployment ${deployment.status}`,
                detail:
                    detailParts.length === 0 ? null : detailParts.join(' · '),
            })
        }
    }
    if (bundle.activity !== null) {
        for (const event of bundle.activity.events) {
            const detailParts = [event.resourceType, event.resourceId].filter(
                (part): part is string => part !== null && part !== ''
            )
            changes.push({
                kind: 'activity',
                at: event.occurredAt,
                label: event.action,
                detail:
                    detailParts.length === 0 ? null : detailParts.join(' · '),
            })
        }
    }
    return changes
        .sort((left, right) => Date.parse(right.at) - Date.parse(left.at))
        .slice(0, 10)
}

function unknownMessageFor(section: DiagnosticSectionSummary): string {
    if (section.id === 'health') return HEALTH_UNKNOWN_MESSAGE
    if (section.id === 'recent-errors') return RECENT_ERRORS_UNKNOWN_MESSAGE
    return `${sectionLabel(section.id)} was not collected — its part of the picture is unknown from this bundle.`
}

/**
 * What this one bundle suggests an operator look at first.
 *
 * Derived only from the bundle: required services the health roll-up reported
 * down, deployments and activity near collection time, and error lines that
 * repeat. A section that was not collected becomes an unknown with its
 * recorded reason — never a guess at what it would have said. Every
 * suggestion names the screen that can act on it and says it was derived
 * here, so a stale bundle is never mistaken for live state.
 */
export function deriveTriage(bundle: DiagnosticBundle): DiagnosticTriage {
    const healthCollected = sectionCollected(
        bundle,
        'health',
        bundle.health !== null
    )
    const recentErrorsCollected = sectionCollected(
        bundle,
        'recent-errors',
        bundle.recentErrors !== null
    )

    const unknowns: DiagnosticTriageUnknown[] = []
    const seenUnknowns = new Set<string>()
    const pushUnknown = (unknown: DiagnosticTriageUnknown) => {
        if (seenUnknowns.has(unknown.section)) return
        seenUnknowns.add(unknown.section)
        unknowns.push(unknown)
    }
    for (const section of bundle.sections) {
        if (section.status === 'collected') continue
        pushUnknown({
            section: section.id,
            reason: section.reason,
            message: unknownMessageFor(section),
        })
    }
    if (!healthCollected) {
        pushUnknown({
            section: 'health',
            reason: sectionFor(bundle, 'health')?.reason ?? null,
            message: HEALTH_UNKNOWN_MESSAGE,
        })
    }
    if (!recentErrorsCollected) {
        pushUnknown({
            section: 'recent-errors',
            reason: sectionFor(bundle, 'recent-errors')?.reason ?? null,
            message: RECENT_ERRORS_UNKNOWN_MESSAGE,
        })
    }

    const downServices: DiagnosticDownService[] = []
    const optionalDown: DiagnosticDownService[] = []
    if (healthCollected && bundle.health !== null) {
        for (const service of bundle.health.services) {
            if (service.healthy) continue
            const entry: DiagnosticDownService = {
                name: service.name,
                required: service.required,
                reason: service.reason ?? null,
                latencyMs: service.latencyMs ?? null,
            }
            if (service.required) downServices.push(entry)
            else optionalDown.push(entry)
        }
    }

    const changes = recentChanges(bundle)
    const repeats = repeatedErrors(bundle)
    const hasFailedDeployment =
        bundle.deployments !== null &&
        bundle.deployments.deployments.some(
            (deployment) => deployment.status === 'failed'
        )

    const suggestions: DiagnosticTriageSuggestion[] = []
    if (downServices.length > 0) {
        suggestions.push({
            title: 'Check why the required services are down',
            detail: `Derived from this bundle: ${downServices
                .map((service) => service.name)
                .join(', ')} ${
                downServices.length === 1 ? 'was' : 'were'
            } reported down as a required service. Open the logs for the failing services.`,
            href: DIAGNOSTIC_LOGS_HREF,
        })
    }
    if (optionalDown.length > 0) {
        suggestions.push({
            title: 'An optional service is also reported down',
            detail: `Derived from this bundle: ${optionalDown
                .map((service) => service.name)
                .join(', ')} ${
                optionalDown.length === 1 ? 'was' : 'were'
            } reported down, but the health roll-up does not require ${
                optionalDown.length === 1 ? 'it' : 'them'
            } for the platform verdict. Open the logs if it matters.`,
            href: DIAGNOSTIC_LOGS_HREF,
        })
    }
    if (hasFailedDeployment) {
        suggestions.push({
            title: 'Review the failed deployment',
            detail: 'Derived from this bundle: a deployment in the recent window failed. Open the deployments screen to see which service and environment it was.',
            href: DIAGNOSTIC_DEPLOYMENTS_HREF,
        })
    }
    const topRepeat = repeats[0]
    if (topRepeat !== undefined) {
        const top = topRepeat
        suggestions.push({
            title: 'Investigate the repeated error',
            detail: `Derived from this bundle: “${top.example}” occurred ${String(
                top.count
            )} times${
                top.serviceName === null ? '' : ` for ${top.serviceName}`
            }. Open the logs to see the full lines around it.`,
            href: DIAGNOSTIC_LOGS_HREF,
        })
    }
    if (unknowns.length > 0) {
        suggestions.push({
            title: 'Re-collect the bundle for a fuller picture',
            detail: 'Derived from this bundle: part of it was not collected, so the triage above is incomplete. Collect a fresh bundle, then triage that.',
            href: DIAGNOSTIC_SETTINGS_HREF,
        })
    }
    if (suggestions.length === 0) {
        suggestions.push({
            title: 'Nothing in this bundle needs action — re-check live health',
            detail: 'Derived from this bundle: no required service was reported down, no deployment failed and no error repeated. Re-check live health before closing the incident, because this bundle is a snapshot.',
            href: DIAGNOSTIC_SETTINGS_HREF,
        })
    }

    return {
        disclaimer: DIAGNOSTIC_TRIAGE_DISCLAIMER,
        generatedFrom: {
            supportReference: bundle.supportReference,
            createdAt: bundle.createdAt,
        },
        downServices,
        recentChanges: changes,
        repeatedErrors: repeats,
        suggestions,
        unknowns,
    }
}

// ── Download ─────────────────────────────────────────────────────────────────

/** The archive bytes the download procedure returns, base64 inside JSON. */
export interface DiagnosticDownload {
    readonly filename: string
    readonly content: string
    readonly contentType: string
}

/**
 * Turn a downloaded base64 archive back into a file in the browser.
 * Client-only: without a document there is nowhere to save to, and the
 * helper quietly does nothing instead of throwing during a render.
 */
export function downloadDiagnosticArchive(download: DiagnosticDownload): void {
    if (typeof document === 'undefined') return
    const binary = atob(download.content)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index)
    }
    const blob = new Blob([bytes], { type: download.contentType })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = download.filename
    link.rel = 'noopener'
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => {
        URL.revokeObjectURL(url)
    }, 1000)
}
