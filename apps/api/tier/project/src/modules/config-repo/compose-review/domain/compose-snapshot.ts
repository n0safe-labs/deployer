/**
 * The normalised compose snapshot and its diff.
 *
 * These are the dashboard's `ComposeSnapshot`, `ComposeDiff` and friends
 * (`apps/dashboard/src/domains/topology/compose-source.ts`), moved server-side
 * unchanged: the screen and the gate must describe the same file the same way.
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
    fingerprint: string
    at: string
}
