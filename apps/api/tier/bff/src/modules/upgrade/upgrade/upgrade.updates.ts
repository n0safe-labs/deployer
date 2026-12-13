import z from 'zod/v4'

import type {
    UpgradeChannel,
    UpgradeChannelState,
    UpgradeRelease,
    UpgradeUpdateSource,
    UpgradeUpdates,
} from '@deployer/bff-contracts'

/**
 * The update check's document reader and reduction.
 *
 * ── WHAT THE SOURCE IS ─────────────────────────────────────────────────────
 * The release tooling publishes a signed channel index per channel. The BFF
 * reads the documents named by `DEPLOYER_RELEASE_CHANNEL_INDEX_URLS` (comma
 * separated), or the single `DEPLOYER_RELEASE_MANIFEST_URL` when that list is
 * unset. A document is a channel index or one release manifest; both are
 * accepted because operators already point the CLI at either.
 *
 * ── WHAT THIS DOES NOT DO ──────────────────────────────────────────────────
 * It does not verify the Ed25519 signature and it does not resolve images. The
 * update check is an advisory; the CLI's release resolver verifies the signed
 * manifest and digest-pins every image before an upgrade. The returned warnings
 * say so, so the console cannot present this read as a verified upgrade.
 *
 * ── WHY UNKNOWN IS NOT "UP TO DATE" ────────────────────────────────────────
 * A missing running version, an unreadable document and a channel with no
 * source are all reported as unknown: `updateAvailable` stays false, but the
 * channel carries a detail and the response carries a warning. Nothing invents
 * a zero or a latest version.
 */

const noteTextSchema = z.union([z.string().min(1), z.array(z.string())])

const noteSchema = z.object({
    version: z.string().min(1),
    publishedAt: z.string().min(1).optional(),
    /** A producer may write one paragraph or a list; both are notes. */
    notes: noteTextSchema.optional(),
    summary: z.string().min(1).optional(),
})

const channelIndexSchema = z.object({
    channel: z.string().min(1),
    releases: z.array(
        noteSchema.extend({
            yanked: z.boolean().optional(),
        })
    ),
})

const manifestSchema = z.object({
    release: noteSchema.extend({
        channel: z.string().min(1).optional(),
        createdAt: z.string().min(1).optional(),
        /**
         * The schema a release was built against. `global` is the latest
         * migration folder name; the preflight compares it with the database's
         * applied journal. Older documents may omit it, which stays unknown.
         */
        schema: z
            .object({
                global: z.string().min(1),
            })
            .optional(),
    }),
})

type NoteDocument = z.output<typeof noteSchema>

export type UpgradeSourceDocument = {
    readonly url: string
    readonly text: string
}

export type UpgradeSourceFailure = {
    readonly url: string
    readonly reason: string
}

/** One release as the preflight needs it: a version and the schema it carries. */
export type UpgradeTargetRelease = {
    readonly version: string
    readonly channel: UpgradeChannel
    /** `release.schema.global`, when the document is a manifest that names it. */
    readonly schemaGlobal: string | null
    readonly url: string
}

export type BuildUpgradeUpdatesInput = {
    readonly currentVersion: string | null
    readonly documents: readonly UpgradeSourceDocument[]
    readonly failures: readonly UpgradeSourceFailure[]
    readonly sourceUrls: readonly string[]
    readonly checkedAt: string
}

type ParsedDocument = {
    readonly kind: 'channel-index' | 'manifest'
    readonly channel: UpgradeChannel | null
    readonly rawChannel: string
    readonly releases: readonly UpgradeRelease[]
    /** Only a release manifest names the schema; a channel index does not. */
    readonly schemaGlobal: string | null
}

type Semver = {
    readonly major: number
    readonly minor: number
    readonly patch: number
    readonly prerelease: readonly (string | number)[]
}

const SEMVER =
    /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

function parseSemver(value: string): Semver | null {
    const match = SEMVER.exec(value.trim())
    if (match === null) return null
    const [, major, minor, patch, prerelease] = match
    if (major === undefined || minor === undefined || patch === undefined) {
        return null
    }
    return {
        major: Number(major),
        minor: Number(minor),
        patch: Number(patch),
        prerelease:
            prerelease === undefined
                ? []
                : prerelease
                      .split('.')
                      .map((part) =>
                          /^\d+$/.test(part) ? Number(part) : part
                      ),
    }
}

/** Semver precedence, with a stable string fallback for a non-semver version. */
export function compareUpgradeVersions(left: string, right: string): number {
    const a = parseSemver(left)
    const b = parseSemver(right)
    if (a === null || b === null) return left.localeCompare(right)

    for (const key of ['major', 'minor', 'patch'] as const) {
        if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1
    }
    // A release without a prerelease is newer than any prerelease of the same
    // version. Otherwise identifiers compare left to right: numeric below
    // alphanumeric, and a shorter set is older when every entry matches.
    if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0
    if (a.prerelease.length === 0) return 1
    if (b.prerelease.length === 0) return -1
    for (let index = 0; index < a.prerelease.length; index += 1) {
        const leftPart = a.prerelease[index]
        const rightPart = b.prerelease[index]
        if (leftPart === undefined) return -1
        if (rightPart === undefined) return 1
        if (leftPart === rightPart) continue
        if (typeof leftPart === 'number' && typeof rightPart === 'number') {
            return leftPart < rightPart ? -1 : 1
        }
        if (typeof leftPart === 'number') return -1
        if (typeof rightPart === 'number') return 1
        return leftPart < rightPart ? -1 : 1
    }
    return a.prerelease.length === b.prerelease.length
        ? 0
        : a.prerelease.length < b.prerelease.length
          ? -1
          : 1
}

/**
 * `canary` is the product name for the release tooling's `next` channel; the
 * legacy `beta` spelling is accepted for documents written before the rename.
 */
export function upgradeChannelOfRelease(
    channel: string
): UpgradeChannel | null {
    switch (channel) {
        case 'stable':
            return 'stable'
        case 'canary':
        case 'beta':
        case 'next':
            return 'canary'
        default:
            return null
    }
}

function notesOf(note: NoteDocument): string[] {
    if (typeof note.notes === 'string') {
        return note.notes.length > 0 ? [note.notes] : []
    }
    if (note.notes !== undefined && note.notes.length > 0) {
        return note.notes
    }
    if (note.summary !== undefined && note.summary.length > 0) {
        return [note.summary]
    }
    return []
}

function releaseOf(
    note: NoteDocument,
    channel: UpgradeChannel,
    publishedAt: string | null
): UpgradeRelease {
    return {
        version: note.version,
        channel,
        publishedAt,
        notes: notesOf(note),
    }
}

/**
 * One document, reduced to its channel and releases. A malformed document is
 * `null`; the caller names the URL, never a guessed channel.
 */
export function parseUpgradeDocument(text: string): ParsedDocument | null {
    let document: unknown
    try {
        document = JSON.parse(text)
    } catch {
        return null
    }

    const index = channelIndexSchema.safeParse(document)
    if (index.success) {
        const channel = upgradeChannelOfRelease(index.data.channel)
        const releases = index.data.releases
            .filter((release) => release.yanked !== true)
            .map((release) =>
                releaseOf(
                    release,
                    channel ?? 'stable',
                    release.publishedAt ?? null
                )
            )
        return {
            kind: 'channel-index',
            channel,
            rawChannel: index.data.channel,
            releases,
            schemaGlobal: null,
        }
    }

    const manifest = manifestSchema.safeParse(document)
    if (!manifest.success) return null
    const rawChannel = manifest.data.release.channel
    if (rawChannel === undefined) return null
    const channel = upgradeChannelOfRelease(rawChannel)
    return {
        kind: 'manifest',
        channel,
        rawChannel,
        releases: [
            releaseOf(
                manifest.data.release,
                channel ?? 'stable',
                manifest.data.release.createdAt ??
                    manifest.data.release.publishedAt ??
                    null
            ),
        ],
        schemaGlobal: manifest.data.release.schema?.global ?? null,
    }
}

/**
 * The release a preflight is about: the requested version on the channel, or
 * the newest one the channel names. A manifest's `release.schema.global` is
 * carried along because it is the only document that states which migrations
 * the target expects; a channel index cannot, so the answer stays `null`.
 *
 * A manifest wins over a channel index that names the same version: only the
 * manifest can answer the schema question.
 */
export function findUpgradeTargetRelease(
    documents: readonly UpgradeSourceDocument[],
    channel: UpgradeChannel,
    targetVersion: string | null
): UpgradeTargetRelease | null {
    const candidates: UpgradeTargetRelease[] = []
    for (const document of documents) {
        const parsed = parseUpgradeDocument(document.text)
        if (parsed?.channel !== channel) continue
        for (const release of parsed.releases) {
            candidates.push({
                version: release.version,
                channel,
                schemaGlobal: parsed.schemaGlobal,
                url: document.url,
            })
        }
    }
    if (candidates.length === 0) return null

    if (targetVersion !== null) {
        const exact = candidates.filter(
            (candidate) => candidate.version === targetVersion
        )
        return (
            exact.find((candidate) => candidate.schemaGlobal !== null) ??
            exact[0] ??
            null
        )
    }

    const newest = [...candidates].sort((left, right) =>
        compareUpgradeVersions(right.version, left.version)
    )[0]
    if (newest === undefined) return null
    return (
        candidates.find(
            (candidate) =>
                candidate.version === newest.version &&
                candidate.schemaGlobal !== null
        ) ?? newest
    )
}

function documentSource(
    parsed: readonly ParsedDocument[],
    failures: readonly UpgradeSourceFailure[],
    configured: boolean
): UpgradeUpdateSource {
    if (!configured) return 'unconfigured'
    if (parsed.some((entry) => entry.kind === 'channel-index')) {
        return 'channel-index'
    }
    if (parsed.length > 0) return 'manifest'
    return failures.length > 0 ? 'unreachable' : 'invalid'
}

function channelState(
    channel: UpgradeChannel,
    releases: readonly UpgradeRelease[],
    currentVersion: string | null,
    hasSource: boolean
): UpgradeChannelState {
    const sorted = [...releases].sort((left, right) =>
        compareUpgradeVersions(right.version, left.version)
    )
    const latest = sorted[0] ?? null
    const changelog =
        currentVersion === null
            ? sorted.slice(0, 5)
            : sorted
                  .filter(
                      (release) =>
                          compareUpgradeVersions(
                              release.version,
                              currentVersion
                          ) > 0
                  )
                  .slice(0, 5)
    return {
        channel,
        latest,
        changelog,
        updateAvailable:
            currentVersion !== null &&
            latest !== null &&
            compareUpgradeVersions(latest.version, currentVersion) > 0,
        detail:
            latest !== null
                ? null
                : hasSource
                  ? `The ${channel} release document carries no releases.`
                  : `No ${channel} release document is configured.`,
    }
}

export function buildUpgradeUpdates(
    input: BuildUpgradeUpdatesInput
): UpgradeUpdates {
    const warnings: string[] = []
    const parsed: ParsedDocument[] = []
    const seenUrls = new Set<string>()

    for (const document of input.documents) {
        if (seenUrls.has(document.url)) continue
        seenUrls.add(document.url)
        const entry = parseUpgradeDocument(document.text)
        if (entry === null) {
            warnings.push(
                `The release document at ${document.url} is neither a channel index nor a release manifest.`
            )
            continue
        }
        if (entry.channel === null) {
            warnings.push(
                `The release document at ${document.url} declares channel '${entry.rawChannel}'; this screen offers stable and canary only.`
            )
            continue
        }
        parsed.push(entry)
    }

    for (const failure of input.failures) {
        warnings.push(
            `The release document at ${failure.url} could not be read: ${failure.reason}.`
        )
    }

    if (input.sourceUrls.length === 0) {
        warnings.push(
            'No release channel is configured (`DEPLOYER_RELEASE_CHANNEL_INDEX_URLS` or `DEPLOYER_RELEASE_MANIFEST_URL`); the update check has nothing to read.'
        )
    } else if (input.documents.length > 0 || input.failures.length > 0) {
        warnings.push(
            'The update check reads release-channel documents for advisories only; `deployer upgrade` verifies the signed manifest before changing anything.'
        )
    }

    if (input.currentVersion === null) {
        warnings.push(
            'The orchestrator did not report the running version, so update availability is unknown.'
        )
    }

    const byChannel: Record<UpgradeChannel, UpgradeRelease[]> = {
        stable: [],
        canary: [],
    }
    for (const entry of parsed) {
        if (entry.channel === null) continue
        byChannel[entry.channel].push(...entry.releases)
    }

    for (const channel of ['stable', 'canary'] as const) {
        const releases = byChannel[channel]
        const configured = parsed.some((entry) => entry.channel === channel)
        if (!configured && parsed.length > 0) {
            warnings.push(
                `No ${channel} release document is configured; only the channels with a source have an answer.`
            )
        }
        const latest = [...releases].sort((left, right) =>
            compareUpgradeVersions(right.version, left.version)
        )[0]
        if (latest?.notes.length === 0) {
            warnings.push(
                `The ${channel} release ${latest.version} carries no changelog notes; only its version and publish date are known.`
            )
        }
    }

    return {
        currentVersion: input.currentVersion,
        channels: [
            channelState(
                'stable',
                byChannel.stable,
                input.currentVersion,
                parsed.some((entry) => entry.channel === 'stable')
            ),
            channelState(
                'canary',
                byChannel.canary,
                input.currentVersion,
                parsed.some((entry) => entry.channel === 'canary')
            ),
        ],
        source: documentSource(
            parsed,
            input.failures,
            input.sourceUrls.length > 0
        ),
        sourceUrls: [...input.sourceUrls],
        warnings,
        checkedAt: input.checkedAt,
    }
}
