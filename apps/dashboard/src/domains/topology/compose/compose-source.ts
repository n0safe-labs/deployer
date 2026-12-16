import type { ComposeService } from './compose'

/**
 * A service imported from a compose file remembers WHERE that file is and WHAT it
 * contained when a person last reviewed it.
 *
 * The point is the review gate: a compose file lives in a repository and other people
 * change it. When it changes, the platform must not silently deploy a topology that no
 * longer matches the file. It records a pending change, shows the structural difference,
 * and refuses to start a release until someone with release permission has read it and
 * decided what to update on the service.
 *
 * The snapshot is normalised (sorted, keys only where the structure matters) so a
 * whitespace or key-order edit is not a change, while a new service, a new port, a
 * changed image or a new environment variable is.
 *
 * A `${VAR}` is recorded AS WRITTEN, never resolved against the `.env` an import used: those
 * values are not stored with the source, and resolving them again later would report a change
 * the file did not make.
 */

export interface ComposeSnapshotService {
    name: string
    image: string | null
    build: string | null
    command: string | null
    replicas: number | null
    ports: number[]
    dependsOn: string[]
    environment: string[]
    /** Hashes of the values, so a changed secret is a change without storing it here. */
    environmentHash: string
    volumes: string[]
    labels: string[]
    restart: string | null
    healthcheck: string | null
}

export interface ComposeSnapshot {
    path: string
    services: ComposeSnapshotService[]
    namedVolumes: string[]
    networks: string[]
}

export interface ComposeFieldChange {
    field: string
    before: string | null
    after: string | null
}

export interface ComposeServiceChange {
    name: string
    fields: ComposeFieldChange[]
}

export interface ComposeDiff {
    /** The repository, branch, connection or file path changed. */
    sourceChanged: boolean
    pathChanged: boolean
    volumesChanged: boolean
    networksChanged: boolean
    added: string[]
    removed: string[]
    changed: ComposeServiceChange[]
    hasChanges: boolean
}

export interface ComposePending {
    snapshot: ComposeSnapshot
    diff: ComposeDiff
    at: string
}

export interface ComposeSource {
    provider: 'github'
    appId: string
    /** The canonical unified connection id, when the repository was picked from one. */
    connectionId?: string
    owner: string
    repo: string
    /** The branch the file is read at. Empty means the repository's default branch. */
    branch: string
    path: string
    /** The baseline a reviewer accepted. */
    snapshot: ComposeSnapshot
    fingerprint: string
    reviewedFingerprint: string
    reviewedAt: string | null
    checkedAt: string | null
    /** A newer file the reviewer has not accepted yet. */
    pending: ComposePending | null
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
export function snapshotService(
    service: ComposeService
): ComposeSnapshotService {
    return {
        name: service.name,
        image: textOrNull(service.image),
        build: textOrNull(service.build),
        command: textOrNull(service.command),
        replicas:
            service.replicas === null || !Number.isInteger(service.replicas)
                ? null
                : service.replicas,
        ports: [...new Set(service.ports.map((port) => port.container))].sort(
            (a, b) => a - b
        ),
        dependsOn: [...new Set(service.dependsOn)].sort(),
        environment: sortedUnique(Object.keys(service.environment)),
        environmentHash: hashText(
            JSON.stringify(
                Object.entries(service.environment).sort(([a], [b]) =>
                    a.localeCompare(b)
                )
            )
        ),
        volumes: [
            ...new Set(
                service.volumes.map(
                    (volume) =>
                        `${volume.source}:${volume.target}${volume.readOnly ? ':ro' : ''}`
                )
            ),
        ].sort(),
        labels: sortedUnique(Object.keys(service.labels)),
        restart: textOrNull(service.restart),
        healthcheck: textOrNull(service.healthcheck),
    }
}

export function snapshotOfCompose(
    path: string,
    services: readonly ComposeService[],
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

export function diffCompose(
    before: ComposeSnapshot,
    after: ComposeSnapshot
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
    return {
        sourceChanged: false,
        pathChanged,
        volumesChanged,
        networksChanged,
        added,
        removed,
        changed,
        hasChanges:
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

/** Whether the recorded baseline and a freshly read file differ. */
export function composeChanged(
    source: ComposeSource,
    current: ComposeSnapshot
): { changed: boolean; diff: ComposeDiff; fingerprint: string } {
    const fingerprint = fingerprintOf(current)
    const diff = diffCompose(source.snapshot, current)
    return {
        changed: fingerprint !== source.fingerprint || diff.hasChanges,
        diff,
        fingerprint,
    }
}

/** A release must wait while a change exists that no reviewer has accepted. */
export function composeNeedsReview(source: ComposeSource | undefined): boolean {
    return source?.pending?.diff.hasChanges === true
}

/** The baseline a new import starts from: nothing has been reviewed yet, the first import is the review. */
export function composeSourceFrom(input: {
    appId: string
    connectionId?: string
    owner: string
    repo: string
    branch: string
    snapshot: ComposeSnapshot
    at: string
}): ComposeSource {
    const fingerprint = fingerprintOf(input.snapshot)
    return {
        provider: 'github',
        appId: input.appId,
        ...(input.connectionId === undefined
            ? {}
            : { connectionId: input.connectionId }),
        owner: input.owner,
        repo: input.repo,
        branch: input.branch,
        path: input.snapshot.path,
        snapshot: input.snapshot,
        fingerprint,
        reviewedFingerprint: fingerprint,
        reviewedAt: input.at,
        checkedAt: input.at,
        pending: null,
    }
}

/** Record a fresh read: the baseline stays, a difference becomes a pending review. */
export function recordComposeCheck(
    source: ComposeSource,
    current: ComposeSnapshot,
    at: string
): ComposeSource {
    const { diff, fingerprint } = composeChanged(source, current)
    return {
        ...source,
        checkedAt: at,
        path: current.path,
        pending:
            diff.hasChanges && fingerprint !== source.fingerprint
                ? { snapshot: current, diff, at }
                : null,
    }
}

/** The reviewer accepted the difference: it becomes the new baseline. */
export function acceptComposeCheck(
    source: ComposeSource,
    at: string
): ComposeSource {
    if (source.pending === null)
        return {
            ...source,
            reviewedAt: at,
            reviewedFingerprint: source.fingerprint,
        }
    const fingerprint = fingerprintOf(source.pending.snapshot)
    return {
        ...source,
        snapshot: source.pending.snapshot,
        path: source.pending.snapshot.path,
        fingerprint,
        reviewedFingerprint: fingerprint,
        reviewedAt: at,
        checkedAt: at,
        pending: null,
    }
}

/** "acme/api", "main", "deploy/compose.yml" as one readable line. */
export function describeComposeSource(source: ComposeSource): string {
    const where = `${source.owner}/${source.repo}`
    const branch =
        source.branch.trim() === ''
            ? 'the default branch'
            : source.branch.trim()
    return `${source.path} on ${where} at ${branch}`
}
