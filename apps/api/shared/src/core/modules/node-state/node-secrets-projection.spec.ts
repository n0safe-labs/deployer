import {
    chmodSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    utimesSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { Cause, Effect, Exit, Logger } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ClientContext, ClientLink } from '@orpc/client'

import {
    LocalDatabaseError,
    NodeConfigRepository,
    type LocalDatabaseShape,
    type NodeConfigRecordStore,
    type NodeConfigRow,
} from '@deployer/node-state'

import { agentNodeRecords } from './agent-node-records'
import {
    columnKeyRingOfProjection,
    nodeConfigRowFromProjection,
    NodeSecretsProjectionReader,
    parseNodeSecretsProjection,
    projectionPurposeRing,
    rootRingOfProjection,
    type NodeSecretsProjectionV1,
    type NodeSecretsProjectionV2,
    type NodeSecretsProjectionV3,
} from './node-secrets-projection'
import {
    PROJECTION_APP_PURPOSES,
    PROJECTION_APP_ROLES,
    type ProjectionAppRole,
} from './projection-app-roles'
import {
    derivePurposeKeyRing,
    LEGACY_V2_PURPOSE_NAMES,
    PURPOSE_NAMES,
    type PurposeName,
    type RootSecretRing,
} from './purpose-keys'
import { ProjectionFirstNodeConfigRecords } from './projection-first-node-config-records'
import { ProjectionNodeConfigRepository } from './projection-node-config.repository'
import { ProjectionPlatformSecret } from './projection-platform-secret'

const NODE_ID = '0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f60'
const SECRET_ONE = '0123456789abcdef'.repeat(4)
const SECRET_TWO = 'fedcba9876543210'.repeat(4)
const SECRET_THREE = '0011223344556677'.repeat(4)
type LegacyV2PurposeName = (typeof LEGACY_V2_PURPOSE_NAMES)[number]
const PURPOSE_KEYS: Record<PurposeName, string> = {
    session: '1'.repeat(64),
    column: '2'.repeat(64),
    claim: SECRET_ONE,
    ingress: '3'.repeat(64),
    workload: '4'.repeat(64),
    backup: '5'.repeat(64),
    sso: '6'.repeat(64),
    'sso-legacy': '7'.repeat(64),
}
const NEXT_COLUMN_KEY = 'd'.repeat(64)
const DATABASE_URL = 'postgresql://deployer:db-pass@db:5432/deployer'

const dirs: string[] = []
const tempPath = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'node-secrets-projection-'))
    dirs.push(dir)
    return join(dir, 'node-secrets.json')
}

afterEach(() => {
    for (const dir of dirs.splice(0))
        rmSync(dir, { recursive: true, force: true })
})

type PurposeRingFixture = {
    current: string
    previous: { generation: number; key: string }[]
}

const purposeRings = (
    overrides: Partial<Record<LegacyV2PurposeName, PurposeRingFixture>> = {}
): Record<LegacyV2PurposeName, PurposeRingFixture> => ({
    session: { current: PURPOSE_KEYS.session, previous: [] },
    column: { current: PURPOSE_KEYS.column, previous: [] },
    claim: { current: PURPOSE_KEYS.claim, previous: [] },
    ingress: { current: PURPOSE_KEYS.ingress, previous: [] },
    workload: { current: PURPOSE_KEYS.workload, previous: [] },
    ...overrides,
})

const allPurposeRings = (
    overrides: Partial<Record<PurposeName, PurposeRingFixture>> = {}
): Record<PurposeName, PurposeRingFixture> => ({
    session: { current: PURPOSE_KEYS.session, previous: [] },
    column: { current: PURPOSE_KEYS.column, previous: [] },
    claim: { current: PURPOSE_KEYS.claim, previous: [] },
    ingress: { current: PURPOSE_KEYS.ingress, previous: [] },
    workload: { current: PURPOSE_KEYS.workload, previous: [] },
    backup: { current: PURPOSE_KEYS.backup, previous: [] },
    sso: { current: PURPOSE_KEYS.sso, previous: [] },
    'sso-legacy': { current: PURPOSE_KEYS['sso-legacy'], previous: [] },
    ...overrides,
})

const appPurposeRings = (
    app: ProjectionAppRole,
    overrides: Partial<Record<PurposeName, PurposeRingFixture>> = {}
): Partial<Record<PurposeName, PurposeRingFixture>> => {
    const all = allPurposeRings(overrides)
    const purposes: Partial<Record<PurposeName, PurposeRingFixture>> = {}
    for (const purpose of PROJECTION_APP_PURPOSES[app]) {
        purposes[purpose] = all[purpose]
    }
    return purposes
}

type PublicNode = NodeSecretsProjectionV2['node']
const publicNode = (overrides: Partial<PublicNode> = {}): PublicNode => ({
    nodeId: NODE_ID,
    strategy: 'local',
    setupState: 'setup_done',
    deployerVersion: '1.2.3',
    upgradedAtVersion: null,
    meshUrlsSnapshot: ['wss://peer'],
    databaseProvisioning: 'local',
    configuredAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:01:00.000Z',
    scanConfig: { autoScan: true, scanners: ['trivy'] },
    postSetupFlags: { scanning: 'dismissed' },
    swarmConfig: {
        mode: 'create',
        policy: 'auto',
        advertiseAddr: null,
        joinAddrs: ['10.0.0.1'],
    },
    ...overrides,
})

const projection = (
    overrides: Partial<NodeSecretsProjectionV2> = {}
): NodeSecretsProjectionV2 => ({
    v: 2,
    generation: 1,
    writtenAt: '2026-12-14T00:00:00.000Z',
    nodeId: NODE_ID,
    purposes: purposeRings(),
    databaseUrl: DATABASE_URL,
    node: publicNode(),
    ...overrides,
})

const legacyProjection = (
    overrides: Partial<NodeSecretsProjectionV1> = {}
): NodeSecretsProjectionV1 => ({
    v: 1,
    generation: 1,
    writtenAt: '2026-12-14T00:00:00.000Z',
    nodeId: NODE_ID,
    platformSecret: SECRET_ONE,
    platformSecretPrevious: [],
    databaseUrl: DATABASE_URL,
    node: publicNode(),
    ...overrides,
})

const appProjection = (
    app: ProjectionAppRole = 'identity',
    overrides: Partial<NodeSecretsProjectionV3> = {}
): NodeSecretsProjectionV3 => ({
    v: 3,
    generation: 1,
    writtenAt: '2026-12-14T00:00:00.000Z',
    nodeId: NODE_ID,
    app,
    purposes: appPurposeRings(app),
    databaseUrl: DATABASE_URL,
    node: publicNode(),
    ...overrides,
})

const writeProjection = (path: string, value: unknown, mode = 0o600): void => {
    writeFileSync(path, JSON.stringify(value), { mode })
    chmodSync(path, mode)
}

const failureOf = async <A, E>(
    effect: Effect.Effect<A, E>
): Promise<unknown> => {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) throw new Error('expected effect to fail')
    return Cause.squash(exit.cause)
}

const ROW: NodeConfigRow = nodeConfigRowFromProjection(projection())

const localRow = (nodeId: string): NodeConfigRow => ({
    ...ROW,
    nodeId,
    databaseUrl: 'postgresql://local:pass@localhost:5432/local',
    platformSecret: 'local-secret',
})

const fakeLocalDatabase = (row: NodeConfigRow | null) => {
    const operations: string[] = []
    const database = {
        // Recording inside the Effect, not when `use` is called: `find()`
        // builds the local fallback up front and only runs it when needed.
        use: (operation: string) =>
            Effect.sync(() => {
                operations.push(operation)
                return row
            }),
    } as unknown as LocalDatabaseShape
    return { database, operations }
}

describe('NodeSecretsProjectionReader', () => {
    it('reads a v2 projection into a node config row and never exposes swarm/peer credentials', async () => {
        const path = tempPath()
        writeProjection(path, projection())
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            identity: () => ({ nodeId: NODE_ID }),
            warn: () => Effect.void,
        })

        const result = await Effect.runPromise(reader.read())

        expect(result.kind).toBe('found')
        if (result.kind !== 'found') throw new Error('expected found')
        expect(result.row).toMatchObject({
            id: 1,
            nodeId: NODE_ID,
            strategy: 'local',
            setupState: 'setup_done',
            deployerVersion: '1.2.3',
            databaseUrl: DATABASE_URL,
            databaseProvisioning: 'local',
            platformSecret: SECRET_ONE,
            platformSecretGeneration: 1,
            platformSecretPrevious: [],
            scanConfig: { autoScan: true, scanners: ['trivy'] },
            postSetupFlags: { scanning: 'dismissed' },
            peerServiceToken: null,
            peerServiceTokenExpiresAt: null,
        })
        // The compatibility row carries the `claim` purpose key, never the column key/root.
        expect(result.row.platformSecret).toBe(PURPOSE_KEYS.claim)
        expect(result.row.platformSecret).not.toBe(PURPOSE_KEYS.column)
        expect(result.row.swarmConfig).toEqual({
            mode: 'create',
            policy: 'auto',
            advertiseAddr: null,
            joinToken: null,
            joinAddrs: ['10.0.0.1'],
        })
    })

    it('reports a missing file as missing (ENOENT) without failing', async () => {
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path: tempPath(),
            warn: () => Effect.void,
        })

        await expect(Effect.runPromise(reader.read())).resolves.toEqual({
            kind: 'missing',
        })
    })

    it('warns once when group/other permission bits are set and never includes values', async () => {
        const path = tempPath()
        writeProjection(path, appProjection('identity'), 0o644)
        const warnings: string[] = []
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            app: 'identity',
            warn: (message) => {
                warnings.push(message)
                return Effect.void
            },
        })

        await Effect.runPromise(reader.read())
        await Effect.runPromise(reader.read())

        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain('0600')
        expect(warnings[0]).not.toContain(SECRET_ONE)
        expect(warnings[0]).not.toContain(DATABASE_URL)
    })

    it('accepts a 0600 v3 file without warning', async () => {
        const path = tempPath()
        writeProjection(path, appProjection('identity'), 0o600)
        const warnings: string[] = []
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            app: 'identity',
            warn: (message) => {
                warnings.push(message)
                return Effect.void
            },
        })

        await Effect.runPromise(reader.read())
        expect(warnings).toEqual([])
    })

    it('warns once on the first successful legacy v2 read when no app role is configured', async () => {
        const path = tempPath()
        writeProjection(path, projection(), 0o600)
        const warnings: string[] = []
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            warn: (message) => {
                warnings.push(message)
                return Effect.void
            },
        })

        await Effect.runPromise(reader.read())
        await Effect.runPromise(reader.read())

        expect(warnings).toEqual([
            'Node secrets projection is a legacy single-file projection; upgrade the agent to per-app v3 projections',
        ])
        expect(warnings.join('\n')).not.toContain(SECRET_ONE)
        expect(warnings.join('\n')).not.toContain(DATABASE_URL)
    })

    it('warns once on the first successful legacy v1 read when no app role is configured', async () => {
        const path = tempPath()
        writeProjection(path, legacyProjection(), 0o600)
        const warnings: string[] = []
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            allowLegacyV1: true,
            warn: (message) => {
                warnings.push(message)
                return Effect.void
            },
        })

        await Effect.runPromise(reader.read())
        await Effect.runPromise(reader.read())

        expect(warnings).toEqual([
            'Node secrets projection is a legacy single-file projection; upgrade the agent to per-app v3 projections',
        ])
        expect(warnings.join('\n')).not.toContain(SECRET_ONE)
    })

    it('rejects legacy v2 by default and accepts it only with allowLegacyV2', () => {
        const raw = JSON.stringify(projection())
        expect(parseNodeSecretsProjection(raw)).toEqual({
            ok: false,
            reason: 'legacy projection v2 is not accepted',
        })
        expect(
            parseNodeSecretsProjection(raw, { allowLegacyV2: true })
        ).toMatchObject({ ok: true })
    })

    it('per-app readers never accept legacy v1 or v2 projections', () => {
        const v1 = JSON.stringify(legacyProjection())
        expect(
            parseNodeSecretsProjection(v1, {
                allowLegacyV1: true,
                app: 'identity',
            })
        ).toEqual({
            ok: false,
            reason: 'per-app projection reader does not accept legacy projection v1',
        })
        const v2 = JSON.stringify(projection())
        expect(
            parseNodeSecretsProjection(v2, {
                allowLegacyV2: true,
                app: 'identity',
            })
        ).toEqual({
            ok: false,
            reason: 'per-app projection reader does not accept legacy projection v2',
        })
    })

    it('rejects missing or unknown v and malformed JSON without leaking contents', async () => {
        const path = tempPath()
        const withoutVersion = { ...projection() } as Record<string, unknown>
        delete withoutVersion.v
        writeProjection(path, withoutVersion)
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            warn: () => Effect.void,
        })
        const missingV = await failureOf(reader.read())

        expect(missingV).toBeInstanceOf(LocalDatabaseError)
        expect((missingV as LocalDatabaseError).reason).toContain('missing v')

        writeProjection(path, { ...projection(), v: 99 })
        const unknownV = await failureOf(reader.read())
        expect(unknownV).toBeInstanceOf(LocalDatabaseError)
        expect((unknownV as LocalDatabaseError).reason).toContain(
            'unsupported projection version'
        )

        const broken = `{"v":2,"purposes":{"claim":{"current":"${SECRET_ONE}"}}`
        writeFileSync(path, broken)
        const invalidJson = await failureOf(reader.read())
        expect(invalidJson).toBeInstanceOf(LocalDatabaseError)
        expect((invalidJson as LocalDatabaseError).reason).not.toContain(
            SECRET_ONE
        )
        expect((invalidJson as LocalDatabaseError).reason).not.toContain(
            DATABASE_URL
        )
    })

    it('fails closed on a wrong nodeId, both internally and against the node identity', async () => {
        const path = tempPath()
        writeProjection(path, {
            ...projection(),
            node: { ...projection().node, nodeId: 'other-node' },
        })
        const internal = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            warn: () => Effect.void,
        })
        await expect(
            Effect.runPromiseExit(internal.read())
        ).resolves.toMatchObject({
            _tag: 'Failure',
        })

        writeProjection(path, projection())
        const identityReader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            identity: () => ({ nodeId: 'expected-node' }),
            warn: () => Effect.void,
        })
        const mismatch = await failureOf(identityReader.read())
        expect(mismatch).toBeInstanceOf(LocalDatabaseError)
        expect((mismatch as LocalDatabaseError).reason).toContain(
            'does not match'
        )

        expect(
            parseNodeSecretsProjection(
                JSON.stringify({ ...projection(), nodeId: '   ' }),
                { allowLegacyV2: true }
            )
        ).toMatchObject({ ok: false })
    })

    it('accepts the agent identity (agentId) as well as the platform nodeId', async () => {
        const path = tempPath()
        writeProjection(path, {
            ...projection(),
            nodeId: 'node-agent-a',
            node: { ...projection().node, nodeId: 'node-agent-a' },
        })
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            identity: () => ({ agentId: 'node-agent-a', nodeId: null }),
            warn: () => Effect.void,
        })
        const result = await Effect.runPromise(reader.read())
        expect(result.kind).toBe('found')
    })

    it('refuses a symlink projection path without leaking values', async () => {
        const target = tempPath()
        writeProjection(target, projection())
        const link = join(dirname(target), 'node-secrets-link.json')
        symlinkSync(target, link)
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path: link,
            identity: () => ({ nodeId: NODE_ID }),
            warn: () => Effect.void,
        })

        const error = await failureOf(reader.read())

        expect(error).toBeInstanceOf(LocalDatabaseError)
        expect((error as LocalDatabaseError).reason).toContain('symlink')
        expect((error as LocalDatabaseError).reason).not.toContain(SECRET_ONE)
        expect((error as LocalDatabaseError).reason).not.toContain(DATABASE_URL)
        expect((error as LocalDatabaseError).reason).not.toContain(link)
    })

    it('rejects a truncated projection missing a required node field', async () => {
        const path = tempPath()
        const truncated = {
            ...projection(),
            node: Object.fromEntries(
                Object.entries(projection().node).filter(
                    ([key]) => key !== 'updatedAt'
                )
            ),
        }
        writeProjection(path, truncated)
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            warn: () => Effect.void,
        })

        const error = await failureOf(reader.read())

        expect(error).toBeInstanceOf(LocalDatabaseError)
        expect((error as LocalDatabaseError).reason).toContain(
            'projection contract violation'
        )
        expect((error as LocalDatabaseError).reason).not.toContain(SECRET_ONE)
        expect((error as LocalDatabaseError).reason).not.toContain(DATABASE_URL)
        expect(
            parseNodeSecretsProjection(JSON.stringify(truncated), {
                allowLegacyV2: true,
            }).ok
        ).toBe(false)
    })

    it('fails closed when identity is required but unavailable or throws', async () => {
        const path = tempPath()
        writeProjection(path, projection())

        const unavailable = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            identity: () => null,
            requireIdentity: true,
            warn: () => Effect.void,
        })
        const missingError = await failureOf(unavailable.read())
        expect(missingError).toBeInstanceOf(LocalDatabaseError)
        expect((missingError as LocalDatabaseError).reason).toContain(
            'identity unavailable'
        )
        expect((missingError as LocalDatabaseError).reason).not.toContain(
            SECRET_ONE
        )

        const throwing = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            identity: () => {
                throw new Error(`identity failed for ${SECRET_ONE}`)
            },
            requireIdentity: true,
            warn: () => Effect.void,
        })
        const thrownError = await failureOf(throwing.read())
        expect(thrownError).toBeInstanceOf(LocalDatabaseError)
        expect((thrownError as LocalDatabaseError).reason).toContain(
            'identity unavailable'
        )
        expect((thrownError as LocalDatabaseError).reason).not.toContain(
            SECRET_ONE
        )
        expect((thrownError as LocalDatabaseError).reason).not.toContain(
            DATABASE_URL
        )
    })

    it('accepts a higher generation rewrite and rejects a lower generation from cache', async () => {
        const path = tempPath()
        writeProjection(path, projection())
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            warn: () => Effect.void,
        })
        expect(reader.hasSeenProjection()).toBe(false)
        const first = await Effect.runPromise(reader.read())
        expect(
            first.kind === 'found' && first.row.platformSecretGeneration
        ).toBe(1)
        expect(reader.hasSeenProjection()).toBe(true)

        const rotatedProjection = projection({
            generation: 2,
            purposes: purposeRings({
                claim: {
                    current: SECRET_TWO,
                    previous: [{ generation: 1, key: SECRET_ONE }],
                },
            }),
        })
        writeProjection(path, rotatedProjection)
        utimesSync(path, new Date(), new Date(Date.now() + 1000))
        const second = await Effect.runPromise(reader.read())
        expect(
            second.kind === 'found' && second.row.platformSecretGeneration
        ).toBe(2)
        expect(
            second.kind === 'found' && second.row.platformSecretPrevious
        ).toEqual([{ generation: 1, value: SECRET_ONE }])

        writeProjection(
            path,
            projection({
                generation: 1,
                purposes: purposeRings({
                    claim: { current: SECRET_THREE, previous: [] },
                }),
            })
        )
        utimesSync(path, new Date(), new Date(Date.now() + 2000))
        const lower = await failureOf(reader.read())
        expect(lower).toBeInstanceOf(LocalDatabaseError)
        expect((lower as LocalDatabaseError).reason).toContain('lower')
        expect(reader.currentProjection()).toBeNull()
        expect(reader.hasSeenProjection()).toBe(true)
    })

    it('clears the cached projection when a rewrite becomes invalid', async () => {
        const path = tempPath()
        writeProjection(path, projection())
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            warn: () => Effect.void,
        })
        expect(reader.hasSeenProjection()).toBe(false)
        await Effect.runPromise(reader.read())
        expect(reader.currentProjection()).toEqual(projection())
        expect(reader.hasSeenProjection()).toBe(true)

        writeProjection(path, { ...projection(), v: 99 })
        utimesSync(path, new Date(), new Date(Date.now() + 1000))
        const invalid = await failureOf(reader.read())

        expect(invalid).toBeInstanceOf(LocalDatabaseError)
        expect(reader.currentProjection()).toBeNull()
        expect(reader.hasSeenProjection()).toBe(true)
    })

    it('observes rotation through PlatformSecret without a restart', async () => {
        const path = tempPath()
        writeProjection(path, projection())
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            warn: () => Effect.void,
        })
        const secret = new ProjectionPlatformSecret(reader)

        await expect(Effect.runPromise(secret.get())).resolves.toBe(SECRET_ONE)
        await expect(Effect.runPromise(secret.accepted())).resolves.toEqual([
            SECRET_ONE,
        ])

        writeProjection(
            path,
            projection({
                generation: 2,
                purposes: purposeRings({
                    claim: {
                        current: SECRET_TWO,
                        previous: [{ generation: 1, key: SECRET_ONE }],
                    },
                }),
            })
        )
        utimesSync(path, new Date(), new Date(Date.now() + 1000))

        await expect(Effect.runPromise(secret.get())).resolves.toBe(SECRET_TWO)
        await expect(Effect.runPromise(secret.accepted())).resolves.toEqual([
            SECRET_TWO,
            SECRET_ONE,
        ])
    })

    it('fails closed with a sanitized warning when the projection becomes unreadable', async () => {
        const path = tempPath()
        writeProjection(path, projection())
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            identity: () => ({ nodeId: NODE_ID }),
            warn: () => Effect.void,
        })
        const secret = new ProjectionPlatformSecret(reader)
        expect(await Effect.runPromise(secret.get())).toBe(SECRET_ONE)

        writeFileSync(
            path,
            `{"v":2,"purposes":{"claim":{"current":"${SECRET_TWO}"}},"databaseUrl":"${DATABASE_URL}"`
        )
        utimesSync(path, new Date(), new Date(Date.now() + 1000))

        const lines: string[] = []
        const capture = Logger.layer([
            Logger.make(({ message }) => {
                lines.push(String(message))
            }),
        ])
        const value = await Effect.runPromise(
            secret.get().pipe(Effect.provide(capture))
        )
        const accepted = await Effect.runPromise(
            secret.accepted().pipe(Effect.provide(capture))
        )

        expect(value).toBeNull()
        expect(accepted).toEqual([])
        expect(lines.length).toBeGreaterThan(0)
        const logged = lines.join('\n')
        expect(logged).toContain('unavailable')
        expect(logged).not.toContain(SECRET_ONE)
        expect(logged).not.toContain(SECRET_TWO)
        expect(logged).not.toContain(DATABASE_URL)
    })

    it('rejects unknown node keys, including swarm joinToken', () => {
        const withToken = {
            ...projection(),
            node: {
                ...projection().node,
                swarmConfig: {
                    mode: 'create',
                    policy: 'auto',
                    advertiseAddr: null,
                    joinAddrs: [],
                    joinToken: 'SECRET-JOIN-TOKEN',
                },
            },
        }
        const parsed = parseNodeSecretsProjection(JSON.stringify(withToken), {
            allowLegacyV2: true,
        })
        expect(parsed.ok).toBe(false)
        if (!parsed.ok) expect(parsed.reason).not.toContain('SECRET-JOIN-TOKEN')
    })

    it('accepts purposes null and maps the row to no platform secret with the top-level generation', async () => {
        const path = tempPath()
        writeProjection(path, projection({ generation: 2, purposes: null }))
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            warn: () => Effect.void,
        })
        const result = await Effect.runPromise(reader.read())

        expect(result.kind).toBe('found')
        if (result.kind !== 'found') throw new Error('expected found')
        expect(result.row).toMatchObject({
            platformSecret: null,
            platformSecretGeneration: 2,
            platformSecretPrevious: [],
        })
        const secret = new ProjectionPlatformSecret(reader)
        await expect(Effect.runPromise(secret.get())).resolves.toBeNull()
        await expect(Effect.runPromise(secret.accepted())).resolves.toEqual([])
    })

    it('preserves previous purpose order and maps the claim ring into the row', async () => {
        const path = tempPath()
        writeProjection(
            path,
            projection({
                generation: 3,
                purposes: purposeRings({
                    claim: {
                        current: SECRET_THREE,
                        previous: [
                            { generation: 2, key: SECRET_TWO },
                            { generation: 1, key: SECRET_ONE },
                        ],
                    },
                }),
            })
        )
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            warn: () => Effect.void,
        })
        const result = await Effect.runPromise(reader.read())
        expect(result.kind).toBe('found')
        if (result.kind !== 'found') throw new Error('expected found')
        expect(result.row.platformSecret).toBe(SECRET_THREE)
        expect(result.row.platformSecretPrevious).toEqual([
            { generation: 2, value: SECRET_TWO },
            { generation: 1, value: SECRET_ONE },
        ])
        const secret = new ProjectionPlatformSecret(reader)
        await expect(Effect.runPromise(secret.accepted())).resolves.toEqual([
            SECRET_THREE,
            SECRET_TWO,
            SECRET_ONE,
        ])
    })

    it('rejects missing purpose rings, extra keys and malformed keys without leaking values', () => {
        const missingPurposes: Record<string, PurposeRingFixture> = {
            ...purposeRings(),
        }
        delete missingPurposes.ingress
        const missing = parseNodeSecretsProjection(
            JSON.stringify({ ...projection(), purposes: missingPurposes }),
            { allowLegacyV2: true }
        )
        expect(missing.ok).toBe(false)
        if (!missing.ok) {
            expect(missing.reason).toContain('purposes.ingress')
            expect(missing.reason).not.toContain(SECRET_ONE)
        }

        const extraPurpose = {
            ...projection(),
            purposes: {
                ...purposeRings(),
                backup: {
                    current: PURPOSE_KEYS.session,
                    previous: [],
                },
            },
        }
        expect(
            parseNodeSecretsProjection(JSON.stringify(extraPurpose), {
                allowLegacyV2: true,
            }).ok
        ).toBe(false)

        const rawRootField = {
            ...projection(),
            platformSecret: 'SECRET-RAW-ROOT',
        }
        const rejectedRoot = parseNodeSecretsProjection(
            JSON.stringify(rawRootField),
            { allowLegacyV2: true }
        )
        expect(rejectedRoot.ok).toBe(false)
        if (!rejectedRoot.ok) {
            expect(rejectedRoot.reason).not.toContain('SECRET-RAW-ROOT')
        }
        expect(
            parseNodeSecretsProjection(
                JSON.stringify({
                    ...projection(),
                    platformSecretPrevious: [],
                }),
                { allowLegacyV2: true }
            ).ok
        ).toBe(false)

        const ringGenerationField = {
            ...projection(),
            purposes: {
                ...purposeRings(),
                column: {
                    generation: 1,
                    current: PURPOSE_KEYS.column,
                    previous: [],
                },
            },
        }
        expect(
            parseNodeSecretsProjection(JSON.stringify(ringGenerationField), {
                allowLegacyV2: true,
            }).ok
        ).toBe(false)

        const badHex = parseNodeSecretsProjection(
            JSON.stringify(
                projection({
                    purposes: purposeRings({
                        claim: {
                            current: 'BAD-SECRET-VALUE',
                            previous: [],
                        },
                    }),
                })
            ),
            { allowLegacyV2: true }
        )
        expect(badHex.ok).toBe(false)
        if (!badHex.ok) expect(badHex.reason).not.toContain('BAD-SECRET-VALUE')

        for (const current of ['A'.repeat(64), 'a'.repeat(63)]) {
            expect(
                parseNodeSecretsProjection(
                    JSON.stringify(
                        projection({
                            purposes: purposeRings({
                                claim: { current, previous: [] },
                            }),
                        })
                    ),
                    { allowLegacyV2: true }
                ).ok
            ).toBe(false)
        }
        expect(
            parseNodeSecretsProjection(
                JSON.stringify(
                    projection({
                        purposes: purposeRings({
                            claim: {
                                current: SECRET_ONE,
                                previous: [
                                    {
                                        generation: 1,
                                        key: 'z'.repeat(64),
                                    },
                                ],
                            },
                        }),
                    })
                ),
                { allowLegacyV2: true }
            ).ok
        ).toBe(false)
    })

    it('rejects previous generations that are not lower than the projection or duplicated', () => {
        const notLower = parseNodeSecretsProjection(
            JSON.stringify(
                projection({
                    generation: 2,
                    purposes: purposeRings({
                        claim: {
                            current: SECRET_TWO,
                            previous: [{ generation: 2, key: SECRET_ONE }],
                        },
                    }),
                })
            ),
            { allowLegacyV2: true }
        )
        expect(notLower.ok).toBe(false)
        if (!notLower.ok) {
            expect(notLower.reason).toContain(
                'purposes.claim.previous.0.generation:custom'
            )
            expect(notLower.reason).not.toContain(SECRET_ONE)
            expect(notLower.reason).not.toContain(SECRET_TWO)
        }

        const duplicate = parseNodeSecretsProjection(
            JSON.stringify(
                projection({
                    generation: 3,
                    purposes: purposeRings({
                        column: {
                            current: NEXT_COLUMN_KEY,
                            previous: [
                                { generation: 1, key: PURPOSE_KEYS.column },
                                { generation: 1, key: SECRET_ONE },
                            ],
                        },
                    }),
                })
            ),
            { allowLegacyV2: true }
        )
        expect(duplicate.ok).toBe(false)
        if (!duplicate.ok) {
            expect(duplicate.reason).toContain(
                'purposes.column.previous.1.generation:custom'
            )
        }

        expect(
            parseNodeSecretsProjection(
                JSON.stringify(
                    projection({
                        purposes: purposeRings({
                            claim: {
                                current: SECRET_ONE,
                                previous: [{ generation: 0, key: SECRET_TWO }],
                            },
                        }),
                    })
                ),
                { allowLegacyV2: true }
            ).ok
        ).toBe(false)
    })

    it('rejects v1 by default and accepts it unchanged only with allowLegacyV1', async () => {
        const legacy = legacyProjection()
        expect(parseNodeSecretsProjection(JSON.stringify(legacy))).toEqual({
            ok: false,
            reason: 'legacy projection v1 is not accepted',
        })
        const allowed = parseNodeSecretsProjection(JSON.stringify(legacy), {
            allowLegacyV1: true,
        })
        expect(allowed).toMatchObject({ ok: true })
        if (allowed.ok) {
            expect(allowed.value).toMatchObject({
                v: 1,
                platformSecret: SECRET_ONE,
                platformSecretPrevious: [],
            })
        }

        const path = tempPath()
        writeProjection(path, legacy)
        const strictReader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            warn: () => Effect.void,
        })
        const error = await failureOf(strictReader.read())
        expect(error).toBeInstanceOf(LocalDatabaseError)
        expect((error as LocalDatabaseError).reason).toBe(
            'legacy projection v1 is not accepted'
        )

        const legacyReader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            allowLegacyV1: true,
            warn: () => Effect.void,
        })
        const result = await Effect.runPromise(legacyReader.read())
        expect(result.kind).toBe('found')
        if (result.kind !== 'found') throw new Error('expected found')
        expect(result.row).toMatchObject({
            platformSecret: SECRET_ONE,
            platformSecretGeneration: 1,
            platformSecretPrevious: [],
        })
        const secret = new ProjectionPlatformSecret(legacyReader)
        await expect(Effect.runPromise(secret.get())).resolves.toBe(SECRET_ONE)
        await expect(Effect.runPromise(secret.accepted())).resolves.toEqual([
            SECRET_ONE,
        ])
    })

    it('maps a rotated v1 root ring unchanged when legacy is allowed', async () => {
        const path = tempPath()
        writeProjection(
            path,
            legacyProjection({
                generation: 2,
                platformSecret: SECRET_TWO,
                platformSecretPrevious: [{ generation: 1, value: SECRET_ONE }],
            })
        )
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            allowLegacyV1: true,
            warn: () => Effect.void,
        })
        const result = await Effect.runPromise(reader.read())
        expect(result.kind).toBe('found')
        if (result.kind !== 'found') throw new Error('expected found')
        expect(result.row.platformSecret).toBe(SECRET_TWO)
        expect(result.row.platformSecretPrevious).toEqual([
            { generation: 1, value: SECRET_ONE },
        ])
        const secret = new ProjectionPlatformSecret(reader)
        await expect(Effect.runPromise(secret.accepted())).resolves.toEqual([
            SECRET_TWO,
            SECRET_ONE,
        ])
    })

    it('exposes currentProjection from cache without reading the filesystem', async () => {
        const path = tempPath()
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            warn: () => Effect.void,
        })
        expect(reader.currentProjection()).toBeNull()

        writeProjection(path, projection())
        await Effect.runPromise(reader.read())
        expect(reader.currentProjection()).toEqual(projection())

        rmSync(path)
        expect(reader.currentProjection()).toEqual(projection())
        await expect(Effect.runPromise(reader.read())).resolves.toEqual({
            kind: 'missing',
        })
        expect(reader.currentProjection()).toBeNull()
    })
})

describe('NodeSecretsProjection v3', () => {
    it.each(PROJECTION_APP_ROLES)(
        'parses a valid %s v3 projection only when the reader app matches',
        (app) => {
            const raw = JSON.stringify(appProjection(app))
            const parsed = parseNodeSecretsProjection(raw, { app })
            expect(parsed.ok).toBe(true)
            if (!parsed.ok || parsed.value.v !== 3) {
                throw new Error('expected v3 projection')
            }
            expect(parsed.value).toMatchObject({ v: 3, app })
            expect(Object.keys(parsed.value.purposes).sort()).toEqual(
                [...PROJECTION_APP_PURPOSES[app]].sort()
            )

            expect(parseNodeSecretsProjection(raw)).toEqual({
                ok: false,
                reason: 'projection app role is required for projection v3',
            })
            const otherApp = PROJECTION_APP_ROLES.find(
                (candidate) => candidate !== app
            )
            if (otherApp !== undefined) {
                const mismatch = parseNodeSecretsProjection(raw, {
                    app: otherApp,
                })
                expect(mismatch.ok).toBe(false)
                if (!mismatch.ok) {
                    expect(mismatch.reason).toContain('mismatch')
                    expect(mismatch.reason).toContain(app)
                    expect(mismatch.reason).toContain(otherApp)
                }
            }
        }
    )

    it('rejects a v3 projection whose nodeId disagrees with node.nodeId', () => {
        const parsed = parseNodeSecretsProjection(
            JSON.stringify({
                ...appProjection('identity'),
                node: { ...appProjection('identity').node, nodeId: 'other' },
            }),
            { app: 'identity' }
        )
        expect(parsed).toEqual({
            ok: false,
            reason: 'projection nodeId does not match node.nodeId',
        })
    })

    it('rejects a missing expected purpose and any extra or cross-purpose purpose', () => {
        for (const app of PROJECTION_APP_ROLES) {
            const missing = appPurposeRings(app)
            const expected = PROJECTION_APP_PURPOSES[app]
            const dropped = expected[0]
            if (dropped === undefined) throw new Error('expected purpose')
            Reflect.deleteProperty(missing, dropped)
            const missingResult = parseNodeSecretsProjection(
                JSON.stringify({ ...appProjection(app), purposes: missing }),
                { app }
            )
            expect(missingResult.ok).toBe(false)
            if (!missingResult.ok) {
                expect(missingResult.reason).toContain(`purposes.${dropped}`)
                expect(missingResult.reason).toContain(
                    'projection contract violation'
                )
            }

            const extraPurpose = PURPOSE_NAMES.find(
                (purpose) => !expected.includes(purpose)
            )
            if (extraPurpose !== undefined) {
                const extra = {
                    ...appPurposeRings(app),
                    [extraPurpose]: {
                        current: PURPOSE_KEYS[extraPurpose],
                        previous: [],
                    },
                }
                const extraResult = parseNodeSecretsProjection(
                    JSON.stringify({
                        ...appProjection(app),
                        purposes: extra,
                    }),
                    { app }
                )
                expect(extraResult.ok).toBe(false)
                if (!extraResult.ok) {
                    expect(extraResult.reason).toContain(
                        `purposes.${extraPurpose}`
                    )
                    expect(extraResult.reason).not.toContain(
                        PURPOSE_KEYS[extraPurpose]
                    )
                }
            }
        }
    })

    it('rejects unknown purpose keys, raw root fields and invalid previous generations', () => {
        const identity = appProjection('identity')
        expect(
            parseNodeSecretsProjection(
                JSON.stringify({
                    ...identity,
                    purposes: {
                        ...identity.purposes,
                        unknown: {
                            current: PURPOSE_KEYS.session,
                            previous: [],
                        },
                    },
                }),
                { app: 'identity' }
            ).ok
        ).toBe(false)
        expect(
            parseNodeSecretsProjection(
                JSON.stringify({
                    ...identity,
                    platformSecret: 'SECRET-RAW-ROOT',
                }),
                { app: 'identity' }
            ).ok
        ).toBe(false)
        expect(
            parseNodeSecretsProjection(
                JSON.stringify({
                    ...identity,
                    platformSecretPrevious: [],
                }),
                { app: 'identity' }
            ).ok
        ).toBe(false)

        const notLower = parseNodeSecretsProjection(
            JSON.stringify(
                appProjection('identity', {
                    generation: 2,
                    purposes: appPurposeRings('identity', {
                        claim: {
                            current: SECRET_TWO,
                            previous: [{ generation: 2, key: SECRET_ONE }],
                        },
                    }),
                })
            ),
            { app: 'identity' }
        )
        expect(notLower.ok).toBe(false)
        if (!notLower.ok) {
            expect(notLower.reason).toContain(
                'purposes.claim.previous.0.generation:custom'
            )
        }
        const duplicate = parseNodeSecretsProjection(
            JSON.stringify(
                appProjection('identity', {
                    generation: 3,
                    purposes: appPurposeRings('identity', {
                        claim: {
                            current: SECRET_TWO,
                            previous: [
                                { generation: 1, key: SECRET_ONE },
                                { generation: 1, key: SECRET_THREE },
                            ],
                        },
                    }),
                })
            ),
            { app: 'identity' }
        )
        expect(duplicate.ok).toBe(false)
        if (!duplicate.ok) {
            expect(duplicate.reason).toContain(
                'purposes.claim.previous.1.generation:custom'
            )
        }
    })

    it('reads a matching v3 projection and maps its claim ring into the compatibility row', async () => {
        const path = tempPath()
        writeProjection(
            path,
            appProjection('runtime', {
                generation: 3,
                purposes: appPurposeRings('runtime', {
                    claim: {
                        current: SECRET_THREE,
                        previous: [
                            { generation: 2, key: SECRET_TWO },
                            { generation: 1, key: SECRET_ONE },
                        ],
                    },
                }),
            })
        )
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            app: 'runtime',
            identity: () => ({ nodeId: NODE_ID }),
            warn: () => Effect.void,
        })
        const result = await Effect.runPromise(reader.read())
        expect(result.kind).toBe('found')
        if (result.kind !== 'found') throw new Error('expected found')
        expect(result.row.platformSecret).toBe(SECRET_THREE)
        expect(result.row.platformSecretGeneration).toBe(3)
        expect(result.row.platformSecretPrevious).toEqual([
            { generation: 2, value: SECRET_TWO },
            { generation: 1, value: SECRET_ONE },
        ])
    })

    it('fails closed on app mismatch and rejects legacy files for a per-app reader', async () => {
        const path = tempPath()
        writeProjection(path, appProjection('identity'))
        const mismatch = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            allowLegacyV1: true,
            path,
            app: 'runtime',
            warn: () => Effect.void,
        })
        const error = await failureOf(mismatch.read())
        expect(error).toBeInstanceOf(LocalDatabaseError)
        expect((error as LocalDatabaseError).reason).toContain('mismatch')

        writeProjection(path, projection())
        utimesSync(path, new Date(), new Date(Date.now() + 1000))
        const legacyV2 = await failureOf(mismatch.read())
        expect(legacyV2).toBeInstanceOf(LocalDatabaseError)
        expect((legacyV2 as LocalDatabaseError).reason).toContain(
            'does not accept legacy projection v2'
        )

        writeProjection(path, legacyProjection())
        utimesSync(path, new Date(), new Date(Date.now() + 2000))
        const legacyV1 = await failureOf(mismatch.read())
        expect(legacyV1).toBeInstanceOf(LocalDatabaseError)
        expect((legacyV1 as LocalDatabaseError).reason).toContain(
            'does not accept legacy projection v1'
        )

        writeProjection(path, appProjection('runtime'))
        utimesSync(path, new Date(), new Date(Date.now() + 3000))
        const matched = await Effect.runPromise(mismatch.read())
        expect(matched.kind).toBe('found')
    })
})

describe('projection purpose helpers', () => {
    it('returns each v2 purpose ring with the top-level generation and preserves previous order', () => {
        const rotated = projection({
            generation: 3,
            purposes: purposeRings({
                column: {
                    current: NEXT_COLUMN_KEY,
                    previous: [
                        { generation: 2, key: PURPOSE_KEYS.column },
                        { generation: 1, key: SECRET_THREE },
                    ],
                },
            }),
        })
        const rotatedPurposes = rotated.purposes
        expect(rotatedPurposes).not.toBeNull()
        if (rotatedPurposes === null) throw new Error('expected purposes')
        for (const purpose of LEGACY_V2_PURPOSE_NAMES) {
            const ring = projectionPurposeRing(rotated, purpose)
            expect(ring).toEqual({
                generation: 3,
                current: rotatedPurposes[purpose].current,
                previous: rotatedPurposes[purpose].previous.map((entry) => ({
                    generation: entry.generation,
                    key: entry.key,
                })),
            })
        }
        expect(projectionPurposeRing(rotated, 'column')?.previous).toEqual([
            { generation: 2, key: PURPOSE_KEYS.column },
            { generation: 1, key: SECRET_THREE },
        ])
        expect(
            projectionPurposeRing(projection({ purposes: null }), 'claim')
        ).toBeNull()
        expect(
            projectionPurposeRing(projection({ purposes: null }), 'backup')
        ).toBeNull()
        expect(
            projectionPurposeRing(projection({ purposes: null }), 'sso')
        ).toBeNull()
        expect(
            projectionPurposeRing(projection({ purposes: null }), 'sso-legacy')
        ).toBeNull()
    })

    it('maps v2 legacy backup to claim and sso to session, with no sso-legacy ring', () => {
        const legacy = projection({
            purposes: purposeRings({
                session: {
                    current: PURPOSE_KEYS.session,
                    previous: [{ generation: 1, key: SECRET_THREE }],
                },
                claim: {
                    current: PURPOSE_KEYS.claim,
                    previous: [{ generation: 1, key: SECRET_ONE }],
                },
            }),
        })
        expect(projectionPurposeRing(legacy, 'backup')).toEqual({
            generation: 1,
            current: PURPOSE_KEYS.claim,
            previous: [{ generation: 1, key: SECRET_ONE }],
        })
        expect(projectionPurposeRing(legacy, 'sso')).toEqual({
            generation: 1,
            current: PURPOSE_KEYS.session,
            previous: [{ generation: 1, key: SECRET_THREE }],
        })
        expect(projectionPurposeRing(legacy, 'sso-legacy')).toBeNull()
    })

    it('returns only the mapped v3 purposes for each app and null otherwise', () => {
        for (const app of PROJECTION_APP_ROLES) {
            const current = appProjection(app, {
                generation: 2,
                purposes: appPurposeRings(app, {
                    claim: {
                        current: SECRET_TWO,
                        previous: [{ generation: 1, key: SECRET_ONE }],
                    },
                }),
            })
            for (const purpose of PURPOSE_NAMES) {
                const ring = projectionPurposeRing(current, purpose)
                if (!PROJECTION_APP_PURPOSES[app].includes(purpose)) {
                    expect(ring).toBeNull()
                    continue
                }
                expect(ring).toEqual({
                    generation: 2,
                    current: current.purposes[purpose]?.current ?? 'missing',
                    previous: current.purposes[purpose]?.previous.map(
                        (entry) => ({
                            generation: entry.generation,
                            key: entry.key,
                        })
                    ),
                })
            }
            expect(projectionPurposeRing(current, 'claim')).toEqual({
                generation: 2,
                current: SECRET_TWO,
                previous: [{ generation: 1, key: SECRET_ONE }],
            })
        }
        expect(
            projectionPurposeRing(appProjection('identity'), 'workload')
        ).toBeNull()
        expect(
            projectionPurposeRing(appProjection('runtime'), 'sso-legacy')
        ).toBeNull()
        expect(columnKeyRingOfProjection(appProjection('runtime'))).toEqual({
            generation: 1,
            current: PURPOSE_KEYS.column,
            previous: [],
        })
    })

    it('selects the column purpose ring in v2 and null when purposes is null', () => {
        const current = projection()
        expect(columnKeyRingOfProjection(current)).toEqual({
            generation: 1,
            current: PURPOSE_KEYS.column,
            previous: [],
        })
        expect(columnKeyRingOfProjection(current)?.current).not.toBe(
            PURPOSE_KEYS.claim
        )
        expect(
            columnKeyRingOfProjection(projection({ purposes: null }))
        ).toBeNull()
    })

    it('maps v1 root rings raw for legacy purposes and derives column/ingress/workload/sso-legacy', () => {
        const rootRing: RootSecretRing = {
            generation: 2,
            value: SECRET_TWO,
            previous: [{ generation: 1, value: SECRET_ONE }],
        }
        const legacy = legacyProjection({
            generation: 2,
            platformSecret: SECRET_TWO,
            platformSecretPrevious: [{ generation: 1, value: SECRET_ONE }],
        })
        const legacyColumn = derivePurposeKeyRing(rootRing, 'column')
        const rawRing = {
            generation: 2,
            current: SECRET_TWO,
            previous: [{ generation: 1, key: SECRET_ONE }],
        }
        expect(rootRingOfProjection(legacy)).toEqual(rootRing)
        expect(
            rootRingOfProjection(legacyProjection({ platformSecret: null }))
        ).toBeNull()
        for (const purpose of PURPOSE_NAMES) {
            const expected =
                purpose === 'column' ||
                purpose === 'ingress' ||
                purpose === 'workload' ||
                purpose === 'sso-legacy'
                    ? derivePurposeKeyRing(rootRing, purpose)
                    : rawRing
            expect(projectionPurposeRing(legacy, purpose)).toEqual(expected)
        }
        expect(projectionPurposeRing(legacy, 'column')).toEqual(legacyColumn)
        expect(columnKeyRingOfProjection(legacy)).toEqual(legacyColumn)
        expect(
            columnKeyRingOfProjection(
                legacyProjection({ platformSecret: null })
            )
        ).toBeNull()
    })

    it('validates weak v1 roots when deriving the column key ring', () => {
        const weak = legacyProjection({ platformSecret: 'a'.repeat(64) })
        expect(() => projectionPurposeRing(weak, 'column')).toThrowError(
            /root secret/
        )
        expect(() => columnKeyRingOfProjection(weak)).toThrowError(
            /root secret/
        )
        expect(projectionPurposeRing(weak, 'claim')).toMatchObject({
            current: 'a'.repeat(64),
        })
    })
})

describe('ProjectionNodeConfigRepository', () => {
    it('reads from the projection and fails closed for every write', async () => {
        const path = tempPath()
        writeProjection(path, projection())
        const repository = new ProjectionNodeConfigRepository(
            new NodeSecretsProjectionReader({
                allowLegacyV2: true,
                path,
                warn: () => Effect.void,
            })
        )

        expect(
            (await Effect.runPromise(repository.find()))?.platformSecret
        ).toBe(SECRET_ONE)
        await expect(
            Effect.runPromise(
                repository.upsert({
                    nodeId: 'x',
                    strategy: 'local',
                } as never)
            )
        ).rejects.toMatchObject({ _tag: 'LocalDatabaseError' })
        await expect(
            Effect.runPromise(repository.ensurePlatformSecret())
        ).rejects.toMatchObject({ _tag: 'LocalDatabaseError' })
        await expect(
            Effect.runPromise(repository.rotatePlatformSecret())
        ).rejects.toMatchObject({ _tag: 'LocalDatabaseError' })
        await expect(
            Effect.runPromise(repository.retirePlatformSecret(1))
        ).rejects.toMatchObject({ _tag: 'LocalDatabaseError' })
        await expect(
            Effect.runPromise(
                repository.adoptPlatformSecretRing({
                    generation: 2,
                    value: SECRET_TWO,
                    previous: [],
                })
            )
        ).rejects.toMatchObject({ _tag: 'LocalDatabaseError' })
        await expect(
            Effect.runPromise(repository.updateMeshPeers(['wss://x']))
        ).rejects.toMatchObject({ _tag: 'LocalDatabaseError' })
    })

    it('rejects a missing file instead of falling back', async () => {
        const repository = new ProjectionNodeConfigRepository(
            new NodeSecretsProjectionReader({
                allowLegacyV2: true,
                path: tempPath(),
                warn: () => Effect.void,
            })
        )
        await expect(
            Effect.runPromise(repository.find())
        ).rejects.toMatchObject({ _tag: 'LocalDatabaseError' })
    })
})

describe('ProjectionNodeConfigRepository with admin-backed records', () => {
    const readerFor = (path: string): NodeSecretsProjectionReader =>
        new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            warn: () => Effect.void,
        })

    const adminRow = (
        overrides: Partial<NodeConfigRow> = {}
    ): NodeConfigRow => ({
        ...ROW,
        nodeId: 'admin-node',
        platformSecret: 'admin-secret',
        databaseUrl: 'postgresql://admin:pass@db:5432/admin',
        peerServiceToken: 'peer-token',
        peerServiceTokenExpiresAt: '2026-12-15T00:00:00.000Z',
        swarmConfig:
            ROW.swarmConfig === null
                ? null
                : { ...ROW.swarmConfig, joinToken: 'join-token-1' },
        ...overrides,
    })

    it('overlays only the omitted join token and peer credentials from the admin record', async () => {
        const path = tempPath()
        writeProjection(path, projection())
        const admin = adminRow()
        const records: NodeConfigRecordStore = {
            read: vi.fn(() => Effect.succeed(admin)),
            write: vi.fn(() => Effect.succeed(null)),
        }
        const repository = new ProjectionNodeConfigRepository(readerFor(path), {
            records,
        })

        const row = await Effect.runPromise(repository.find())

        expect(row).toMatchObject({
            nodeId: NODE_ID,
            platformSecret: SECRET_ONE,
            databaseUrl: DATABASE_URL,
            peerServiceToken: 'peer-token',
            peerServiceTokenExpiresAt: '2026-12-15T00:00:00.000Z',
            swarmConfig: {
                mode: 'create',
                policy: 'auto',
                advertiseAddr: null,
                joinToken: 'join-token-1',
                joinAddrs: ['10.0.0.1'],
            },
        })
        expect(records.read).toHaveBeenCalledTimes(1)
        expect(records.write).not.toHaveBeenCalled()
    })

    it('keeps a null projection swarmConfig null and tolerates a silent admin record', async () => {
        const path = tempPath()
        writeProjection(path, {
            ...projection(),
            node: { ...projection().node, swarmConfig: null },
        })
        const records: NodeConfigRecordStore = {
            read: vi.fn(() => Effect.succeed(adminRow())),
            write: vi.fn(() => Effect.succeed(null)),
        }
        const repository = new ProjectionNodeConfigRepository(readerFor(path), {
            records,
        })

        const row = await Effect.runPromise(repository.find())

        expect(row?.swarmConfig).toBeNull()
        expect(row?.peerServiceToken).toBe('peer-token')

        const silentRecords: NodeConfigRecordStore = {
            read: () => Effect.succeed(null),
            write: () => Effect.succeed(null),
        }
        const silentRepository = new ProjectionNodeConfigRepository(
            readerFor(path),
            { records: silentRecords }
        )
        expect(await Effect.runPromise(silentRepository.find())).toEqual({
            ...ROW,
            swarmConfig: null,
        })
    })

    it('delegates upsert to the admin record store and returns its row', async () => {
        const path = tempPath()
        writeProjection(path, projection())
        const stored = adminRow({ nodeId: 'updated-node' })
        const write = vi.fn(
            (_row: Parameters<NodeConfigRecordStore['write']>[0]) =>
                Effect.succeed(stored)
        )
        const records: NodeConfigRecordStore = {
            read: () => Effect.succeed(null),
            write,
        }
        const repository = new ProjectionNodeConfigRepository(readerFor(path), {
            records,
        })
        const data = {
            nodeId: 'updated-node',
            strategy: 'local',
            updatedAt: '2026-12-15T00:00:00.000Z',
        }

        const result = await Effect.runPromise(repository.upsert(data as never))

        expect(result).toBe(stored)
        expect(write).toHaveBeenCalledWith(data)
    })

    it('fails closed when the admin record store cannot persist the upsert', async () => {
        const path = tempPath()
        writeProjection(path, projection())
        const records: NodeConfigRecordStore = {
            read: () => Effect.succeed(null),
            write: () => Effect.succeed(null),
        }
        const repository = new ProjectionNodeConfigRepository(readerFor(path), {
            records,
        })

        await expect(
            Effect.runPromise(
                repository.upsert({
                    nodeId: 'updated-node',
                    strategy: 'local',
                } as never)
            )
        ).rejects.toMatchObject({ _tag: 'LocalDatabaseError' })
    })

    it('ensurePlatformSecret returns an existing secret without writing', async () => {
        const path = tempPath()
        writeProjection(path, projection())
        const records: NodeConfigRecordStore = {
            read: () => Effect.succeed(adminRow()),
            write: vi.fn(() => Effect.succeed(null)),
        }
        const repository = new ProjectionNodeConfigRepository(readerFor(path), {
            records,
        })

        expect(await Effect.runPromise(repository.ensurePlatformSecret())).toBe(
            SECRET_ONE
        )
        expect(records.write).not.toHaveBeenCalled()
    })

    it('ensurePlatformSecret fails closed when the projection has no secret', async () => {
        const path = tempPath()
        writeProjection(path, projection({ purposes: null }))
        const records: NodeConfigRecordStore = {
            read: () => Effect.succeed(adminRow()),
            write: vi.fn(() => Effect.succeed(null)),
        }
        const repository = new ProjectionNodeConfigRepository(readerFor(path), {
            records,
        })

        await expect(
            Effect.runPromise(repository.ensurePlatformSecret())
        ).rejects.toMatchObject({
            _tag: 'LocalDatabaseError',
            operation: 'node secrets projection ensure platform secret',
        })
        expect(records.write).not.toHaveBeenCalled()
    })

    it('fails closed on a missing projection even with an admin record store', async () => {
        const records: NodeConfigRecordStore = {
            read: vi.fn(() => Effect.succeed(adminRow())),
            write: vi.fn(() => Effect.succeed(null)),
        }
        const repository = new ProjectionNodeConfigRepository(
            readerFor(tempPath()),
            { records }
        )

        await expect(
            Effect.runPromise(repository.find())
        ).rejects.toMatchObject({ _tag: 'LocalDatabaseError' })
        expect(records.read).not.toHaveBeenCalled()
    })

    it('keeps secret mutations and mesh-peer updates fail-closed with records', async () => {
        const path = tempPath()
        writeProjection(path, projection())
        const records: NodeConfigRecordStore = {
            read: () => Effect.succeed(adminRow()),
            write: vi.fn(() => Effect.succeed(null)),
        }
        const repository = new ProjectionNodeConfigRepository(readerFor(path), {
            records,
        })

        await expect(
            Effect.runPromise(repository.rotatePlatformSecret())
        ).rejects.toMatchObject({ _tag: 'LocalDatabaseError' })
        await expect(
            Effect.runPromise(repository.retirePlatformSecret(1))
        ).rejects.toMatchObject({ _tag: 'LocalDatabaseError' })
        await expect(
            Effect.runPromise(
                repository.adoptPlatformSecretRing({
                    generation: 2,
                    value: SECRET_TWO,
                    previous: [],
                })
            )
        ).rejects.toMatchObject({ _tag: 'LocalDatabaseError' })
        await expect(
            Effect.runPromise(repository.updateMeshPeers(['wss://x']))
        ).rejects.toMatchObject({ _tag: 'LocalDatabaseError' })
        expect(records.write).not.toHaveBeenCalled()
    })
})

describe('prefer record precedence: projection -> agent -> local SQLite', () => {
    it('answers from the projection without asking the agent or local database', async () => {
        const path = tempPath()
        writeProjection(path, projection())
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            warn: () => Effect.void,
        })
        const agent: NodeConfigRecordStore = {
            read: vi.fn(() => Effect.succeed(localRow('agent-node'))),
            write: vi.fn(() => Effect.succeed(null)),
        }
        const local = fakeLocalDatabase(localRow('local-node'))
        const repository = new NodeConfigRepository.live(
            local.database,
            new ProjectionFirstNodeConfigRecords(reader, agent)
        )

        expect((await Effect.runPromise(repository.find()))?.nodeId).toBe(
            NODE_ID
        )
        expect(agent.read).not.toHaveBeenCalled()
        expect(local.operations).toEqual([])
    })

    it('falls back to the agent when the projection is missing (ENOENT)', async () => {
        const path = tempPath()
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            warn: () => Effect.void,
        })
        const agent: NodeConfigRecordStore = {
            read: vi.fn(() => Effect.succeed(localRow('agent-node'))),
            write: vi.fn(() => Effect.succeed(null)),
        }
        const local = fakeLocalDatabase(localRow('local-node'))
        const repository = new NodeConfigRepository.live(
            local.database,
            new ProjectionFirstNodeConfigRecords(reader, agent)
        )

        expect((await Effect.runPromise(repository.find()))?.nodeId).toBe(
            'agent-node'
        )
        expect(agent.read).toHaveBeenCalledTimes(1)
        expect(local.operations).toEqual([])
    })

    it('falls back to local SQLite when the projection is missing and the agent is silent/timeouts', async () => {
        const path = tempPath()
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            warn: () => Effect.void,
        })
        const neverLink: ClientLink<ClientContext> = {
            call: () => new Promise(() => undefined),
        }
        const agent = agentNodeRecords({
            link: neverLink,
            timeoutMs: 10,
        })
        const local = fakeLocalDatabase(localRow('local-node'))
        const repository = new NodeConfigRepository.live(
            local.database,
            new ProjectionFirstNodeConfigRecords(reader, agent)
        )

        expect((await Effect.runPromise(repository.find()))?.nodeId).toBe(
            'local-node'
        )
        expect(local.operations).toContain('read node_config')
    })

    it('fails closed on an invalid projection without falling through', async () => {
        const path = tempPath()
        writeProjection(path, { ...projection(), v: 3 })
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            warn: () => Effect.void,
        })
        const agent: NodeConfigRecordStore = {
            read: vi.fn(() => Effect.succeed(localRow('agent-node'))),
            write: vi.fn(() => Effect.succeed(null)),
        }
        const local = fakeLocalDatabase(localRow('local-node'))
        const repository = new NodeConfigRepository.live(
            local.database,
            new ProjectionFirstNodeConfigRecords(reader, agent)
        )

        await expect(
            Effect.runPromise(repository.find())
        ).rejects.toMatchObject({ _tag: 'LocalDatabaseError' })
        expect(agent.read).not.toHaveBeenCalled()
        expect(local.operations).toEqual([])
    })

    it('keeps writes on the existing agent/local path and never rewrites the projection', async () => {
        const path = tempPath()
        writeProjection(path, projection())
        const original = JSON.stringify(projection())
        const reader = new NodeSecretsProjectionReader({
            allowLegacyV2: true,
            path,
            warn: () => Effect.void,
        })
        const written: NodeConfigRow[] = []
        const agent: NodeConfigRecordStore = {
            read: () => Effect.succeed(null),
            write: (row) => {
                const result = { ...ROW, ...row, id: 1 }
                written.push(result)
                return Effect.succeed(result)
            },
        }
        const local = fakeLocalDatabase(localRow('local-node'))
        const repository = new NodeConfigRepository.live(
            local.database,
            new ProjectionFirstNodeConfigRecords(reader, agent)
        )

        const upserted = await Effect.runPromise(
            repository.upsert({ nodeId: 'updated', strategy: 'local' } as never)
        )
        expect(upserted.nodeId).toBe('updated')
        expect(written).toHaveLength(1)
        expect(local.operations).toEqual([])
        expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(
            JSON.parse(original)
        )
    })
})
