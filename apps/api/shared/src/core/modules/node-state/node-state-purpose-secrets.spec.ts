import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    LocalDatabaseError,
    type NodeConfigRepositoryShape,
} from '@deployer/node-state'

import {
    nodeConfigRowFromProjection,
    type NodeSecretsProjection,
    type NodeSecretsProjectionReader,
    type NodeSecretsProjectionReadResult,
    type NodeSecretsProjectionV1,
    type NodeSecretsProjectionV2,
    type NodeSecretsProjectionV3,
} from './node-secrets-projection'
import { NodeStatePurposeSecrets } from './node-state-purpose-secrets'
import { PROJECTION_APP_PURPOSES } from './projection-app-roles'
import {
    derivePurposeKeyRing,
    LEGACY_V2_PURPOSE_NAMES,
    PURPOSE_NAMES,
    type PurposeName,
    type RootSecretRing,
} from './purpose-keys'
import { PurposeSecrets } from './purpose-secrets'

const NODE_ID = '0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f60'
const ROOT_ONE = 'root-one-secret-0123456789abcdef'
const ROOT_TWO = 'root-two-secret-fedcba9876543210'
const KEYS: Record<PurposeName, string> = {
    session: '1'.repeat(64),
    column: '2'.repeat(64),
    claim: '3'.repeat(64),
    ingress: '4'.repeat(64),
    workload: '5'.repeat(64),
    backup: '6'.repeat(64),
    sso: '7'.repeat(64),
    'sso-legacy': '8'.repeat(64),
}
const NEXT_CLAIM = 'a'.repeat(64)
const NEXT_COLUMN = 'b'.repeat(64)

type PublicNode = NodeSecretsProjectionV2['node']
const publicNode = (): PublicNode => ({
    nodeId: NODE_ID,
    strategy: 'local',
    setupState: 'setup_done',
    deployerVersion: null,
    upgradedAtVersion: null,
    meshUrlsSnapshot: [],
    databaseProvisioning: null,
    configuredAt: null,
    updatedAt: '2026-12-14T00:01:00.000Z',
    scanConfig: null,
    postSetupFlags: null,
    swarmConfig: null,
})

const v2Projection = (
    overrides: Partial<NodeSecretsProjectionV2> = {}
): NodeSecretsProjectionV2 => ({
    v: 2,
    generation: 1,
    writtenAt: '2026-12-14T00:00:00.000Z',
    nodeId: NODE_ID,
    purposes: {
        session: { current: KEYS.session, previous: [] },
        column: { current: KEYS.column, previous: [] },
        claim: { current: KEYS.claim, previous: [] },
        ingress: { current: KEYS.ingress, previous: [] },
        workload: { current: KEYS.workload, previous: [] },
    },
    databaseUrl: null,
    node: publicNode(),
    ...overrides,
})

const v1Projection = (
    overrides: Partial<NodeSecretsProjectionV1> = {}
): NodeSecretsProjectionV1 => ({
    v: 1,
    generation: 1,
    writtenAt: '2026-12-14T00:00:00.000Z',
    nodeId: NODE_ID,
    platformSecret: ROOT_ONE,
    platformSecretPrevious: [],
    databaseUrl: null,
    node: publicNode(),
    ...overrides,
})

const v3Projection = (
    app: NodeSecretsProjectionV3['app'] = 'runtime',
    overrides: Partial<NodeSecretsProjectionV3> = {}
): NodeSecretsProjectionV3 => {
    const purposes: NodeSecretsProjectionV3['purposes'] = {}
    for (const purpose of PROJECTION_APP_PURPOSES[app]) {
        purposes[purpose] = { current: KEYS[purpose], previous: [] }
    }
    return {
        v: 3,
        generation: 1,
        writtenAt: '2026-12-14T00:00:00.000Z',
        nodeId: NODE_ID,
        app,
        purposes,
        databaseUrl: null,
        node: publicNode(),
        ...overrides,
    }
}

const found = (
    projection: NodeSecretsProjection
): NodeSecretsProjectionReadResult => ({
    kind: 'found',
    projection,
    row: nodeConfigRowFromProjection(projection),
})

const repositoryWith = (
    ring: RootSecretRing | null,
    options: { readonly fail?: boolean } = {}
) => {
    const platformSecretRing = vi.fn(() =>
        options.fail === true
            ? Effect.fail(
                  new LocalDatabaseError({
                      operation: 'read node_config',
                      reason: 'unavailable',
                  })
              )
            : Effect.succeed(ring)
    )
    return {
        repository: {
            platformSecretRing,
        } as unknown as NodeConfigRepositoryShape,
        platformSecretRing,
    }
}

const readerWith = (result: NodeSecretsProjectionReadResult | 'fail') => {
    const read = vi.fn(() =>
        result === 'fail'
            ? Effect.fail(
                  new LocalDatabaseError({
                      operation: 'read node secrets projection',
                      reason: 'projection file is not valid JSON',
                  })
              )
            : Effect.succeed(result)
    )
    return {
        reader: { read } as unknown as NodeSecretsProjectionReader,
        read,
    }
}

describe('NodeStatePurposeSecrets: off mode', () => {
    it('maps legacy purposes to the raw root ring and derives column/ingress/workload/sso-legacy', async () => {
        const root: RootSecretRing = {
            generation: 2,
            value: ROOT_TWO,
            previous: [{ generation: 1, value: ROOT_ONE }],
        }
        const { repository, platformSecretRing } = repositoryWith(root)
        const { reader, read } = readerWith({
            kind: 'missing',
        })
        const secrets = new NodeStatePurposeSecrets(repository, reader, 'off')
        const legacyRing = {
            generation: 2,
            current: ROOT_TWO,
            previous: [{ generation: 1, key: ROOT_ONE }],
        }

        for (const purpose of PURPOSE_NAMES) {
            const expected =
                purpose === 'column' ||
                purpose === 'ingress' ||
                purpose === 'workload' ||
                purpose === 'sso-legacy'
                    ? derivePurposeKeyRing(root, purpose)
                    : legacyRing
            await expect(
                Effect.runPromise(secrets.ring(purpose))
            ).resolves.toEqual(expected)
            await expect(Effect.runPromise(secrets.get(purpose))).resolves.toBe(
                expected.current
            )
            await expect(
                Effect.runPromise(secrets.accepted(purpose))
            ).resolves.toEqual([
                expected.current,
                ...expected.previous.map((entry) => entry.key),
            ])
        }
        expect(read).not.toHaveBeenCalled()
        expect(platformSecretRing).toHaveBeenCalledTimes(
            PURPOSE_NAMES.length * 3
        )
    })

    it('returns null/[] when the node has no secret or the repository fails', async () => {
        const missing = repositoryWith(null)
        const { reader } = readerWith({ kind: 'missing' })
        const noSecret = new NodeStatePurposeSecrets(
            missing.repository,
            reader,
            'off'
        )
        await expect(
            Effect.runPromise(noSecret.ring('claim'))
        ).resolves.toBeNull()
        await expect(
            Effect.runPromise(noSecret.get('claim'))
        ).resolves.toBeNull()
        await expect(
            Effect.runPromise(noSecret.accepted('claim'))
        ).resolves.toEqual([])

        const failing = repositoryWith(null, { fail: true })
        const failed = new NodeStatePurposeSecrets(
            failing.repository,
            reader,
            'off'
        )
        await expect(
            Effect.runPromise(failed.get('column'))
        ).resolves.toBeNull()
        await expect(
            Effect.runPromise(failed.accepted('column'))
        ).resolves.toEqual([])
    })
})

describe('NodeStatePurposeSecrets: prefer mode', () => {
    it('reads projection v2 first and exposes each direct purpose ring', async () => {
        const projection = v2Projection()
        const { repository, platformSecretRing } = repositoryWith({
            generation: 1,
            value: ROOT_ONE,
            previous: [],
        })
        const { reader, read } = readerWith(found(projection))
        const secrets = new NodeStatePurposeSecrets(
            repository,
            reader,
            'prefer'
        )

        for (const purpose of LEGACY_V2_PURPOSE_NAMES) {
            await expect(
                Effect.runPromise(secrets.ring(purpose))
            ).resolves.toEqual({
                generation: 1,
                current: KEYS[purpose],
                previous: [],
            })
            await expect(Effect.runPromise(secrets.get(purpose))).resolves.toBe(
                KEYS[purpose]
            )
            await expect(
                Effect.runPromise(secrets.accepted(purpose))
            ).resolves.toEqual([KEYS[purpose]])
        }
        // ring + get + accepted per direct purpose.
        expect(read).toHaveBeenCalledTimes(LEGACY_V2_PURPOSE_NAMES.length * 3)
        expect(platformSecretRing).not.toHaveBeenCalled()
    })

    it('maps v2 legacy backup to claim and sso to session, with sso-legacy fail-closed', async () => {
        const { repository, platformSecretRing } = repositoryWith({
            generation: 1,
            value: ROOT_ONE,
            previous: [],
        })
        const { reader } = readerWith(found(v2Projection()))
        const secrets = new NodeStatePurposeSecrets(
            repository,
            reader,
            'prefer'
        )

        await expect(
            Effect.runPromise(secrets.ring('backup'))
        ).resolves.toEqual({ generation: 1, current: KEYS.claim, previous: [] })
        await expect(Effect.runPromise(secrets.get('backup'))).resolves.toBe(
            KEYS.claim
        )
        await expect(
            Effect.runPromise(secrets.accepted('sso'))
        ).resolves.toEqual([KEYS.session])
        await expect(
            Effect.runPromise(secrets.ring('sso-legacy'))
        ).resolves.toBeNull()
        await expect(
            Effect.runPromise(secrets.get('sso-legacy'))
        ).resolves.toBeNull()
        await expect(
            Effect.runPromise(secrets.accepted('sso-legacy'))
        ).resolves.toEqual([])
        expect(platformSecretRing).not.toHaveBeenCalled()
    })

    it('observes rotation and keeps previous keys in order', async () => {
        let current = v2Projection()
        const read = vi.fn(() => Effect.succeed(found(current)))
        const { repository, platformSecretRing } = repositoryWith(null)
        const secrets = new NodeStatePurposeSecrets(
            repository,
            { read } as unknown as NodeSecretsProjectionReader,
            'prefer'
        )

        await expect(
            Effect.runPromise(secrets.accepted('claim'))
        ).resolves.toEqual([KEYS.claim])

        current = v2Projection({
            generation: 3,
            purposes: {
                session: { current: KEYS.session, previous: [] },
                column: {
                    current: NEXT_COLUMN,
                    previous: [
                        { generation: 2, key: KEYS.column },
                        { generation: 1, key: 'c'.repeat(64) },
                    ],
                },
                claim: {
                    current: NEXT_CLAIM,
                    previous: [
                        { generation: 2, key: KEYS.claim },
                        { generation: 1, key: 'd'.repeat(64) },
                    ],
                },
                ingress: { current: KEYS.ingress, previous: [] },
                workload: { current: KEYS.workload, previous: [] },
            },
        })

        await expect(Effect.runPromise(secrets.get('claim'))).resolves.toBe(
            NEXT_CLAIM
        )
        await expect(
            Effect.runPromise(secrets.accepted('claim'))
        ).resolves.toEqual([NEXT_CLAIM, KEYS.claim, 'd'.repeat(64)])
        await expect(
            Effect.runPromise(secrets.ring('column'))
        ).resolves.toEqual({
            generation: 3,
            current: NEXT_COLUMN,
            previous: [
                { generation: 2, key: KEYS.column },
                { generation: 1, key: 'c'.repeat(64) },
            ],
        })
        expect(platformSecretRing).not.toHaveBeenCalled()
    })

    it('maps legacy projection v1 to the raw root ring for non-column purposes and derives column', async () => {
        const { repository, platformSecretRing } = repositoryWith(null)
        const { reader } = readerWith(
            found(
                v1Projection({
                    generation: 2,
                    platformSecret: ROOT_TWO,
                    platformSecretPrevious: [
                        { generation: 1, value: ROOT_ONE },
                    ],
                })
            )
        )
        const secrets = new NodeStatePurposeSecrets(
            repository,
            reader,
            'prefer'
        )
        const rootRing: RootSecretRing = {
            generation: 2,
            value: ROOT_TWO,
            previous: [{ generation: 1, value: ROOT_ONE }],
        }
        const legacyRing = {
            generation: 2,
            current: ROOT_TWO,
            previous: [{ generation: 1, key: ROOT_ONE }],
        }

        for (const purpose of PURPOSE_NAMES) {
            const expected =
                purpose === 'column' ||
                purpose === 'ingress' ||
                purpose === 'workload' ||
                purpose === 'sso-legacy'
                    ? derivePurposeKeyRing(rootRing, purpose)
                    : legacyRing
            await expect(Effect.runPromise(secrets.get(purpose))).resolves.toBe(
                expected.current
            )
            await expect(
                Effect.runPromise(secrets.accepted(purpose))
            ).resolves.toEqual([
                expected.current,
                ...expected.previous.map((entry) => entry.key),
            ])
        }
        expect(platformSecretRing).not.toHaveBeenCalled()
    })

    it('falls back to the legacy root rings only when the projection is missing', async () => {
        const root: RootSecretRing = {
            generation: 1,
            value: ROOT_ONE,
            previous: [],
        }
        const { repository, platformSecretRing } = repositoryWith(root)
        const { reader } = readerWith({ kind: 'missing' })
        const secrets = new NodeStatePurposeSecrets(
            repository,
            reader,
            'prefer'
        )
        const columnRing = derivePurposeKeyRing(root, 'column')

        await expect(
            Effect.runPromise(secrets.ring('column'))
        ).resolves.toEqual(columnRing)
        await expect(Effect.runPromise(secrets.get('column'))).resolves.toBe(
            columnRing.current
        )
        await expect(Effect.runPromise(secrets.get('session'))).resolves.toBe(
            ROOT_ONE
        )
        await expect(Effect.runPromise(secrets.get('backup'))).resolves.toBe(
            ROOT_ONE
        )
        await expect(Effect.runPromise(secrets.get('sso'))).resolves.toBe(
            ROOT_ONE
        )
        await expect(Effect.runPromise(secrets.get('ingress'))).resolves.toBe(
            derivePurposeKeyRing(root, 'ingress').current
        )
        await expect(
            Effect.runPromise(secrets.get('sso-legacy'))
        ).resolves.toBe(derivePurposeKeyRing(root, 'sso-legacy').current)
        await expect(
            Effect.runPromise(secrets.accepted('workload'))
        ).resolves.toEqual([derivePurposeKeyRing(root, 'workload').current])
        expect(platformSecretRing).toHaveBeenCalledTimes(8)
    })

    it('fails closed on a read error and does not fall back', async () => {
        const { repository, platformSecretRing } = repositoryWith({
            generation: 1,
            value: ROOT_ONE,
            previous: [],
        })
        const { reader } = readerWith('fail')
        const secrets = new NodeStatePurposeSecrets(
            repository,
            reader,
            'prefer'
        )

        await expect(
            Effect.runPromise(secrets.ring('claim'))
        ).resolves.toBeNull()
        await expect(
            Effect.runPromise(secrets.get('claim'))
        ).resolves.toBeNull()
        await expect(
            Effect.runPromise(secrets.accepted('claim'))
        ).resolves.toEqual([])
        expect(platformSecretRing).not.toHaveBeenCalled()
    })

    it('does not fall back when a found projection has null purposes', async () => {
        const { repository, platformSecretRing } = repositoryWith({
            generation: 1,
            value: ROOT_ONE,
            previous: [],
        })
        const { reader } = readerWith(found(v2Projection({ purposes: null })))
        const secrets = new NodeStatePurposeSecrets(
            repository,
            reader,
            'prefer'
        )

        await expect(
            Effect.runPromise(secrets.get('claim'))
        ).resolves.toBeNull()
        await expect(
            Effect.runPromise(secrets.accepted('claim'))
        ).resolves.toEqual([])
        expect(platformSecretRing).not.toHaveBeenCalled()
    })
})

describe('NodeStatePurposeSecrets: projection mode', () => {
    it('uses only the projection and returns null/[] when missing or unreadable', async () => {
        const { repository, platformSecretRing } = repositoryWith({
            generation: 1,
            value: ROOT_ONE,
            previous: [],
        })

        const foundReader = readerWith(found(v2Projection()))
        const foundSecrets = new NodeStatePurposeSecrets(
            repository,
            foundReader.reader,
            'projection'
        )
        await expect(
            Effect.runPromise(foundSecrets.get('ingress'))
        ).resolves.toBe(KEYS.ingress)
        await expect(
            Effect.runPromise(foundSecrets.accepted('ingress'))
        ).resolves.toEqual([KEYS.ingress])

        const missingReader = readerWith({ kind: 'missing' })
        const missingSecrets = new NodeStatePurposeSecrets(
            repository,
            missingReader.reader,
            'projection'
        )
        await expect(
            Effect.runPromise(missingSecrets.ring('claim'))
        ).resolves.toBeNull()
        await expect(
            Effect.runPromise(missingSecrets.get('claim'))
        ).resolves.toBeNull()
        await expect(
            Effect.runPromise(missingSecrets.accepted('claim'))
        ).resolves.toEqual([])

        const failingReader = readerWith('fail')
        const failingSecrets = new NodeStatePurposeSecrets(
            repository,
            failingReader.reader,
            'projection'
        )
        await expect(
            Effect.runPromise(failingSecrets.get('column'))
        ).resolves.toBeNull()
        await expect(
            Effect.runPromise(failingSecrets.accepted('column'))
        ).resolves.toEqual([])
        expect(platformSecretRing).not.toHaveBeenCalled()
    })
})

describe('NodeStatePurposeSecrets: v3 per-app projection', () => {
    it('exposes only the app role purposes and fails closed for unmapped ones', async () => {
        const { repository, platformSecretRing } = repositoryWith({
            generation: 1,
            value: ROOT_ONE,
            previous: [],
        })
        const { reader } = readerWith(found(v3Projection('runtime')))
        const secrets = new NodeStatePurposeSecrets(
            repository,
            reader,
            'projection'
        )

        for (const purpose of PURPOSE_NAMES) {
            if (PROJECTION_APP_PURPOSES.runtime.includes(purpose)) {
                await expect(
                    Effect.runPromise(secrets.ring(purpose))
                ).resolves.toEqual({
                    generation: 1,
                    current: KEYS[purpose],
                    previous: [],
                })
            } else {
                await expect(
                    Effect.runPromise(secrets.ring(purpose))
                ).resolves.toBeNull()
                await expect(
                    Effect.runPromise(secrets.get(purpose))
                ).resolves.toBeNull()
                await expect(
                    Effect.runPromise(secrets.accepted(purpose))
                ).resolves.toEqual([])
            }
        }
        expect(platformSecretRing).not.toHaveBeenCalled()

        const identity = new NodeStatePurposeSecrets(
            repository,
            readerWith(found(v3Projection('identity'))).reader,
            'projection'
        )
        await expect(
            Effect.runPromise(identity.get('sso-legacy'))
        ).resolves.toBe(KEYS['sso-legacy'])
        await expect(Effect.runPromise(identity.get('sso'))).resolves.toBe(
            KEYS.sso
        )
        await expect(
            Effect.runPromise(identity.get('workload'))
        ).resolves.toBeNull()
        await expect(
            Effect.runPromise(identity.get('backup'))
        ).resolves.toBeNull()
    })

    it('does not fall back to legacy root when a v3 projection omits a mapped purpose', async () => {
        const { repository, platformSecretRing } = repositoryWith({
            generation: 1,
            value: ROOT_ONE,
            previous: [],
        })
        const incomplete = v3Projection('runtime')
        delete incomplete.purposes.workload
        const { reader } = readerWith(found(incomplete))
        const secrets = new NodeStatePurposeSecrets(
            repository,
            reader,
            'prefer'
        )

        await expect(
            Effect.runPromise(secrets.ring('workload'))
        ).resolves.toBeNull()
        await expect(
            Effect.runPromise(secrets.get('workload'))
        ).resolves.toBeNull()
        await expect(
            Effect.runPromise(secrets.accepted('workload'))
        ).resolves.toEqual([])
        expect(platformSecretRing).not.toHaveBeenCalled()
    })

    it('observes v3 rotation and keeps previous generations newest-first', async () => {
        let current = v3Projection('identity')
        const read = vi.fn(() => Effect.succeed(found(current)))
        const { repository, platformSecretRing } = repositoryWith(null)
        const secrets = new NodeStatePurposeSecrets(
            repository,
            { read } as unknown as NodeSecretsProjectionReader,
            'projection'
        )

        await expect(
            Effect.runPromise(secrets.accepted('claim'))
        ).resolves.toEqual([KEYS.claim])

        current = v3Projection('identity', {
            generation: 3,
            purposes: {
                ...v3Projection('identity').purposes,
                claim: {
                    current: NEXT_CLAIM,
                    previous: [
                        { generation: 2, key: KEYS.claim },
                        { generation: 1, key: 'd'.repeat(64) },
                    ],
                },
                column: {
                    current: NEXT_COLUMN,
                    previous: [{ generation: 2, key: KEYS.column }],
                },
            },
        })

        await expect(
            Effect.runPromise(secrets.accepted('claim'))
        ).resolves.toEqual([NEXT_CLAIM, KEYS.claim, 'd'.repeat(64)])
        await expect(
            Effect.runPromise(secrets.ring('column'))
        ).resolves.toEqual({
            generation: 3,
            current: NEXT_COLUMN,
            previous: [{ generation: 2, key: KEYS.column }],
        })
        expect(platformSecretRing).not.toHaveBeenCalled()
    })
})

describe('PurposeSecrets service tag', () => {
    it('provides the shape through Effect context', async () => {
        const { repository } = repositoryWith(null)
        const { reader } = readerWith(found(v2Projection()))
        const implementation = new NodeStatePurposeSecrets(
            repository,
            reader,
            'projection'
        )
        const result = await Effect.runPromise(
            Effect.gen(function* () {
                const secrets = yield* PurposeSecrets
                const claim = yield* secrets.get('claim')
                const column = yield* secrets.get('column')
                const accepted = yield* secrets.accepted('claim')
                const ring = yield* secrets.ring('workload')
                return { claim, column, accepted, ring }
            }).pipe(Effect.provideService(PurposeSecrets, implementation))
        )
        expect(result).toEqual({
            claim: KEYS.claim,
            column: KEYS.column,
            accepted: [KEYS.claim],
            ring: {
                generation: 1,
                current: KEYS.workload,
                previous: [],
            },
        })
        expect(result.claim).not.toBe(result.column)
    })
})
