import {
    chmodSync,
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import {
    type MeshNodeConfig,
    meshNodeConfigSchema,
} from '@deployer/node-agent-contracts'
import {
    nodeSecretsProjectionV2Schema,
    nodeSecretsProjectionV3Schema,
    parseNodeSecretsProjection,
} from '@deployer/shared/core/modules/node-state/node-secrets-projection'
import {
    PROJECTION_APP_PURPOSES,
    PROJECTION_APP_ROLES,
} from '@deployer/shared/core/modules/node-state/projection-app-roles'
import {
    derivePurposeKey,
    derivePurposeKeys,
    LEGACY_V2_PURPOSE_NAMES,
    PURPOSE_NAMES,
    type PurposeName,
    type RootSecretRing,
} from '@deployer/shared/core/modules/node-state/purpose-keys'

import {
    NODE_SECRETS_APPS_DIR,
    NODE_SECRETS_FILE_NAME,
    NODE_SECRETS_TMP_FILE_NAME,
    buildNodeSecretsAppProjection,
    buildNodeSecretsAppProjections,
    buildNodeSecretsProjection,
    type NodeSecretsAppProjection,
    type NodeSecretsProjection,
    writeNodeSecretsProjection,
} from './node-secrets-projection'

const WRITTEN_AT = '2026-12-14T01:02:03.000Z'
const PLATFORM_NODE_ID = '0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f60'

const roots: string[] = []

const tempRoot = (): string => {
    const root = mkdtempSync(join(tmpdir(), 'node-secrets-projection-'))
    roots.push(root)
    return root
}

const baseConfig = (): MeshNodeConfig =>
    meshNodeConfigSchema.parse({
        nodeId: PLATFORM_NODE_ID,
        strategy: 'local',
        setupState: 'setup_done',
        deployerVersion: '1.2.3',
        upgradedAtVersion: '1.2.2',
        databaseUrl: 'postgres://deployer:db@postgres:5432/deployer',
        databaseProvisioning: 'local',
        meshUrlsSnapshot: ['wss://node-a:3106/mesh/ws'],
        swarmConfig: {
            mode: 'join',
            policy: 'worker',
            advertiseAddr: '10.88.0.2',
            joinToken: 'stored-swarm-join-token',
            joinAddrs: ['wss://peer-a:3106/mesh/ws'],
        },
        peerServiceToken: 'stored-peer-service-token',
        peerServiceTokenExpiresAt: '2027-01-01T00:00:00.000Z',
        platformSecret: 'current-platform-secret',
        platformSecretUpdatedAt: '2026-12-13T00:00:00.000Z',
        platformSecretGeneration: 4,
        platformSecretPrevious: [
            { generation: 3, value: 'generation-three' },
            { generation: 2, value: 'generation-two' },
            { generation: 1, value: 'generation-one' },
        ],
        scanConfig: {
            autoScan: true,
            scanners: ['trivy', 'grype'],
        },
        mesh: {
            nodeServerUrl: 'https://node-a.example.com',
            bootstrapPeers: 'wss://peer-a',
            syncIntervalMs: 10_000,
            trustStrictMinAckRatio: '0.75',
            trustStrictMaxAckAgeSeconds: 300,
            trustStrictRolloutWaveSize: 3,
            trustStrictAutoRollback: true,
            controlEnvelopeTrustRequired: true,
        },
        postSetupFlags: { scanning: 'dismissed' },
        configuredAt: '2026-12-12T00:00:00.000Z',
        updatedAt: '2026-12-13T00:00:00.000Z',
    })

const rootRingOf = (config: MeshNodeConfig): RootSecretRing => ({
    generation: config.platformSecretGeneration,
    value: config.platformSecret ?? '',
    previous: config.platformSecretPrevious
        .filter((entry) => entry.value.trim().length > 0)
        .map((entry) => ({
            generation: entry.generation,
            value: entry.value,
        })),
})

const expectedProjectionPurposes = (ring: RootSecretRing) => {
    const derived = derivePurposeKeys(ring)
    const strip = (purpose: keyof typeof derived) => ({
        current: derived[purpose].current,
        previous: derived[purpose].previous.map((entry) => ({
            generation: entry.generation,
            key: entry.key,
        })),
    })
    return {
        session: strip('session'),
        column: strip('column'),
        claim: strip('claim'),
        ingress: strip('ingress'),
        workload: strip('workload'),
    }
}

const expectedAppPurposes = (
    ring: RootSecretRing,
    app: (typeof PROJECTION_APP_ROLES)[number]
) => {
    const derived = derivePurposeKeys(ring)
    const purposes: Partial<
        Record<
            PurposeName,
            {
                current: string
                previous: { generation: number; key: string }[]
            }
        >
    > = {}
    for (const purpose of PROJECTION_APP_PURPOSES[app]) {
        purposes[purpose] = {
            current: derived[purpose].current,
            previous: derived[purpose].previous.map((entry) => ({
                generation: entry.generation,
                key: entry.key,
            })),
        }
    }
    return purposes
}

const HEX64 = /^[0-9a-f]{64}$/

const settle = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.runPromise(
        effect.pipe(
            Effect.match({
                onSuccess: (value) => ({ value }),
                onFailure: (error) => ({ error }),
            })
        )
    )

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, { recursive: true, force: true })
    }
})

describe('buildNodeSecretsProjection', () => {
    it('builds the v2 contract with exactly the allowed keys and preserves the previous ring order', () => {
        const config = {
            ...baseConfig(),
            edge: {
                provider: 'cloudflare',
                credential: 'edge-credential',
            },
            clusterNode: {
                joinTokenWorker: 'worker-join-token',
                joinTokenManager: 'manager-join-token',
            },
        } as unknown as MeshNodeConfig
        const projection = buildNodeSecretsProjection(config, WRITTEN_AT)

        expect(projection).not.toBeNull()
        if (projection === null) throw new Error('expected a projection')
        expect(Object.keys(projection).sort()).toEqual(
            [
                'v',
                'generation',
                'writtenAt',
                'nodeId',
                'purposes',
                'databaseUrl',
                'node',
            ].sort()
        )
        expect(projection).toMatchObject({
            v: 2,
            generation: 4,
            writtenAt: WRITTEN_AT,
            nodeId: PLATFORM_NODE_ID,
            databaseUrl: 'postgres://deployer:db@postgres:5432/deployer',
        })
        expect(projection).not.toHaveProperty('platformSecret')
        expect(projection).not.toHaveProperty('platformSecretPrevious')

        const purposes = projection.purposes
        if (purposes === null) throw new Error('expected purpose keys')
        expect(Object.keys(purposes).sort()).toEqual(
            [...LEGACY_V2_PURPOSE_NAMES].sort()
        )
        const expected = derivePurposeKeys(rootRingOf(config))
        for (const purpose of LEGACY_V2_PURPOSE_NAMES) {
            const ring = purposes[purpose]
            expect(ring.current).toMatch(HEX64)
            expect(ring.current).toBe(expected[purpose].current)
            expect(ring.previous.map((entry) => entry.generation)).toEqual([
                3, 2, 1,
            ])
            expect(ring.previous).toEqual(
                expected[purpose].previous.map((entry) => ({
                    generation: entry.generation,
                    key: entry.key,
                }))
            )
            for (const entry of ring.previous) {
                expect(entry.key).toMatch(HEX64)
            }
        }

        expect(Object.keys(projection.node).sort()).toEqual(
            [
                'nodeId',
                'strategy',
                'setupState',
                'deployerVersion',
                'upgradedAtVersion',
                'meshUrlsSnapshot',
                'databaseProvisioning',
                'configuredAt',
                'updatedAt',
                'scanConfig',
                'postSetupFlags',
                'swarmConfig',
            ].sort()
        )
        expect(projection.node.swarmConfig).toEqual({
            mode: 'join',
            policy: 'worker',
            advertiseAddr: '10.88.0.2',
            joinAddrs: ['wss://peer-a:3106/mesh/ws'],
        })
        expect(Object.keys(projection.node.swarmConfig ?? {}).sort()).toEqual([
            'advertiseAddr',
            'joinAddrs',
            'mode',
            'policy',
        ])

        const serialized = JSON.stringify(projection)
        for (const excluded of [
            'current-platform-secret',
            'generation-three',
            'generation-two',
            'generation-one',
            'platformSecret',
            'platformSecretPrevious',
            'stored-swarm-join-token',
            'stored-peer-service-token',
            'edge-credential',
            'worker-join-token',
            'manager-join-token',
            'nodeServerUrl',
            'joinToken',
            'peerServiceToken',
            'edge',
            'clusterNode',
        ]) {
            expect(serialized).not.toContain(excluded)
        }
    })

    it('derives distinct keys per purpose and holding one purpose key cannot derive another', () => {
        const projection = buildNodeSecretsProjection(baseConfig(), WRITTEN_AT)
        const purposes = projection?.purposes
        if (!purposes) throw new Error('expected purpose keys')
        const allKeys = LEGACY_V2_PURPOSE_NAMES.flatMap((purpose) => [
            purposes[purpose].current,
            ...purposes[purpose].previous.map((entry) => entry.key),
        ])
        expect(new Set(allKeys).size).toBe(allKeys.length)

        const claimKey = purposes.claim.current
        const derivedColumn = derivePurposeKey(claimKey, 'column', 4)
        expect(derivedColumn).not.toBe(purposes.column.current)
        expect(allKeys).not.toContain(derivedColumn)
        expect(
            derivePurposeKey(purposes.claim.previous[0]?.key ?? '', 'column', 3)
        ).not.toBe(purposes.column.previous[0]?.key)
    })

    it('preserves null public fields, null purposes and a null swarm config', () => {
        const projection = buildNodeSecretsProjection(
            {
                ...baseConfig(),
                deployerVersion: null,
                upgradedAtVersion: null,
                databaseUrl: null,
                databaseProvisioning: null,
                swarmConfig: null,
                platformSecret: null,
                platformSecretPrevious: [],
                scanConfig: null,
                postSetupFlags: null,
                configuredAt: null,
            },
            WRITTEN_AT
        )

        expect(projection).toMatchObject({
            v: 2,
            purposes: null,
            databaseUrl: null,
        })
        expect(projection?.node).toMatchObject({
            deployerVersion: null,
            upgradedAtVersion: null,
            databaseProvisioning: null,
            swarmConfig: null,
            scanConfig: null,
            postSetupFlags: null,
            configuredAt: null,
        })
    })

    it('returns null for an absent record or one without a platform node id', () => {
        expect(buildNodeSecretsProjection(null, WRITTEN_AT)).toBeNull()
        expect(
            buildNodeSecretsProjection(
                { ...baseConfig(), nodeId: null },
                WRITTEN_AT
            )
        ).toBeNull()
    })

    it('normalises an empty platform secret and empty database URL to null, keeping non-empty values exact', () => {
        const empty = buildNodeSecretsProjection(
            { ...baseConfig(), platformSecret: '', databaseUrl: '' },
            WRITTEN_AT
        )
        expect(empty).toMatchObject({
            purposes: null,
            databaseUrl: null,
            node: buildNodeSecretsProjection(baseConfig(), WRITTEN_AT)?.node,
        })

        const blankConfig = {
            ...baseConfig(),
            platformSecret: '   ',
            databaseUrl: ' postgres://db ',
        }
        const blankSecret = buildNodeSecretsProjection(blankConfig, WRITTEN_AT)
        expect(blankSecret).toMatchObject({
            purposes: null,
            databaseUrl: ' postgres://db ',
        })

        const exactConfig = {
            ...baseConfig(),
            platformSecret: ' secret ',
            databaseUrl: 'postgres://db',
        }
        const exact = buildNodeSecretsProjection(exactConfig, WRITTEN_AT)
        expect(exact).toMatchObject({
            databaseUrl: 'postgres://db',
        })
        expect(exact?.purposes).toEqual(
            expectedProjectionPurposes(rootRingOf(exactConfig))
        )
        expect(JSON.stringify(exact)).not.toContain(' secret ')
    })

    it('skips blank previous root values when deriving purpose keys', () => {
        const config: MeshNodeConfig = {
            ...baseConfig(),
            platformSecretPrevious: [
                { generation: 3, value: '   ' },
                { generation: 2, value: 'generation-two' },
            ],
        }
        const projection = buildNodeSecretsProjection(config, WRITTEN_AT)
        const purposes = projection?.purposes
        if (!purposes) throw new Error('expected purpose keys')

        for (const purpose of LEGACY_V2_PURPOSE_NAMES) {
            expect(purposes[purpose].previous).toEqual([
                {
                    generation: 2,
                    key: derivePurposeKey('generation-two', purpose, 2),
                },
            ])
        }
        expect(JSON.stringify(projection)).not.toContain('generation-two')
    })

    it('skips duplicate, non-positive and non-earlier previous entries and produces a valid projection', () => {
        const config = {
            ...baseConfig(),
            platformSecretGeneration: 4,
            platformSecretPrevious: [
                { generation: 3, value: 'generation-three' },
                { generation: 3, value: 'duplicate-three' },
                { generation: 4, value: 'same-as-current' },
                { generation: 5, value: 'ahead-of-current' },
                { generation: 0, value: 'zero-generation' },
                { generation: -1, value: 'negative-generation' },
                { generation: 2, value: 'generation-two' },
                { generation: 1, value: '   ' },
            ],
        }
        const projection = buildNodeSecretsProjection(config, WRITTEN_AT)

        expect(projection).not.toBeNull()
        if (projection === null) throw new Error('expected a projection')
        const purposes = projection.purposes
        if (purposes === null) throw new Error('expected purpose keys')
        for (const purpose of LEGACY_V2_PURPOSE_NAMES) {
            expect(purposes[purpose].previous).toEqual([
                {
                    generation: 3,
                    key: derivePurposeKey('generation-three', purpose, 3),
                },
                {
                    generation: 2,
                    key: derivePurposeKey('generation-two', purpose, 2),
                },
            ])
        }
        expect(() =>
            nodeSecretsProjectionV2Schema.parse(projection)
        ).not.toThrow()
        const serialized = JSON.stringify(projection)
        for (const excluded of [
            'duplicate-three',
            'same-as-current',
            'ahead-of-current',
            'zero-generation',
            'negative-generation',
        ]) {
            expect(serialized).not.toContain(excluded)
        }
    })
})

const appDirectory = (directory: string, app: string): string =>
    join(directory, NODE_SECRETS_APPS_DIR, app)

const appFile = (directory: string, app: string): string =>
    join(appDirectory(directory, app), NODE_SECRETS_FILE_NAME)

const derivedFor = (config: MeshNodeConfig, purpose: PurposeName) =>
    derivePurposeKeys(rootRingOf(config))[purpose]

describe('buildNodeSecretsAppProjection(s)', () => {
    it('builds an exact per-app v3 projection for every role without cross-purpose or root leakage', () => {
        const config = baseConfig()
        const ring = rootRingOf(config)
        const projections = buildNodeSecretsAppProjections(config, WRITTEN_AT)
        expect(projections.map((projection) => projection.app)).toEqual([
            ...PROJECTION_APP_ROLES,
        ])
        for (const app of PROJECTION_APP_ROLES) {
            const projection = buildNodeSecretsAppProjection(
                config,
                app,
                WRITTEN_AT
            )
            if (projection === null) throw new Error('expected app projection')
            expect(projection).toMatchObject({
                v: 3,
                generation: 4,
                writtenAt: WRITTEN_AT,
                nodeId: PLATFORM_NODE_ID,
                app,
                databaseUrl: 'postgres://deployer:db@postgres:5432/deployer',
            })
            expect(projection).not.toHaveProperty('platformSecret')
            expect(projection).not.toHaveProperty('platformSecretPrevious')
            expect(Object.keys(projection.purposes).sort()).toEqual(
                [...PROJECTION_APP_PURPOSES[app]].sort()
            )
            expect(projection.purposes).toEqual(expectedAppPurposes(ring, app))
            expect(Object.keys(projection.node).sort()).toEqual(
                [
                    'nodeId',
                    'strategy',
                    'setupState',
                    'deployerVersion',
                    'upgradedAtVersion',
                    'meshUrlsSnapshot',
                    'databaseProvisioning',
                    'configuredAt',
                    'updatedAt',
                    'scanConfig',
                    'postSetupFlags',
                    'swarmConfig',
                ].sort()
            )
            expect(() =>
                nodeSecretsProjectionV3Schema.parse(projection)
            ).not.toThrow()
            expect(
                parseNodeSecretsProjection(JSON.stringify(projection), {
                    app,
                })
            ).toMatchObject({ ok: true })
            const serialized = JSON.stringify(projection)
            for (const excluded of [
                'current-platform-secret',
                'generation-three',
                'generation-two',
                'generation-one',
                'platformSecret',
                'platformSecretPrevious',
                'stored-swarm-join-token',
                'stored-peer-service-token',
                'nodeServerUrl',
                'joinToken',
            ]) {
                expect(serialized).not.toContain(excluded)
            }
            for (const purpose of PURPOSE_NAMES) {
                if (!PROJECTION_APP_PURPOSES[app].includes(purpose)) {
                    expect(projection.purposes).not.toHaveProperty(purpose)
                    expect(serialized).not.toContain(
                        derivedFor(config, purpose).current
                    )
                }
            }
        }
    })

    it('returns null/[] for absent, incomplete or secret-less records', () => {
        expect(
            buildNodeSecretsAppProjection(null, 'identity', WRITTEN_AT)
        ).toBeNull()
        expect(
            buildNodeSecretsAppProjection(
                { ...baseConfig(), nodeId: null },
                'identity',
                WRITTEN_AT
            )
        ).toBeNull()
        expect(
            buildNodeSecretsAppProjection(
                { ...baseConfig(), platformSecret: null },
                'runtime',
                WRITTEN_AT
            )
        ).toBeNull()
        expect(buildNodeSecretsAppProjections(null, WRITTEN_AT)).toEqual([])
        expect(
            buildNodeSecretsAppProjections(
                { ...baseConfig(), nodeId: null },
                WRITTEN_AT
            )
        ).toEqual([])
        expect(
            buildNodeSecretsAppProjections(
                { ...baseConfig(), platformSecret: '   ' },
                WRITTEN_AT
            )
        ).toEqual([])
    })

    it('sanitizes previous generations per app and throws on invalid generation', () => {
        const config: MeshNodeConfig = {
            ...baseConfig(),
            platformSecretPrevious: [
                { generation: 3, value: 'generation-three' },
                { generation: 3, value: 'duplicate-three' },
                { generation: 4, value: 'same-as-current' },
                { generation: 0, value: 'zero' },
                { generation: 2, value: 'generation-two' },
                { generation: 1, value: '   ' },
            ],
        }
        const projection = buildNodeSecretsAppProjection(
            config,
            'runtime',
            WRITTEN_AT
        )
        if (projection === null) throw new Error('expected app projection')
        const validRing: RootSecretRing = {
            generation: 4,
            value: config.platformSecret ?? '',
            previous: [
                { generation: 3, value: 'generation-three' },
                { generation: 2, value: 'generation-two' },
            ],
        }
        expect(projection.purposes).toEqual(
            expectedAppPurposes(validRing, 'runtime')
        )
        expect(JSON.stringify(projection)).not.toContain('duplicate-three')
        expect(() =>
            buildNodeSecretsAppProjection(
                { ...baseConfig(), platformSecretGeneration: 0 },
                'runtime',
                WRITTEN_AT
            )
        ).toThrowError(/generation/)
    })
})

describe('writeNodeSecretsProjection', () => {
    it('writes the v2 projection atomically with owner-only modes and no temporary file left', async () => {
        const directory = join(tempRoot(), 'node-secrets')
        mkdirSync(directory, { recursive: true, mode: 0o755 })
        chmodSync(directory, 0o755)
        const file = join(directory, NODE_SECRETS_FILE_NAME)
        const tmp = join(directory, NODE_SECRETS_TMP_FILE_NAME)

        const first = baseConfig()
        await Effect.runPromise(
            writeNodeSecretsProjection(directory, first, WRITTEN_AT)
        )
        expect(statSync(directory).mode & 0o777).toBe(0o700)
        expect(statSync(file).mode & 0o777).toBe(0o600)
        expect(existsSync(tmp)).toBe(false)

        const second = {
            ...baseConfig(),
            platformSecret: 'next-platform-secret',
            platformSecretGeneration: 5,
            swarmConfig: null,
        }
        await Effect.runPromise(
            writeNodeSecretsProjection(directory, second, WRITTEN_AT)
        )

        expect(existsSync(tmp)).toBe(false)
        expect(statSync(directory).mode & 0o777).toBe(0o700)
        expect(statSync(file).mode & 0o777).toBe(0o600)
        const onDisk = JSON.parse(
            readFileSync(file, 'utf8')
        ) as NodeSecretsProjection
        expect(onDisk).toEqual(buildNodeSecretsProjection(second, WRITTEN_AT))
        expect(onDisk).toMatchObject({
            v: 2,
            generation: 5,
            nodeId: PLATFORM_NODE_ID,
        })
        expect(onDisk.purposes?.claim.current).toBe(
            derivePurposeKey('next-platform-secret', 'claim', 5)
        )
        expect(JSON.stringify(onDisk)).not.toContain('next-platform-secret')
    })

    it('uses the current time as an ISO writtenAt when none is supplied', () => {
        const projection = buildNodeSecretsProjection(baseConfig())

        expect(projection?.writtenAt).toMatch(
            /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
        )
    })

    it('refuses to write through a symlink at the final path and leaves its target untouched', async () => {
        const root = tempRoot()
        const directory = join(root, 'node-secrets')
        mkdirSync(directory, { recursive: true })
        const victim = join(root, 'victim')
        writeFileSync(victim, 'untouched')
        const file = join(directory, NODE_SECRETS_FILE_NAME)
        symlinkSync(victim, file)

        const outcome = await settle(
            writeNodeSecretsProjection(directory, baseConfig(), WRITTEN_AT)
        )

        expect(outcome).toMatchObject({
            error: { _tag: 'NodeSecretsProjectionWriteFailed' },
        })
        expect(readFileSync(victim, 'utf8')).toBe('untouched')
        expect(lstatSync(file).isSymbolicLink()).toBe(true)
        expect(existsSync(join(directory, NODE_SECRETS_TMP_FILE_NAME))).toBe(
            false
        )
        expect(JSON.stringify(outcome)).not.toContain('current-platform-secret')
    })

    it('refuses to write through a symlink at the temporary path and leaves its target untouched', async () => {
        const root = tempRoot()
        const directory = join(root, 'node-secrets')
        mkdirSync(directory, { recursive: true })
        const victim = join(root, 'victim')
        writeFileSync(victim, 'untouched')
        const tmp = join(directory, NODE_SECRETS_TMP_FILE_NAME)
        symlinkSync(victim, tmp)

        const outcome = await settle(
            writeNodeSecretsProjection(directory, baseConfig(), WRITTEN_AT)
        )

        expect(outcome).toMatchObject({
            error: { _tag: 'NodeSecretsProjectionWriteFailed' },
        })
        expect(readFileSync(victim, 'utf8')).toBe('untouched')
        expect(existsSync(tmp)).toBe(false)
        expect(existsSync(join(directory, NODE_SECRETS_FILE_NAME))).toBe(false)
    })

    it('removes the temporary file and leaves no partial final file when publish fails', async () => {
        const directory = join(tempRoot(), 'node-secrets')
        const file = join(directory, NODE_SECRETS_FILE_NAME)
        mkdirSync(file, { recursive: true })

        const outcome = await settle(
            writeNodeSecretsProjection(directory, baseConfig(), WRITTEN_AT)
        )

        expect(outcome).toMatchObject({
            error: { _tag: 'NodeSecretsProjectionWriteFailed' },
        })
        expect(lstatSync(file).isDirectory()).toBe(true)
        expect(existsSync(join(directory, NODE_SECRETS_TMP_FILE_NAME))).toBe(
            false
        )
    })

    it('fails with NodeSecretsProjectionWriteFailed for an invalid current generation without writing', async () => {
        for (const generation of [0, -1, 1.5, Number.NaN]) {
            const directory = join(
                tempRoot(),
                `node-secrets-${String(generation).replace('.', '_')}`
            )
            const outcome = await settle(
                writeNodeSecretsProjection(
                    directory,
                    {
                        ...baseConfig(),
                        platformSecretGeneration: generation,
                    },
                    WRITTEN_AT
                )
            )

            expect(outcome).toMatchObject({
                error: { _tag: 'NodeSecretsProjectionWriteFailed' },
            })
            expect(existsSync(directory)).toBe(false)
        }
    })

    it('skips an absent record and an incomplete record without creating a file or directory', async () => {
        const directory = join(tempRoot(), 'node-secrets')

        const absent = await Effect.runPromise(
            writeNodeSecretsProjection(directory, null, WRITTEN_AT)
        )
        expect(absent).toEqual({ written: false, reason: 'no-record' })
        expect(existsSync(directory)).toBe(false)

        const incomplete = await Effect.runPromise(
            writeNodeSecretsProjection(
                directory,
                { ...baseConfig(), nodeId: null },
                WRITTEN_AT
            )
        )
        expect(incomplete).toEqual({
            written: false,
            reason: 'incomplete-record',
        })
        expect(existsSync(directory)).toBe(false)
        expect(existsSync(join(directory, NODE_SECRETS_APPS_DIR))).toBe(false)
    })

    it('writes the legacy v2 file plus every per-app v3 file with owner-only modes and exact purposes', async () => {
        const directory = join(tempRoot(), 'node-secrets')
        const config = baseConfig()
        const ring = rootRingOf(config)

        const result = await Effect.runPromise(
            writeNodeSecretsProjection(directory, config, WRITTEN_AT)
        )
        expect(result.written).toBe(true)
        if (!result.written) throw new Error('expected written')
        expect(result.projection).toEqual(
            buildNodeSecretsProjection(config, WRITTEN_AT)
        )
        expect(statSync(directory).mode & 0o777).toBe(0o700)
        const legacyPath = join(directory, NODE_SECRETS_FILE_NAME)
        expect(statSync(legacyPath).mode & 0o777).toBe(0o600)
        expect(existsSync(join(directory, NODE_SECRETS_TMP_FILE_NAME))).toBe(
            false
        )
        const legacyOnDisk = JSON.parse(
            readFileSync(legacyPath, 'utf8')
        ) as NodeSecretsProjection
        expect(legacyOnDisk.v).toBe(2)
        expect(Object.keys(legacyOnDisk.purposes ?? {}).sort()).toEqual(
            [...LEGACY_V2_PURPOSE_NAMES].sort()
        )

        for (const app of PROJECTION_APP_ROLES) {
            const appDir = appDirectory(directory, app)
            const file = appFile(directory, app)
            expect(statSync(appDir).mode & 0o777).toBe(0o700)
            expect(statSync(file).mode & 0o777).toBe(0o600)
            expect(
                existsSync(join(appDir, NODE_SECRETS_TMP_FILE_NAME))
            ).toBe(false)
            const onDisk = JSON.parse(
                readFileSync(file, 'utf8')
            ) as NodeSecretsAppProjection
            expect(onDisk).toEqual(
                buildNodeSecretsAppProjection(config, app, WRITTEN_AT)
            )
            expect(onDisk).toMatchObject({
                v: 3,
                generation: 4,
                app,
                nodeId: PLATFORM_NODE_ID,
            })
            expect(Object.keys(onDisk.purposes).sort()).toEqual(
                [...PROJECTION_APP_PURPOSES[app]].sort()
            )
            expect(onDisk.purposes).toEqual(expectedAppPurposes(ring, app))
            expect(JSON.stringify(onDisk)).not.toContain(
                'current-platform-secret'
            )
            expect(JSON.stringify(onDisk)).not.toContain(
                'stored-swarm-join-token'
            )
        }
    })

    it('updates every app file atomically across rotation and retirement', async () => {
        const directory = join(tempRoot(), 'node-secrets')
        const first = baseConfig()
        await Effect.runPromise(
            writeNodeSecretsProjection(directory, first, WRITTEN_AT)
        )

        const rotated: MeshNodeConfig = {
            ...baseConfig(),
            platformSecret: 'next-platform-secret',
            platformSecretGeneration: 5,
            platformSecretPrevious: [
                { generation: 4, value: 'current-platform-secret' },
                { generation: 3, value: 'generation-three' },
            ],
        }
        await Effect.runPromise(
            writeNodeSecretsProjection(directory, rotated, WRITTEN_AT)
        )
        for (const app of PROJECTION_APP_ROLES) {
            const onDisk = JSON.parse(
                readFileSync(appFile(directory, app), 'utf8')
            ) as NodeSecretsAppProjection
            expect(onDisk.generation).toBe(5)
            expect(Object.keys(onDisk.purposes).sort()).toEqual(
                [...PROJECTION_APP_PURPOSES[app]].sort()
            )
            expect(onDisk.purposes).toEqual(
                expectedAppPurposes(rootRingOf(rotated), app)
            )
            for (const purpose of PROJECTION_APP_PURPOSES[app]) {
                expect(onDisk.purposes[purpose]?.previous).toEqual([
                    {
                        generation: 4,
                        key: derivePurposeKey(
                            'current-platform-secret',
                            purpose,
                            4
                        ),
                    },
                    {
                        generation: 3,
                        key: derivePurposeKey(
                            'generation-three',
                            purpose,
                            3
                        ),
                    },
                ])
            }
            expect(JSON.stringify(onDisk)).not.toContain(
                'next-platform-secret'
            )
        }

        const retired: MeshNodeConfig = {
            ...rotated,
            platformSecretPrevious: [
                { generation: 4, value: 'current-platform-secret' },
            ],
        }
        await Effect.runPromise(
            writeNodeSecretsProjection(directory, retired, WRITTEN_AT)
        )
        for (const app of PROJECTION_APP_ROLES) {
            const onDisk = JSON.parse(
                readFileSync(appFile(directory, app), 'utf8')
            ) as NodeSecretsAppProjection
            expect(onDisk.purposes).toEqual(
                expectedAppPurposes(rootRingOf(retired), app)
            )
            for (const purpose of PROJECTION_APP_PURPOSES[app]) {
                expect(onDisk.purposes[purpose]?.previous).toEqual([
                    {
                        generation: 4,
                        key: derivePurposeKey(
                            'current-platform-secret',
                            purpose,
                            4
                        ),
                    },
                ])
            }
            expect(
                existsSync(
                    join(appDirectory(directory, app), NODE_SECRETS_TMP_FILE_NAME)
                )
            ).toBe(false)
        }
    })

    it('refuses a symlink at an app target before writing anything, including on rotation', async () => {
        const root = tempRoot()
        const directory = join(root, 'node-secrets')
        const victim = join(root, 'victim')
        writeFileSync(victim, 'untouched')
        const identityPath = appFile(directory, 'identity')
        mkdirSync(appDirectory(directory, 'identity'), { recursive: true })
        mkdirSync(join(directory, NODE_SECRETS_APPS_DIR), { recursive: true })
        symlinkSync(victim, identityPath)

        const freshOutcome = await settle(
            writeNodeSecretsProjection(directory, baseConfig(), WRITTEN_AT)
        )
        expect(freshOutcome).toMatchObject({
            error: { _tag: 'NodeSecretsProjectionWriteFailed' },
        })
        expect(readFileSync(victim, 'utf8')).toBe('untouched')
        expect(lstatSync(identityPath).isSymbolicLink()).toBe(true)
        expect(existsSync(join(directory, NODE_SECRETS_FILE_NAME))).toBe(false)
        expect(existsSync(appFile(directory, 'health'))).toBe(false)
        expect(existsSync(appFile(directory, 'runtime'))).toBe(false)
        expect(JSON.stringify(freshOutcome)).not.toContain(
            'current-platform-secret'
        )

        // A pre-existing valid set stays fully on the old generation when a
        // later rotation hits a symlink at an app target.
        const validDirectory = join(root, 'node-secrets-valid')
        const oldConfig = baseConfig()
        await Effect.runPromise(
            writeNodeSecretsProjection(validDirectory, oldConfig, WRITTEN_AT)
        )
        const oldLegacy = readFileSync(
            join(validDirectory, NODE_SECRETS_FILE_NAME),
            'utf8'
        )
        const oldRuntime = readFileSync(
            appFile(validDirectory, 'runtime'),
            'utf8'
        )
        const linkPath = appFile(validDirectory, 'bff')
        rmSync(linkPath)
        symlinkSync(victim, linkPath)
        const rotateOutcome = await settle(
            writeNodeSecretsProjection(
                validDirectory,
                {
                    ...baseConfig(),
                    platformSecret: 'rotated-secret',
                    platformSecretGeneration: 5,
                    platformSecretPrevious: [
                        { generation: 4, value: 'current-platform-secret' },
                    ],
                },
                WRITTEN_AT
            )
        )
        expect(rotateOutcome).toMatchObject({
            error: { _tag: 'NodeSecretsProjectionWriteFailed' },
        })
        expect(
            readFileSync(join(validDirectory, NODE_SECRETS_FILE_NAME), 'utf8')
        ).toBe(oldLegacy)
        expect(readFileSync(appFile(validDirectory, 'runtime'), 'utf8')).toBe(
            oldRuntime
        )
        expect(readFileSync(victim, 'utf8')).toBe('untouched')
        expect(lstatSync(linkPath).isSymbolicLink()).toBe(true)
        expect(JSON.stringify(rotateOutcome)).not.toContain('rotated-secret')
    })

    it('writes only the legacy file when the record holds no platform secret', async () => {
        const directory = join(tempRoot(), 'node-secrets')

        await Effect.runPromise(
            writeNodeSecretsProjection(
                directory,
                {
                    ...baseConfig(),
                    platformSecret: null,
                    platformSecretPrevious: [],
                },
                WRITTEN_AT
            )
        )

        const legacy = JSON.parse(
            readFileSync(join(directory, NODE_SECRETS_FILE_NAME), 'utf8')
        ) as NodeSecretsProjection
        expect(legacy).toMatchObject({ v: 2, purposes: null })
        expect(existsSync(join(directory, NODE_SECRETS_APPS_DIR))).toBe(false)
    })
})
