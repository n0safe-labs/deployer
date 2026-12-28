import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import {
    type MeshNodeConfig,
    meshNodeConfigureInput,
} from '@deployer/node-agent-contracts'
import {
    PROJECTION_APP_PURPOSES,
    PROJECTION_APP_ROLES,
    type ProjectionAppRole,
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
    AgentStore,
    agentStoreOver,
} from '../../../../local/agent-store/agent-store'
import {
    NODE_SECRETS_APPS_DIR,
    NODE_SECRETS_FILE_NAME,
    type NodeSecretsAppProjection,
    type NodeSecretsProjection,
} from '../../../../local/projection/node-secrets-projection'
import { publishStoredNodeSecretsProjection } from '../../../../local/projection/publish-stored-projection'
import { NodeIdentity } from '../../../mesh/services/node-identity.service'

import { NodeState } from './node-state.service'

const roots: string[] = []

const tempSecretsDir = (): string => {
    const root = mkdtempSync(join(tmpdir(), 'node-state-secrets-'))
    roots.push(root)
    return join(root, 'node-secrets')
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, { recursive: true, force: true })
    }
})

/** A node nobody configured yet, with the store of a real (in-memory) database behind it. */
function nodeFixture(nodeId = 'node-a') {
    const store = agentStoreOver(new DatabaseSync(':memory:') as never)
    const secretsDir = tempSecretsDir()
    const state = () => new NodeState.live({ secretsDir })
    const projectionPath = join(secretsDir, NODE_SECRETS_FILE_NAME)
    const provide = <A, E>(
        effect: Effect.Effect<A, E, AgentStore | NodeIdentity>
    ) =>
        effect.pipe(
            Effect.provideService(AgentStore, store),
            Effect.provideService(NodeIdentity, { nodeId })
        )

    return {
        store,
        secretsDir,
        projectionPath,
        state,
        run: <A, E>(effect: Effect.Effect<A, E, AgentStore | NodeIdentity>) =>
            Effect.runPromise(provide(effect)),
        settle: <A, E>(
            effect: Effect.Effect<A, E, AgentStore | NodeIdentity>
        ) =>
            Effect.runPromise(
                provide(effect).pipe(
                    Effect.match({
                        onSuccess: (value) => ({ value }),
                        onFailure: (error) => ({ error }),
                    })
                )
            ),
    }
}

/** The platform node id: chosen by setup (or a CLI), stored in the agent's record, never invented by the agent. */
const PLATFORM_NODE_ID = '0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f60'

const readProjection = (path: string): NodeSecretsProjection =>
    JSON.parse(readFileSync(path, 'utf8')) as NodeSecretsProjection

const appProjectionPath = (secretsDir: string, app: string): string =>
    join(
        secretsDir,
        NODE_SECRETS_APPS_DIR,
        app,
        NODE_SECRETS_FILE_NAME
    )

const readAppProjection = (
    secretsDir: string,
    app: ProjectionAppRole
): NodeSecretsAppProjection =>
    JSON.parse(
        readFileSync(appProjectionPath(secretsDir, app), 'utf8')
    ) as NodeSecretsAppProjection

const projectionPurposes = (rootRing: RootSecretRing) => {
    const derived = derivePurposeKeys(rootRing)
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

type PurposeRingFixture = {
    current: string
    previous: { generation: number; key: string }[]
}

const allProjectionPurposes = (
    rootRing: RootSecretRing
): Record<PurposeName, PurposeRingFixture> => {
    const derived = derivePurposeKeys(rootRing)
    const purposes = {} as Record<PurposeName, PurposeRingFixture>
    for (const purpose of PURPOSE_NAMES) {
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

const sanitizedRootRing = (config: MeshNodeConfig): RootSecretRing | null => {
    if (
        config.platformSecret === null ||
        config.platformSecret.trim().length === 0
    ) {
        return null
    }
    const generation = config.platformSecretGeneration
    const seenGenerations = new Set<number>()
    const previous: { generation: number; value: string }[] = []
    for (const entry of config.platformSecretPrevious) {
        if (
            !Number.isInteger(entry.generation) ||
            entry.generation < 1 ||
            entry.generation >= generation ||
            entry.value.trim().length === 0 ||
            seenGenerations.has(entry.generation)
        ) {
            continue
        }
        seenGenerations.add(entry.generation)
        previous.push({ generation: entry.generation, value: entry.value })
    }
    return {
        generation,
        value: config.platformSecret,
        previous,
    }
}

const expectedPurposes = (config: MeshNodeConfig) => {
    const rootRing = sanitizedRootRing(config)
    return rootRing === null ? null : projectionPurposes(rootRing)
}

const expectedAppPurposes = (
    config: MeshNodeConfig,
    app: ProjectionAppRole
): NodeSecretsAppProjection['purposes'] => {
    const rootRing = sanitizedRootRing(config)
    if (rootRing === null) return {}
    const all = allProjectionPurposes(rootRing)
    const purposes: NodeSecretsAppProjection['purposes'] = {}
    for (const purpose of PROJECTION_APP_PURPOSES[app]) {
        purposes[purpose] = all[purpose]
    }
    return purposes
}

const storedRecord = (
    overrides: Readonly<Record<string, unknown>> = {}
): Record<string, unknown> => ({
    nodeId: PLATFORM_NODE_ID,
    strategy: 'local',
    setupState: 'setup_done',
    deployerVersion: null,
    upgradedAtVersion: null,
    databaseUrl: 'postgres://db',
    databaseProvisioning: null,
    meshUrlsSnapshot: [],
    swarmConfig: null,
    peerServiceToken: null,
    peerServiceTokenExpiresAt: null,
    platformSecret: 'platform-value',
    platformSecretUpdatedAt: null,
    platformSecretGeneration: 1,
    platformSecretPrevious: [],
    scanConfig: null,
    mesh: null,
    postSetupFlags: null,
    configuredAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
})

describe('NodeState', () => {
    it('still reads a record written before the platform secret existed', async () => {
        // The record as an agent wrote it before `platformSecret` existed: the two fields are simply absent.
        const legacy = {
            nodeId: PLATFORM_NODE_ID,
            strategy: 'local',
            setupState: 'setup_done',
            deployerVersion: null,
            upgradedAtVersion: null,
            databaseUrl: null,
            databaseProvisioning: null,
            meshUrlsSnapshot: [],
            swarmConfig: null,
            peerServiceToken: null,
            peerServiceTokenExpiresAt: null,
            scanConfig: null,
            mesh: null,
            postSetupFlags: null,
            configuredAt: '2026-10-01T00:00:00.000Z',
            updatedAt: '2026-10-01T00:00:00.000Z',
        }
        // Put the old shape straight into the agent's store, as an upgrade finds it.
        const store = agentStoreOver(new DatabaseSync(':memory:') as never)
        await Effect.runPromise(
            store.putNodeConfig(JSON.stringify(legacy), Date.now())
        )
        const state = await Effect.runPromise(
            new NodeState.live({ secretsDir: tempSecretsDir() })
                .state()
                .pipe(
                    Effect.provideService(AgentStore, store),
                    Effect.provideService(NodeIdentity, { nodeId: 'n' })
                )
        )
        expect(state.config?.platformSecret).toBeNull()
    })

    it('keeps the platform secret when a patch does not name it', async () => {
        const node = nodeFixture()
        await node.run(
            node.state().configure({
                nodeId: PLATFORM_NODE_ID,
                strategy: 'local',
                platformSecret: 'platform-value',
                platformSecretGeneration: 3,
                platformSecretPrevious: [{ generation: 2, value: 'two' }],
            } as never)
        )

        // What the node door's input schema produces for a patch that names only the setup state.
        const patch = meshNodeConfigureInput.parse({ setupState: 'setup_done' })
        expect(patch).not.toHaveProperty('platformSecret')
        const after = await node.run(node.state().configure(patch))

        expect(after.config).toMatchObject({
            platformSecret: 'platform-value',
            platformSecretGeneration: 3,
            platformSecretPrevious: [{ generation: 2, value: 'two' }],
        })
    })

    it('rotates to a new generation, keeping the old one accepted, and answers no value', async () => {
        const node = nodeFixture()
        await node.run(
            node.state().configure({
                nodeId: PLATFORM_NODE_ID,
                strategy: 'local',
                platformSecret: 'first',
                platformSecretGeneration: 1,
            } as never)
        )

        const rotated = await node.run(node.state().rotatePlatformSecret())
        expect(rotated).toEqual({ generation: 2 })

        const state = await node.run(node.state().state())
        expect(state.config?.platformSecret).not.toBe('first')
        expect(state.config?.platformSecretGeneration).toBe(2)
        expect(state.config?.platformSecretPrevious).toEqual([
            { generation: 1, value: 'first' },
        ])
    })

    it('refuses to rotate a node that is not set up', async () => {
        const node = nodeFixture()
        const outcome = await node.settle(node.state().rotatePlatformSecret())

        expect(outcome).toMatchObject({
            error: { _tag: 'SecretRotationRefused' },
        })
    })

    it('retires an earlier generation and refuses the current one', async () => {
        const node = nodeFixture()
        await node.run(
            node.state().configure({
                nodeId: PLATFORM_NODE_ID,
                strategy: 'local',
                platformSecret: 'three',
                platformSecretGeneration: 3,
                platformSecretPrevious: [
                    { generation: 2, value: 'two' },
                    { generation: 1, value: 'one' },
                ],
            } as never)
        )

        expect(await node.run(node.state().retirePlatformSecret(1))).toEqual({
            generation: 3,
        })
        expect(
            (await node.run(node.state().state())).config
                ?.platformSecretPrevious
        ).toEqual([{ generation: 2, value: 'two' }])
        expect(
            await node.settle(node.state().retirePlatformSecret(3))
        ).toMatchObject({
            error: { _tag: 'SecretRotationRefused' },
        })
    })

    it('reports what the node holds without a value', async () => {
        const node = nodeFixture()
        await node.run(
            node.state().configure({
                nodeId: PLATFORM_NODE_ID,
                strategy: 'local',
                platformSecret: 'platform-value',
            } as never)
        )

        const inventory = await node.run(node.state().secrets())

        expect(inventory.secrets[0]?.fingerprint).toMatch(/^[0-9a-f]{12}$/)
        expect(JSON.stringify(inventory)).not.toContain('platform-value')
    })

    it('reports a running node as unconfigured, with nothing invented', async () => {
        const node = nodeFixture('node-fresh')

        expect(await node.run(node.state().state())).toEqual({
            agentId: 'node-fresh',
            configured: false,
            config: null,
        })
    })

    it('projects only the public facts in statePublic, never a secret', async () => {
        const node = nodeFixture()
        await node.run(
            node.state().configure({
                nodeId: PLATFORM_NODE_ID,
                strategy: 'remote',
                setupState: 'setup_done',
                databaseUrl: 'postgres://db',
                platformSecret: 'platform-value',
                peerServiceToken: 'peer-token',
                swarmConfig: {
                    mode: 'join',
                    policy: 'auto',
                    advertiseAddr: null,
                    joinToken: 'join-secret',
                    joinAddrs: [],
                },
            } as never)
        )

        const publicState = await node.run(node.state().statePublic())

        expect(Object.keys(publicState).sort()).toEqual([
            'agentId',
            'configured',
            'nodeId',
            'setupState',
            'strategy',
        ])
        expect(publicState).toEqual({
            agentId: 'node-a',
            configured: true,
            nodeId: PLATFORM_NODE_ID,
            setupState: 'setup_done',
            strategy: 'remote',
        })
        const serialized = JSON.stringify(publicState)
        for (const secret of [
            'platformSecret',
            'databaseUrl',
            'peerServiceToken',
            'joinToken',
            'swarmConfig',
            // Quoted: `configured` itself contains the substring `config`.
            '"config"',
        ]) {
            expect(serialized).not.toContain(secret)
        }
    })

    it('answers statePublic with nulls on an unconfigured node', async () => {
        const node = nodeFixture('node-fresh')

        const publicState = await node.run(node.state().statePublic())

        expect(Object.keys(publicState).sort()).toEqual([
            'agentId',
            'configured',
            'nodeId',
            'setupState',
            'strategy',
        ])
        expect(publicState).toEqual({
            agentId: 'node-fresh',
            configured: false,
            nodeId: null,
            setupState: null,
            strategy: null,
        })
    })

    it('creates the node by writing its config, and stamps when it was created', async () => {
        const node = nodeFixture()

        const configured = await node.run(
            node.state().configure({
                nodeId: PLATFORM_NODE_ID,
                strategy: 'local',
                swarmConfig: {
                    mode: 'create',
                    policy: 'auto',
                    advertiseAddr: null,
                    joinToken: null,
                    joinAddrs: [],
                },
            })
        )

        expect(configured).toMatchObject({
            agentId: 'node-a',
            configured: true,
            config: {
                nodeId: PLATFORM_NODE_ID,
                strategy: 'local',
                setupState: 'not_started',
                databaseUrl: null,
                meshUrlsSnapshot: [],
                swarmConfig: { mode: 'create' },
                // Nothing invented at boot: the mesh section is empty until something writes it.
                mesh: null,
            },
        })
        expect(configured.config.configuredAt).toBe(configured.config.updatedAt)
        expect((await node.run(node.state().state())).config).toEqual(
            configured.config
        )
    })

    it('patches: a named field replaces the stored one and an absent one keeps its value', async () => {
        const node = nodeFixture()
        await node.run(
            node.state().configure({
                strategy: 'local',
                databaseUrl: 'postgres://db',
            })
        )
        const created = (await node.run(node.state().state())).config

        const patched = await node.run(
            node.state().configure({
                setupState: 'setup_done',
                databaseUrl: 'postgres://other',
            })
        )

        expect(patched.config).toMatchObject({
            setupState: 'setup_done',
            databaseUrl: 'postgres://other',
            strategy: 'local',
            nodeId: null,
        })
        // The creation time survives every later write; only the last-write time moves.
        expect(patched.config.configuredAt).toBe(created?.configuredAt)
    })

    it("stores the node's mesh config, and keeps it across a patch that does not name it", async () => {
        const node = nodeFixture()
        const mesh = {
            nodeServerUrl: 'https://node-a.example.com',
            bootstrapPeers: 'wss://peer-a',
            syncIntervalMs: 10_000,
            trustStrictMinAckRatio: '0.75',
            trustStrictMaxAckAgeSeconds: 300,
            trustStrictRolloutWaveSize: 3,
            trustStrictAutoRollback: true,
            controlEnvelopeTrustRequired: true,
        }

        expect((await node.run(node.state().state())).config).toBeNull()
        const written = await node.run(node.state().configure({ mesh }))
        expect(written.config.mesh).toEqual(mesh)
        expect((await node.run(node.state().state())).config?.mesh).toEqual(
            mesh
        )

        const patched = await node.run(
            node.state().configure({ setupState: 'setup_done' })
        )
        expect(patched.config.mesh).toEqual(mesh)
    })

    it('writes the v2 projection after configure, patch, rotation and retirement', async () => {
        const node = nodeFixture()
        const configured = await node.run(
            node.state().configure({
                nodeId: PLATFORM_NODE_ID,
                strategy: 'local',
                setupState: 'not_started',
                deployerVersion: '1.0.0',
                databaseUrl: 'postgres://db',
                databaseProvisioning: 'local',
                meshUrlsSnapshot: ['wss://peer-a'],
                swarmConfig: {
                    mode: 'join',
                    policy: 'auto',
                    advertiseAddr: null,
                    joinToken: 'join-secret',
                    joinAddrs: ['wss://swarm-peer'],
                },
                peerServiceToken: 'peer-token',
                platformSecret: 'first',
                platformSecretGeneration: 1,
                scanConfig: { autoScan: false, scanners: ['dive'] },
                postSetupFlags: { scanning: 'dismissed' },
            } as never)
        )

        const first = readProjection(node.projectionPath)
        expect(first).toMatchObject({
            v: 2,
            generation: 1,
            nodeId: PLATFORM_NODE_ID,
            databaseUrl: 'postgres://db',
            node: {
                nodeId: PLATFORM_NODE_ID,
                strategy: 'local',
                setupState: 'not_started',
                deployerVersion: '1.0.0',
                databaseProvisioning: 'local',
                meshUrlsSnapshot: ['wss://peer-a'],
                scanConfig: { autoScan: false, scanners: ['dive'] },
                postSetupFlags: { scanning: 'dismissed' },
                swarmConfig: {
                    mode: 'join',
                    policy: 'auto',
                    advertiseAddr: null,
                    joinAddrs: ['wss://swarm-peer'],
                },
                configuredAt: configured.config.configuredAt,
                updatedAt: configured.config.updatedAt,
            },
        })
        const firstPurposes = expectedPurposes(configured.config)
        expect(first.purposes).toEqual(firstPurposes)
        expect(Object.keys(first.purposes ?? {}).sort()).toEqual(
            [...LEGACY_V2_PURPOSE_NAMES].sort()
        )
        expect(first.purposes?.claim.current).toBe(
            derivePurposeKey('first', 'claim', 1)
        )
        const firstSerialized = JSON.stringify(first)
        for (const excluded of [
            'first',
            'join-secret',
            'peer-token',
            'platformSecret',
        ]) {
            expect(firstSerialized).not.toContain(excluded)
        }
        const firstAppPurposes = new Map<
            ProjectionAppRole,
            NodeSecretsAppProjection['purposes']
        >()
        for (const app of PROJECTION_APP_ROLES) {
            const appProjection = readAppProjection(node.secretsDir, app)
            expect(appProjection).toMatchObject({
                v: 3,
                generation: 1,
                nodeId: PLATFORM_NODE_ID,
                app,
                databaseUrl: 'postgres://db',
                node: {
                    nodeId: PLATFORM_NODE_ID,
                    strategy: 'local',
                    setupState: 'not_started',
                    deployerVersion: '1.0.0',
                    databaseProvisioning: 'local',
                    meshUrlsSnapshot: ['wss://peer-a'],
                },
            })
            expect(Object.keys(appProjection.purposes).sort()).toEqual(
                [...PROJECTION_APP_PURPOSES[app]].sort()
            )
            expect(appProjection.purposes).toEqual(
                expectedAppPurposes(configured.config, app)
            )
            firstAppPurposes.set(app, appProjection.purposes)
            const serializedApp = JSON.stringify(appProjection)
            for (const excluded of [
                'first',
                'join-secret',
                'peer-token',
                'platformSecret',
            ]) {
                expect(serializedApp).not.toContain(excluded)
            }
            for (const purpose of PURPOSE_NAMES) {
                if (!PROJECTION_APP_PURPOSES[app].includes(purpose)) {
                    expect(appProjection.purposes).not.toHaveProperty(
                        purpose
                    )
                    expect(serializedApp).not.toContain(
                        derivePurposeKey('first', purpose, 1)
                    )
                }
            }
        }

        const patched = await node.run(
            node.state().configure({
                setupState: 'setup_done',
                databaseUrl: 'postgres://db2',
            })
        )
        const afterPatch = readProjection(node.projectionPath)
        expect(afterPatch.v).toBe(2)
        expect(afterPatch.databaseUrl).toBe('postgres://db2')
        expect(afterPatch.node.setupState).toBe('setup_done')
        expect(afterPatch.node.updatedAt).toBe(patched.config.updatedAt)
        expect(afterPatch.purposes).toEqual(first.purposes)
        for (const app of PROJECTION_APP_ROLES) {
            const appProjection = readAppProjection(node.secretsDir, app)
            expect(appProjection).toMatchObject({
                v: 3,
                generation: 1,
                app,
                databaseUrl: 'postgres://db2',
                node: {
                    setupState: 'setup_done',
                    updatedAt: patched.config.updatedAt,
                },
            })
            expect(Object.keys(appProjection.purposes).sort()).toEqual(
                [...PROJECTION_APP_PURPOSES[app]].sort()
            )
            expect(appProjection.purposes).toEqual(
                firstAppPurposes.get(app)
            )
        }

        const rotated = await node.run(node.state().rotatePlatformSecret())
        expect(rotated).toEqual({ generation: 2 })
        const rotatedState = (await node.run(node.state().state())).config
        if (rotatedState === null) throw new Error('expected a rotated config')
        const afterRotate = readProjection(node.projectionPath)
        expect(afterRotate).toMatchObject({ v: 2, generation: 2 })
        expect(afterRotate.purposes).toEqual(expectedPurposes(rotatedState))
        expect(afterRotate.purposes).not.toEqual(firstPurposes)
        expect(afterRotate.purposes?.claim.current).not.toBe(
            firstPurposes?.claim.current
        )
        for (const purpose of LEGACY_V2_PURPOSE_NAMES) {
            expect(afterRotate.purposes?.[purpose].previous).toEqual([
                {
                    generation: 1,
                    key: derivePurposeKey('first', purpose, 1),
                },
            ])
        }
        const rotatedSerialized = JSON.stringify(afterRotate)
        expect(rotatedSerialized).not.toContain('first')
        expect(rotatedSerialized).not.toContain(
            rotatedState.platformSecret ?? 'unreachable'
        )
        for (const app of PROJECTION_APP_ROLES) {
            const appProjection = readAppProjection(node.secretsDir, app)
            expect(appProjection).toMatchObject({
                v: 3,
                generation: 2,
                nodeId: PLATFORM_NODE_ID,
                app,
            })
            expect(Object.keys(appProjection.purposes).sort()).toEqual(
                [...PROJECTION_APP_PURPOSES[app]].sort()
            )
            expect(appProjection.purposes).toEqual(
                expectedAppPurposes(rotatedState, app)
            )
            for (const purpose of PURPOSE_NAMES) {
                if (!PROJECTION_APP_PURPOSES[app].includes(purpose)) {
                    expect(appProjection.purposes).not.toHaveProperty(
                        purpose
                    )
                    expect(JSON.stringify(appProjection)).not.toContain(
                        derivePurposeKey(
                            rotatedState.platformSecret ?? 'unreachable',
                            purpose,
                            2
                        )
                    )
                    continue
                }
                expect(
                    appProjection.purposes[purpose]?.previous
                ).toEqual([
                    {
                        generation: 1,
                        key: derivePurposeKey('first', purpose, 1),
                    },
                ])
            }
            const appSerialized = JSON.stringify(appProjection)
            expect(appSerialized).not.toContain('first')
            expect(appSerialized).not.toContain(
                rotatedState.platformSecret ?? 'unreachable'
            )
        }

        await node.run(node.state().retirePlatformSecret(1))
        const retiredState = (await node.run(node.state().state())).config
        if (retiredState === null) throw new Error('expected a retired config')
        const afterRetire = readProjection(node.projectionPath)
        expect(afterRetire).toMatchObject({ v: 2, generation: 2 })
        expect(afterRetire.purposes).toEqual(expectedPurposes(retiredState))
        for (const purpose of LEGACY_V2_PURPOSE_NAMES) {
            expect(afterRetire.purposes?.[purpose].previous).toEqual([])
        }
        expect(JSON.stringify(afterRetire)).not.toContain(
            retiredState.platformSecret ?? 'unreachable'
        )
        for (const app of PROJECTION_APP_ROLES) {
            const appProjection = readAppProjection(node.secretsDir, app)
            expect(appProjection).toMatchObject({
                v: 3,
                generation: 2,
                app,
            })
            expect(Object.keys(appProjection.purposes).sort()).toEqual(
                [...PROJECTION_APP_PURPOSES[app]].sort()
            )
            expect(appProjection.purposes).toEqual(
                expectedAppPurposes(retiredState, app)
            )
            for (const purpose of PROJECTION_APP_PURPOSES[app]) {
                expect(
                    appProjection.purposes[purpose]?.previous
                ).toEqual([])
            }
            expect(JSON.stringify(appProjection)).not.toContain(
                retiredState.platformSecret ?? 'unreachable'
            )
        }
    })

    it('writes no projection until the record has a platform node id', async () => {
        const node = nodeFixture()

        await node.run(node.state().configure({ strategy: 'local' }))
        expect(existsSync(node.projectionPath)).toBe(false)
        expect(existsSync(appProjectionPath(node.secretsDir, 'identity'))).toBe(
            false
        )

        await node.run(node.state().configure({ nodeId: PLATFORM_NODE_ID }))
        expect(existsSync(node.projectionPath)).toBe(true)
        expect(existsSync(appProjectionPath(node.secretsDir, 'identity'))).toBe(
            false
        )
    })

    it('surfaces a projection write failure on mutation and leaves the store unchanged', async () => {
        const node = nodeFixture()
        mkdirSync(node.secretsDir, { recursive: true })
        const victim = join(dirname(node.secretsDir), 'victim')
        writeFileSync(victim, 'untouched')
        symlinkSync(victim, node.projectionPath)

        const outcome = await node.settle(
            node.state().configure({
                nodeId: PLATFORM_NODE_ID,
                platformSecret: 'secret-value',
            })
        )

        expect(outcome).toMatchObject({
            error: { _tag: 'NodeSecretsProjectionWriteFailed' },
        })
        expect(readFileSync(victim, 'utf8')).toBe('untouched')
        expect(JSON.stringify(outcome)).not.toContain('secret-value')
        expect(await Effect.runPromise(node.store.nodeConfig())).toBeNull()
    })

    it('surfaces an invalid current generation as a projection write failure and leaves the store unchanged', async () => {
        const node = nodeFixture()

        const outcome = await node.settle(
            node.state().configure({
                nodeId: PLATFORM_NODE_ID,
                platformSecret: 'secret-value',
                platformSecretGeneration: 0,
            })
        )

        expect(outcome).toMatchObject({
            error: { _tag: 'NodeSecretsProjectionWriteFailed' },
        })
        expect(existsSync(node.projectionPath)).toBe(false)
        expect(await Effect.runPromise(node.store.nodeConfig())).toBeNull()
    })

    it('keeps the previous generation when a rotation cannot publish the projection', async () => {
        const node = nodeFixture()
        await node.run(
            node.state().configure({
                nodeId: PLATFORM_NODE_ID,
                strategy: 'local',
                platformSecret: 'before',
                platformSecretGeneration: 1,
            } as never)
        )
        rmSync(node.projectionPath, { force: true })
        const victim = join(dirname(node.secretsDir), 'victim')
        writeFileSync(victim, 'untouched')
        symlinkSync(victim, node.projectionPath)

        const outcome = await node.settle(node.state().rotatePlatformSecret())

        expect(outcome).toMatchObject({
            error: { _tag: 'NodeSecretsProjectionWriteFailed' },
        })
        expect(readFileSync(victim, 'utf8')).toBe('untouched')
        const state = await node.run(node.state().state())
        expect(state.config).toMatchObject({
            platformSecret: 'before',
            platformSecretGeneration: 1,
            platformSecretPrevious: [],
        })
    })

    it('boot hook writes the projection for an existing record', async () => {
        const store = agentStoreOver(new DatabaseSync(':memory:') as never)
        const secretsDir = tempSecretsDir()
        await Effect.runPromise(
            store.putNodeConfig(JSON.stringify(storedRecord()), Date.now())
        )

        await publishStoredNodeSecretsProjection(store, secretsDir)

        const projection = readProjection(
            join(secretsDir, NODE_SECRETS_FILE_NAME)
        )
        expect(projection).toMatchObject({
            v: 2,
            generation: 1,
            nodeId: PLATFORM_NODE_ID,
            databaseUrl: 'postgres://db',
            node: {
                nodeId: PLATFORM_NODE_ID,
                setupState: 'setup_done',
                strategy: 'local',
            },
        })
        expect(projection.purposes).toEqual(
            projectionPurposes({
                generation: 1,
                value: 'platform-value',
                previous: [],
            })
        )
        expect(JSON.stringify(projection)).not.toContain('platform-value')
        const expectedAll = allProjectionPurposes({
            generation: 1,
            value: 'platform-value',
            previous: [],
        })
        for (const app of PROJECTION_APP_ROLES) {
            const appProjection = readAppProjection(secretsDir, app)
            expect(appProjection).toMatchObject({
                v: 3,
                generation: 1,
                app,
                nodeId: PLATFORM_NODE_ID,
            })
            expect(Object.keys(appProjection.purposes).sort()).toEqual(
                [...PROJECTION_APP_PURPOSES[app]].sort()
            )
            const expected: NodeSecretsAppProjection['purposes'] = {}
            for (const purpose of PROJECTION_APP_PURPOSES[app]) {
                expected[purpose] = expectedAll[purpose]
            }
            expect(appProjection.purposes).toEqual(expected)
            expect(JSON.stringify(appProjection)).not.toContain(
                'platform-value'
            )
        }
    })

    it('boot hook writes nothing when no record exists or it has no node id', async () => {
        const store = agentStoreOver(new DatabaseSync(':memory:') as never)
        const secretsDir = tempSecretsDir()

        await publishStoredNodeSecretsProjection(store, secretsDir)
        expect(existsSync(secretsDir)).toBe(false)

        await Effect.runPromise(
            store.putNodeConfig(
                JSON.stringify(storedRecord({ nodeId: null })),
                Date.now()
            )
        )
        await publishStoredNodeSecretsProjection(store, secretsDir)
        expect(existsSync(join(secretsDir, NODE_SECRETS_FILE_NAME))).toBe(false)
    })

    it('boot hook fails closed on an unreadable stored record', async () => {
        const store = agentStoreOver(new DatabaseSync(':memory:') as never)
        const secretsDir = tempSecretsDir()
        await Effect.runPromise(store.putNodeConfig('{ not a config'))

        await expect(
            publishStoredNodeSecretsProjection(store, secretsDir)
        ).rejects.toMatchObject({ _tag: 'NodeConfigUnreadable' })
        expect(existsSync(join(secretsDir, NODE_SECRETS_FILE_NAME))).toBe(false)
    })

    it('refuses to serve a config it cannot read instead of guessing', async () => {
        const store = agentStoreOver(new DatabaseSync(':memory:') as never)
        await Effect.runPromise(store.putNodeConfig('{ not a config'))

        const outcome = await Effect.runPromise(
            new NodeState.live({ secretsDir: tempSecretsDir() }).state().pipe(
                Effect.provideService(AgentStore, store),
                Effect.provideService(NodeIdentity, { nodeId: 'node-a' }),
                Effect.match({
                    onSuccess: (value) => ({ value }),
                    onFailure: (error) => ({ error }),
                })
            )
        )

        expect(outcome).toMatchObject({
            error: { _tag: 'NodeConfigUnreadable' },
        })
    })
})
