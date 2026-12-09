import type {
    ComposeDiff,
    ComposeFieldChange,
    ComposePending,
    ComposeServiceChange,
    ComposeSnapshot,
    ComposeSnapshotService,
} from './compose-snapshot'

export type {
    ComposeDiff,
    ComposeFieldChange,
    ComposePending,
    ComposeServiceChange,
    ComposeSnapshot,
    ComposeSnapshotService,
} from './compose-snapshot'

/**
 * The compose review model, server-side and pure.
 *
 * This is the same canonical snapshot + diff the dashboard used to keep in
 * localStorage (`apps/dashboard/src/domains/topology/compose-source.ts`). The
 * fingerprint is FNV-1a over the canonical JSON, byte-for-byte the dashboard's
 * algorithm: the two sides must agree, because a dashboard read is what the
 * server is asked to review.
 *
 * A snapshot is normalised (sorted lists, only structural facts) so whitespace
 * or key order is not a change, while a new service, port, image, env variable,
 * volume, label, path, named volume or network is. A `${VAR}` is recorded AS
 * WRITTEN: resolving it again later would report a change the file did not
 * make.
 */

export interface ComposeSourceIdentity {
    provider: 'github'
    appId: string
    owner: string
    repo: string
    /** The branch the file is read at. Empty means the repository's default branch. */
    branch: string
    path: string
}

export interface ComposeReviewReadPlan {
    /** The fingerprint this snapshot hashes to. */
    readonly fingerprint: string
    readonly diff: ComposeDiff
    /** A newer file no reviewer accepted, or null when the baseline still matches. */
    readonly pending: ComposePending | null
}

export type ComposeReviewStatus = 'reviewed' | 'pending' | 'missing'

/** The row facts the status and the plan need, independent of Drizzle. */
export interface ComposeReviewRowFacts {
    readonly provider: string
    readonly appId: string
    readonly owner: string
    readonly repo: string
    readonly branch: string
    readonly path: string
    readonly fingerprint: string
    readonly reviewedFingerprint: string
    readonly serviceConfigHash: string
    readonly baselineSnapshot: ComposeSnapshot
    readonly pendingSnapshot: ComposeSnapshot | null
    readonly pendingDiff: ComposeDiff | null
    readonly pendingFingerprint: string | null
    readonly pendingAt: string | null
    readonly version: number
    readonly checkedAt: string | null
    readonly reviewedAt: string | null
    readonly reviewedBy: string | null
}

export function composeReviewStatus(
    row: ComposeReviewRowFacts | null
): ComposeReviewStatus {
    if (row === null) return 'missing'
    if (row.pendingFingerprint !== null) return 'pending'
    return row.fingerprint === row.reviewedFingerprint ? 'reviewed' : 'pending'
}

/**
 * A compose configuration is the builder plus the file it builds and the
 * profiles it activates. The hash binds a review to exactly that configuration;
 * the runtime gate recomputes it and refuses a mismatch.
 */
export function serviceComposeConfig(input: {
    builderId: string | null
    builderConfig: Record<string, unknown> | null | undefined
}): {
    builderId: string
    composeFile: string
    profiles: string[]
} {
    const config = input.builderConfig ?? {}
    const composeFile =
        typeof config.composeFile === 'string'
            ? config.composeFile.trim()
            : ''
    const rawProfiles = Array.isArray(config.profiles)
        ? config.profiles
        : Array.isArray(config.composeProfiles)
          ? config.composeProfiles
          : []
    const profiles = [
        ...new Set(
            rawProfiles.filter(
                (profile): profile is string => typeof profile === 'string'
            )
        ),
    ].sort()
    return {
        builderId: input.builderId ?? '',
        composeFile,
        profiles,
    }
}

export function serviceComposeConfigHash(input: {
    builderId: string | null
    builderConfig: Record<string, unknown> | null | undefined
}): string {
    return hashText(JSON.stringify(serviceComposeConfig(input)))
}

function sortedUnique(values: readonly string[]): string[] {
    return [...new Set(values.filter((value) => value !== ''))].sort()
}

function textOrNull(value: string | null | undefined): string | null {
    if (value === null || value === undefined) return null
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
}

/** Normalise a parsed compose service so only structural facts remain. */
export function snapshotService(service: {
    name: string
    image: string | null
    build: string | null
    command: string | null
    replicas: number | null
    ports: readonly number[]
    dependsOn: readonly string[]
    environment: Readonly<Record<string, string>>
    volumes: readonly string[]
    labels: Readonly<Record<string, string>>
    restart: string | null
    healthcheck: string | null
}): ComposeSnapshotService {
    return {
        name: service.name,
        image: textOrNull(service.image),
        build: textOrNull(service.build),
        command: textOrNull(service.command),
        replicas:
            service.replicas === null || !Number.isInteger(service.replicas)
                ? null
                : service.replicas,
        ports: [...new Set(service.ports)].sort((a, b) => a - b),
        dependsOn: [...new Set(service.dependsOn)].sort(),
        environment: sortedUnique(Object.keys(service.environment)),
        environmentHash: hashText(
            JSON.stringify(
                Object.entries(service.environment).sort(([a], [b]) =>
                    a.localeCompare(b)
                )
            )
        ),
        volumes: [...new Set(service.volumes)].sort(),
        labels: sortedUnique(Object.keys(service.labels)),
        restart: textOrNull(service.restart),
        healthcheck: textOrNull(service.healthcheck),
    }
}

export function snapshotOfCompose(
    path: string,
    services: readonly Parameters<typeof snapshotService>[0][],
    namedVolumes: readonly string[] = [],
    networks: readonly string[] = []
): ComposeSnapshot {
    return {
        path,
        services: services
            .map(snapshotService)
            .sort((a, b) => a.name.localeCompare(b.name)),
        namedVolumes: sortedUnique(namedVolumes),
        networks: sortedUnique(networks),
    }
}

const FNV_OFFSET = 0x811c9dc5
const FNV_PRIME = 0x01000193

/** A short, deterministic fingerprint. FNV-1a is enough: this is a change marker, not a signature. */
export function hashText(text: string): string {
    let hash = FNV_OFFSET
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index)
        hash = Math.imul(hash, FNV_PRIME)
    }
    return (hash >>> 0).toString(16).padStart(8, '0')
}

export function fingerprintOf(snapshot: ComposeSnapshot): string {
    return hashText(JSON.stringify(snapshot))
}

function listWords(values: readonly string[]): string {
    return values.length === 0 ? 'nothing' : values.join(', ')
}

function sameList<T>(before: readonly T[], after: readonly T[]): boolean {
    return (
        before.length === after.length &&
        before.every((value, index) => value === after[index])
    )
}

export function sameComposeSource(
    before: Pick<
        ComposeReviewRowFacts | ComposeSourceIdentity,
        'provider' | 'appId' | 'owner' | 'repo' | 'branch' | 'path'
    >,
    after: ComposeSourceIdentity
): boolean {
    return (
        before.provider === after.provider &&
        before.appId === after.appId &&
        before.owner === after.owner &&
        before.repo === after.repo &&
        before.branch === after.branch &&
        before.path === after.path
    )
}

export function diffCompose(
    before: ComposeSnapshot,
    after: ComposeSnapshot,
    options: { sourceChanged?: boolean } = {}
): ComposeDiff {
    const byName = (snapshot: ComposeSnapshot) =>
        new Map(snapshot.services.map((service) => [service.name, service]))
    const old = byName(before)
    const next = byName(after)
    const added = [...next.keys()].filter((name) => !old.has(name)).sort()
    const removed = [...old.keys()].filter((name) => !next.has(name)).sort()
    const changed: ComposeServiceChange[] = []
    for (const [name, current] of [...next.entries()].sort(([a], [b]) =>
        a.localeCompare(b)
    )) {
        const previous = old.get(name)
        if (previous === undefined) continue
        const fields: ComposeFieldChange[] = []
        const compare = (
            field: string,
            one: string | null,
            two: string | null
        ) => {
            if (one !== two) fields.push({ field, before: one, after: two })
        }
        compare('image', previous.image, current.image)
        compare('build', previous.build, current.build)
        compare('command', previous.command, current.command)
        compare(
            'replicas',
            previous.replicas === null ? null : String(previous.replicas),
            current.replicas === null ? null : String(current.replicas)
        )
        compare('restart', previous.restart, current.restart)
        compare('healthcheck', previous.healthcheck, current.healthcheck)
        if (!sameList(previous.ports, current.ports))
            fields.push({
                field: 'ports',
                before: listWords(previous.ports.map(String)),
                after: listWords(current.ports.map(String)),
            })
        if (!sameList(previous.dependsOn, current.dependsOn))
            fields.push({
                field: 'depends on',
                before: listWords(previous.dependsOn),
                after: listWords(current.dependsOn),
            })
        if (!sameList(previous.environment, current.environment))
            fields.push({
                field: 'environment',
                before: listWords(previous.environment),
                after: listWords(current.environment),
            })
        else if (previous.environmentHash !== current.environmentHash)
            fields.push({
                field: 'environment values',
                before: 'as reviewed',
                after: 'changed',
            })
        if (!sameList(previous.volumes, current.volumes))
            fields.push({
                field: 'volumes',
                before: listWords(previous.volumes),
                after: listWords(current.volumes),
            })
        if (!sameList(previous.labels, current.labels))
            fields.push({
                field: 'labels',
                before: listWords(previous.labels),
                after: listWords(current.labels),
            })
        if (fields.length > 0) changed.push({ name, fields })
    }
    const pathChanged = before.path !== after.path
    const volumesChanged = !sameList(before.namedVolumes, after.namedVolumes)
    const networksChanged = !sameList(before.networks, after.networks)
    const sourceChanged = options.sourceChanged ?? false
    return {
        pathChanged,
        volumesChanged,
        networksChanged,
        sourceChanged,
        added,
        removed,
        changed,
        hasChanges:
            sourceChanged ||
            pathChanged ||
            volumesChanged ||
            networksChanged ||
            added.length > 0 ||
            removed.length > 0 ||
            changed.length > 0,
    }
}

/** The change, in the words the review sheet shows. Empty when nothing moved. */
export function describeComposeDiff(diff: ComposeDiff): string[] {
    const lines: string[] = []
    if (diff.sourceChanged) lines.push('The repository or branch changed.')
    if (diff.pathChanged) lines.push('The compose file path moved.')
    if (diff.volumesChanged) lines.push('The named volumes changed.')
    if (diff.networksChanged) lines.push('The networks changed.')
    if (diff.added.length > 0)
        lines.push(
            `New compose ${diff.added.length === 1 ? 'service' : 'services'}: ${diff.added.join(', ')}.`
        )
    if (diff.removed.length > 0)
        lines.push(`Removed from the file: ${diff.removed.join(', ')}.`)
    for (const service of diff.changed) {
        const fields = service.fields
            .map(
                (field) =>
                    `${field.field} (${field.before ?? 'none'} → ${field.after ?? 'none'})`
            )
            .join('; ')
        lines.push(`${service.name}: ${fields}.`)
    }
    return lines
}

/**
 * The block plan, pure: what a fresh read would record.
 *
 * The reviewed baseline never moves here. A difference becomes a pending plan;
 * only an accept (`applyBaseline`) makes it the new truth. A reverted file (the
 * new fingerprint equals the reviewed one) clears the pending plan.
 */
export function planComposeCheck(input: {
    readonly baseline: ComposeSnapshot
    readonly reviewedFingerprint: string
    readonly snapshot: ComposeSnapshot
    readonly sourceChanged: boolean
    readonly at: string
}): ComposeReviewReadPlan {
    const fingerprint = fingerprintOf(input.snapshot)
    const diff = diffCompose(input.baseline, input.snapshot, {
        sourceChanged: input.sourceChanged,
    })
    const pending =
        diff.hasChanges &&
        (fingerprint !== input.reviewedFingerprint || input.sourceChanged)
            ? {
                  snapshot: input.snapshot,
                  diff,
                  fingerprint,
                  at: input.at,
              }
            : null
    return { fingerprint, diff, pending }
}
