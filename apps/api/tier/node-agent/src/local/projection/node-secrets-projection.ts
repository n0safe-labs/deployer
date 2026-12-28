import {
    closeSync,
    chmodSync,
    constants,
    fchmodSync,
    fsyncSync,
    lstatSync,
    mkdirSync,
    openSync,
    renameSync,
    unlinkSync,
    writeSync,
} from 'node:fs'
import { join } from 'node:path'

import { Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import type { MeshNodeConfig } from '@deployer/node-agent-contracts'
import {
    PROJECTION_APP_PURPOSES,
    PROJECTION_APP_ROLES,
    type ProjectionAppRole,
} from '@deployer/shared/core/modules/node-state/projection-app-roles'
import {
    derivePurposeKeys,
    LEGACY_V2_PURPOSE_NAMES,
    type PurposeKeyRing,
    type PurposeName,
    type RootSecretRing,
} from '@deployer/shared/core/modules/node-state/purpose-keys'

export const NODE_SECRETS_PROJECTION_VERSION = 2 as const
export const NODE_SECRETS_APP_PROJECTION_VERSION = 3 as const
export const NODE_SECRETS_FILE_NAME = 'node-secrets.json'
export const NODE_SECRETS_TMP_FILE_NAME = 'node-secrets.json.tmp'
export const NODE_SECRETS_APPS_DIR = 'apps'
export const NODE_SECRETS_DIRECTORY_MODE = 0o700
export const NODE_SECRETS_FILE_MODE = 0o600

/** The projection could not be written. The message names no path and no value: the file holds derived purpose keys, never the platform root. */
export class NodeSecretsProjectionWriteFailed extends domainError(
    'NodeSecretsProjectionWriteFailed',
    'dependency_missing'
)() {
    override publicMessage() {
        return 'The node secret projection could not be written'
    }
}

export type NodeSecretsProjectionPurposeRing = {
    current: string
    previous: { generation: number; key: string }[]
}

type LegacyV2PurposeName = (typeof LEGACY_V2_PURPOSE_NAMES)[number]

export type NodeSecretsProjectionPurposes = Record<
    LegacyV2PurposeName,
    NodeSecretsProjectionPurposeRing
>

export type NodeSecretsProjectionSwarmConfig = Omit<
    NonNullable<MeshNodeConfig['swarmConfig']>,
    'joinToken'
>

/** The non-secret node fields the projection carries: the public subset from the design, never `mesh` or any token. */
export type NodeSecretsProjectionNode = {
    nodeId: string
    strategy: MeshNodeConfig['strategy']
    setupState: MeshNodeConfig['setupState']
    deployerVersion: MeshNodeConfig['deployerVersion']
    upgradedAtVersion: MeshNodeConfig['upgradedAtVersion']
    meshUrlsSnapshot: string[]
    databaseProvisioning: MeshNodeConfig['databaseProvisioning']
    configuredAt: MeshNodeConfig['configuredAt']
    updatedAt: MeshNodeConfig['updatedAt']
    scanConfig: MeshNodeConfig['scanConfig']
    postSetupFlags: MeshNodeConfig['postSetupFlags']
    swarmConfig: NodeSecretsProjectionSwarmConfig | null
}

/** The legacy single-file combined projection carried for compatibility (five original purposes). */
export type NodeSecretsProjection = {
    v: typeof NODE_SECRETS_PROJECTION_VERSION
    generation: number
    writtenAt: string
    nodeId: string
    purposes: NodeSecretsProjectionPurposes | null
    databaseUrl: string | null
    node: NodeSecretsProjectionNode
}

/** Per-app v3 projection: only the purposes mapped to that app are present. */
export type NodeSecretsAppProjection = {
    v: typeof NODE_SECRETS_APP_PROJECTION_VERSION
    generation: number
    writtenAt: string
    nodeId: string
    app: ProjectionAppRole
    purposes: Partial<
        Record<PurposeName, NodeSecretsProjectionPurposeRing>
    >
    databaseUrl: string | null
    node: NodeSecretsProjectionNode
}

export type NodeSecretsProjectionWriteResult =
    | { readonly written: true; readonly projection: NodeSecretsProjection }
    | {
          readonly written: false
          readonly reason: 'no-record' | 'incomplete-record'
      }

const isSymlink = (path: string): boolean =>
    lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true

const ensureDirectory = (directory: string): void => {
    mkdirSync(directory, { recursive: true, mode: NODE_SECRETS_DIRECTORY_MODE })
    const stat = lstatSync(directory)
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error('The projection directory is not a real directory')
    }
    chmodSync(directory, NODE_SECRETS_DIRECTORY_MODE)
}

const fsyncDirectoryBestEffort = (directory: string): void => {
    let fd: number | undefined
    try {
        fd = openSync(directory, constants.O_RDONLY)
        fsyncSync(fd)
    } catch {
        // Directory fsync is a durability hint; the rename is already the atomic publish.
    } finally {
        if (fd !== undefined) {
            try {
                closeSync(fd)
            } catch {
                // The descriptor is already unusable; nothing left to close.
            }
        }
    }
}

const writeAtomic = (directory: string, content: string): void => {
    const finalPath = join(directory, NODE_SECRETS_FILE_NAME)
    const tmpPath = join(directory, NODE_SECRETS_TMP_FILE_NAME)
    let fd: number | undefined
    let pendingTmpPath: string | undefined
    try {
        ensureDirectory(directory)
        if (isSymlink(finalPath)) {
            throw new Error('The projection target is a symlink')
        }
        // Only touch the temporary path once the directory is known to be real; cleanup must never reach through a
        // symlinked directory.
        pendingTmpPath = tmpPath
        if (isSymlink(tmpPath)) {
            throw new Error('The projection temporary path is a symlink')
        }
        const noFollow = constants.O_NOFOLLOW
        fd = openSync(
            tmpPath,
            constants.O_WRONLY |
                constants.O_CREAT |
                constants.O_TRUNC |
                noFollow,
            NODE_SECRETS_FILE_MODE
        )
        // Set the owner-only mode on the descriptor before any secret bytes hit the disk.
        fchmodSync(fd, NODE_SECRETS_FILE_MODE)
        const bytes = Buffer.from(content, 'utf8')
        let offset = 0
        while (offset < bytes.length) {
            const written = writeSync(fd, bytes, offset, bytes.length - offset)
            if (written <= 0)
                throw new Error('The projection write made no progress')
            offset += written
        }
        fsyncSync(fd)
        closeSync(fd)
        fd = undefined
        renameSync(tmpPath, finalPath)
        pendingTmpPath = undefined
        fsyncDirectoryBestEffort(directory)
    } catch (error) {
        if (fd !== undefined) {
            try {
                closeSync(fd)
            } catch {
                // The descriptor is already unusable; the original error is the one to report.
            }
        }
        if (pendingTmpPath !== undefined) {
            try {
                // Unlink never follows a symlink at this path, so a raced temporary link is removed without touching its target.
                const stat = lstatSync(pendingTmpPath, {
                    throwIfNoEntry: false,
                })
                if (stat?.isDirectory() !== true) unlinkSync(pendingTmpPath)
            } catch {
                // Best-effort cleanup; the final file was never published and the write failure still surfaces.
            }
        }
        throw error
    }
}

const checkTargetDirectory = (directory: string): void => {
    const stat = lstatSync(directory, { throwIfNoEntry: false })
    if (stat === undefined) return
    if (stat.isSymbolicLink()) {
        throw new Error('The projection directory is a symlink')
    }
    if (!stat.isDirectory()) {
        throw new Error('The projection directory is not a real directory')
    }
}

const checkTargetFiles = (directory: string): void => {
    if (isSymlink(join(directory, NODE_SECRETS_FILE_NAME))) {
        throw new Error('The projection target is a symlink')
    }
    const tmpPath = join(directory, NODE_SECRETS_TMP_FILE_NAME)
    if (isSymlink(tmpPath)) {
        // Keep the legacy cleanup contract: a raced temporary symlink is removed without touching its target.
        try {
            unlinkSync(tmpPath)
        } catch {
            // Best effort; the write is refused either way.
        }
        throw new Error('The projection temporary path is a symlink')
    }
}

/**
 * Checks every target directory and file (legacy plus every per-app target) for symlinks before any
 * byte is written, so a symlink at an app target cannot leave a partially updated legacy file.
 */
const preflightTargets = (
    directory: string,
    apps: readonly ProjectionAppRole[]
): void => {
    checkTargetDirectory(directory)
    checkTargetFiles(directory)
    if (apps.length === 0) return
    const appsDir = join(directory, NODE_SECRETS_APPS_DIR)
    checkTargetDirectory(appsDir)
    for (const app of apps) {
        const appDir = join(appsDir, app)
        checkTargetDirectory(appDir)
        checkTargetFiles(appDir)
    }
}

const toProjectionRing = (
    ring: PurposeKeyRing
): NodeSecretsProjectionPurposeRing => ({
    current: ring.current,
    previous: ring.previous.map((entry) => ({
        generation: entry.generation,
        key: entry.key,
    })),
})

type PreparedProjectionConfig = {
    readonly generation: number
    readonly nodeId: string
    readonly rootRing: RootSecretRing | null
    readonly databaseUrl: string | null
    readonly node: NodeSecretsProjectionNode
}

const prepareProjectionConfig = (
    config: MeshNodeConfig
): PreparedProjectionConfig => {
    const nodeId = config.nodeId
    if (nodeId === null) {
        throw new Error('nodeId is required to build a projection')
    }
    const generation = config.platformSecretGeneration
    if (!Number.isInteger(generation) || generation < 1) {
        throw new Error('generation must be a positive integer')
    }
    const swarmConfig = config.swarmConfig
    // A blank platform secret is absence, not a value readers should accept as a key; a blank DSN is absence too.
    // Non-empty values stay byte-for-byte as stored.
    const platformSecret =
        config.platformSecret === null ||
        config.platformSecret.trim().length === 0
            ? null
            : config.platformSecret
    const databaseUrl = config.databaseUrl === '' ? null : config.databaseUrl
    let rootRing: RootSecretRing | null = null
    if (platformSecret !== null) {
        // Legacy/partial records may hold blank, duplicate, non-positive or non-earlier entries; projection readers
        // reject those, so keep only usable earlier generations, preserving the stored newest-first order.
        const seenGenerations = new Set<number>()
        const previous: { generation: number; value: string }[] = []
        for (const entry of config.platformSecretPrevious) {
            const entryGeneration = entry.generation
            if (
                !Number.isInteger(entryGeneration) ||
                entryGeneration < 1 ||
                entryGeneration >= generation ||
                entry.value.trim().length === 0 ||
                seenGenerations.has(entryGeneration)
            ) {
                continue
            }
            seenGenerations.add(entryGeneration)
            previous.push({
                generation: entryGeneration,
                value: entry.value,
            })
        }
        rootRing = {
            generation,
            value: platformSecret,
            previous,
        }
    }
    return {
        generation,
        nodeId,
        rootRing,
        databaseUrl,
        node: {
            nodeId,
            strategy: config.strategy,
            setupState: config.setupState,
            deployerVersion: config.deployerVersion,
            upgradedAtVersion: config.upgradedAtVersion,
            meshUrlsSnapshot: [...config.meshUrlsSnapshot],
            databaseProvisioning: config.databaseProvisioning,
            configuredAt: config.configuredAt,
            updatedAt: config.updatedAt,
            scanConfig:
                config.scanConfig === null
                    ? null
                    : {
                          autoScan: config.scanConfig.autoScan,
                          scanners: [...config.scanConfig.scanners],
                      },
            postSetupFlags:
                config.postSetupFlags === null
                    ? null
                    : { ...config.postSetupFlags },
            swarmConfig:
                swarmConfig === null
                    ? null
                    : {
                          mode: swarmConfig.mode,
                          policy: swarmConfig.policy,
                          advertiseAddr: swarmConfig.advertiseAddr,
                          joinAddrs: [...swarmConfig.joinAddrs],
                      },
        },
    }
}

/**
 * Builds the legacy combined v2 projection from a decoded node record.
 *
 * Only derived purpose keys leave the agent: the raw platform root ring is input to HKDF and is never serialized.
 * Returns null for an absent or incomplete record: a projection without a platform node id would name no node, so the
 * writer skips it and readers fail closed rather than trusting a guessed identity. Existing files are not rewritten or
 * removed on an incomplete record.
 */
export function buildNodeSecretsProjection(
    config: MeshNodeConfig | null,
    writtenAt: string = new Date().toISOString()
): NodeSecretsProjection | null {
    if (config === null) return null
    if (config.nodeId === null) return null
    const prepared = prepareProjectionConfig(config)
    const rootRing: RootSecretRing | null = prepared.rootRing
    let purposes: NodeSecretsProjectionPurposes | null = null
    if (rootRing !== null) {
        const derived = derivePurposeKeys(rootRing)
        const rings = {} as NodeSecretsProjectionPurposes
        for (const purpose of LEGACY_V2_PURPOSE_NAMES) {
            rings[purpose] = toProjectionRing(derived[purpose])
        }
        purposes = rings
    }
    return {
        v: NODE_SECRETS_PROJECTION_VERSION,
        generation: prepared.generation,
        writtenAt,
        nodeId: prepared.nodeId,
        purposes,
        databaseUrl: prepared.databaseUrl,
        node: prepared.node,
    }
}

/**
 * Builds one app's per-app v3 projection: only the purposes mapped to that app, derived from the
 * sanitized root ring. Returns null for an absent/incomplete record or when no platform secret is
 * held (a v3 file cannot carry an empty purpose set).
 */
export function buildNodeSecretsAppProjection(
    config: MeshNodeConfig | null,
    app: ProjectionAppRole,
    writtenAt: string = new Date().toISOString()
): NodeSecretsAppProjection | null {
    if (config === null) return null
    if (config.nodeId === null) return null
    const prepared = prepareProjectionConfig(config)
    const rootRing: RootSecretRing | null = prepared.rootRing
    if (rootRing === null) return null
    const derived = derivePurposeKeys(rootRing)
    const purposes: Partial<
        Record<PurposeName, NodeSecretsProjectionPurposeRing>
    > = {}
    for (const purpose of PROJECTION_APP_PURPOSES[app]) {
        purposes[purpose] = toProjectionRing(derived[purpose])
    }
    return {
        v: NODE_SECRETS_APP_PROJECTION_VERSION,
        generation: prepared.generation,
        writtenAt,
        nodeId: prepared.nodeId,
        app,
        purposes,
        databaseUrl: prepared.databaseUrl,
        node: prepared.node,
    }
}

/** Builds every app's v3 projection in `PROJECTION_APP_ROLES` order (empty when none can be built). */
export function buildNodeSecretsAppProjections(
    config: MeshNodeConfig | null,
    writtenAt: string = new Date().toISOString()
): readonly NodeSecretsAppProjection[] {
    if (config === null) return []
    if (config.nodeId === null) return []
    return PROJECTION_APP_ROLES.map((app) =>
        buildNodeSecretsAppProjection(config, app, writtenAt)
    ).filter(
        (projection): projection is NodeSecretsAppProjection =>
            projection !== null
    )
}

/**
 * Writes `${directory}/node-secrets.json` (legacy v2 combined) and every per-app v3 file at
 * `${directory}/apps/<app>/node-secrets.json` atomically: owner-only directory and file, tmp in
 * the same directory, fsync, rename, and symlink refusal. Every target directory/file is checked
 * for symlinks before the first write, so a symlink at any target fails without partial writes.
 * A missing record or a record without a node id is skipped, not invented: no directory or file is
 * created for an absent record, and a record with a null node id never publishes a guessed
 * identity (a pre-existing file is left for the reader's fail-closed node-id validation).
 */
export function writeNodeSecretsProjection(
    directory: string,
    config: MeshNodeConfig | null,
    writtenAt: string = new Date().toISOString()
): Effect.Effect<
    NodeSecretsProjectionWriteResult,
    NodeSecretsProjectionWriteFailed
> {
    if (config === null) {
        return Effect.succeed({ written: false, reason: 'no-record' })
    }
    if (config.nodeId === null) {
        return Effect.succeed({ written: false, reason: 'incomplete-record' })
    }
    return Effect.try({
        try: () => {
            const projection = buildNodeSecretsProjection(config, writtenAt)
            if (projection === null) {
                return {
                    written: false as const,
                    reason: 'incomplete-record' as const,
                }
            }
            const appProjections = buildNodeSecretsAppProjections(
                config,
                writtenAt
            )
            const legacyContent = `${JSON.stringify(projection, null, 2)}\n`
            const appContents = appProjections.map((appProjection) => ({
                app: appProjection.app,
                content: `${JSON.stringify(appProjection, null, 2)}\n`,
            }))
            preflightTargets(
                directory,
                appContents.map((entry) => entry.app)
            )
            writeAtomic(directory, legacyContent)
            for (const entry of appContents) {
                writeAtomic(
                    join(directory, NODE_SECRETS_APPS_DIR, entry.app),
                    entry.content
                )
            }
            return { written: true as const, projection }
        },
        catch: () => new NodeSecretsProjectionWriteFailed({}),
    })
}
