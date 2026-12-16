import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import { RuntimeDatabasePort, RuntimeDb } from '../../core/database/runtime-db'
import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../core/runtime.errors'

import type {
    PlatformSecretRecord,
    PlatformSecretVersionRecord,
} from './platform-secret.model'
import { PlatformSecretService } from './platform-secret.service'
import { PlatformSecretStore } from './platform-secret.store'

import type { PlatformSecretStoreShape } from './platform-secret.store'

const NOW = new Date('2026-12-09T12:00:00.000Z')
const PROJECT = '11111111-1111-4111-8111-111111111111'
const ENVIRONMENT = '22222222-2222-4222-8222-222222222222'

function fakeStore() {
    const secrets: PlatformSecretRecord[] = []
    const values = new Map<string, string>()
    const versions: PlatformSecretVersionRecord[] = []
    const audit: {
        id: string
        secretId: string | null
        action: 'created' | 'updated' | 'rotated' | 'revealed' | 'deleted'
        version: number | null
        actorId: string | null
        detail: Record<string, unknown>
        createdAt: Date
    }[] = []
    let sequence = 0
    const nextId = () => {
        sequence += 1
        return `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`
    }
    const store: PlatformSecretStoreShape = {
        list: (input) =>
            Effect.succeed({
                data: secrets.filter(
                    (secret) =>
                        secret.organizationId === input.organizationId &&
                        (input.projectId === undefined ||
                            secret.projectId === input.projectId) &&
                        (input.environmentId === undefined ||
                            secret.environmentId === input.environmentId) &&
                        (input.kind === undefined || secret.kind === input.kind)
                ),
                total: 0,
            }),
        findById: (id, organizationId) =>
            Effect.succeed(
                secrets.find(
                    (secret) =>
                        secret.id === id &&
                        secret.organizationId === organizationId
                ) ?? null
            ),
        findByScopeKey: (input) =>
            Effect.succeed(
                secrets.find(
                    (secret) =>
                        secret.organizationId === input.organizationId &&
                        secret.projectId === input.projectId &&
                        secret.environmentId === input.environmentId &&
                        secret.key === input.key
                ) ?? null
            ),
        create: (input) =>
            Effect.gen(function* () {
                if (
                    secrets.some(
                        (secret) =>
                            secret.organizationId === input.organizationId &&
                            secret.projectId === input.projectId &&
                            secret.environmentId === input.environmentId &&
                            secret.key === input.key
                    )
                )
                    return yield* Effect.fail(
                        new RuntimeConflict({ reason: 'duplicate key' })
                    )
                const secret: PlatformSecretRecord = {
                    id: nextId(),
                    organizationId: input.organizationId,
                    projectId: input.projectId,
                    environmentId: input.environmentId,
                    key: input.key,
                    kind: input.kind,
                    description: input.description,
                    currentVersion: 1,
                    metadata: input.metadata,
                    createdBy: input.actorId,
                    updatedBy: input.actorId,
                    createdAt: NOW,
                    updatedAt: NOW,
                    rowVersion: 1,
                }
                secrets.push(secret)
                versions.push({
                    id: nextId(),
                    secretId: secret.id,
                    version: 1,
                    kind: input.kind,
                    sizeBytes: input.sizeBytes,
                    origin: 'create',
                    metadata: {},
                    createdBy: input.actorId,
                    createdAt: NOW,
                })
                values.set(`${secret.id}:1`, input.value)
                audit.push({
                    id: nextId(),
                    secretId: secret.id,
                    action: 'created',
                    version: 1,
                    actorId: input.actorId,
                    detail: { key: input.key, kind: input.kind },
                    createdAt: NOW,
                })
                return secret
            }),
        updateDescription: (input) =>
            Effect.gen(function* () {
                const index = secrets.findIndex(
                    (secret) =>
                        secret.id === input.id &&
                        secret.organizationId === input.organizationId
                )
                if (index < 0) return null
                const updated = {
                    ...secrets[index]!,
                    description: input.description,
                    updatedBy: input.actorId,
                    updatedAt: NOW,
                    rowVersion: secrets[index]!.rowVersion + 1,
                }
                secrets[index] = updated
                audit.push({
                    id: nextId(),
                    secretId: updated.id,
                    action: 'updated',
                    version: updated.currentVersion,
                    actorId: input.actorId,
                    detail: { fields: ['description'] },
                    createdAt: NOW,
                })
                return updated
            }),
        addVersion: (input) =>
            Effect.gen(function* () {
                const index = secrets.findIndex(
                    (secret) =>
                        secret.id === input.secretId &&
                        secret.organizationId === input.organizationId
                )
                if (index < 0)
                    return yield* Effect.fail(
                        new RuntimeNotFound({ reason: 'not found' })
                    )
                const current = secrets[index]!
                const version = current.currentVersion + 1
                const updated = {
                    ...current,
                    currentVersion: version,
                    ...(input.description === undefined
                        ? {}
                        : { description: input.description }),
                    updatedBy: input.actorId,
                    updatedAt: NOW,
                    rowVersion: current.rowVersion + 1,
                }
                secrets[index] = updated
                const versionRecord: PlatformSecretVersionRecord = {
                    id: nextId(),
                    secretId: current.id,
                    version,
                    kind: current.kind,
                    sizeBytes: input.sizeBytes,
                    origin: input.origin,
                    metadata: {},
                    createdBy: input.actorId,
                    createdAt: NOW,
                }
                versions.push(versionRecord)
                values.set(`${current.id}:${String(version)}`, input.value)
                audit.push({
                    id: nextId(),
                    secretId: current.id,
                    action: input.origin === 'update' ? 'updated' : 'rotated',
                    version,
                    actorId: input.actorId,
                    detail: { kind: current.kind },
                    createdAt: NOW,
                })
                return { record: updated, version: versionRecord }
            }),
        reveal: (input) =>
            Effect.gen(function* () {
                const secret = secrets.find(
                    (candidate) =>
                        candidate.id === input.id &&
                        candidate.organizationId === input.organizationId
                )
                if (secret === undefined) return null
                const version = versions.find(
                    (candidate) =>
                        candidate.secretId === secret.id &&
                        candidate.version === secret.currentVersion
                )
                if (version === undefined) return null
                audit.push({
                    id: nextId(),
                    secretId: secret.id,
                    action: 'revealed',
                    version: version.version,
                    actorId: input.actorId,
                    detail: { kind: secret.kind },
                    createdAt: input.now,
                })
                return {
                    record: secret,
                    version,
                    value:
                        values.get(`${secret.id}:${String(version.version)}`) ??
                        '',
                    revealedAt: input.now,
                }
            }),
        listVersions: (id, organizationId) =>
            Effect.succeed(
                secrets.some(
                    (secret) =>
                        secret.id === id &&
                        secret.organizationId === organizationId
                )
                    ? versions
                          .filter((version) => version.secretId === id)
                          .sort((left, right) => right.version - left.version)
                    : null
            ),
        remove: (input) =>
            Effect.gen(function* () {
                const index = secrets.findIndex(
                    (secret) =>
                        secret.id === input.id &&
                        secret.organizationId === input.organizationId
                )
                if (index < 0) return false
                const [removed] = secrets.splice(index, 1)
                audit.push({
                    id: nextId(),
                    secretId: removed!.id,
                    action: 'deleted',
                    version: removed!.currentVersion,
                    actorId: input.actorId,
                    detail: { key: removed!.key },
                    createdAt: NOW,
                })
                return true
            }),
        listAudit: (secretId, organizationId) =>
            Effect.succeed(
                audit.filter(
                    (event) =>
                        event.secretId === secretId && organizationId !== ''
                )
            ),
    } as PlatformSecretStoreShape
    return { store, secrets, versions, values, audit }
}

const run = <A, E>(
    store: PlatformSecretStoreShape,
    effect: Effect.Effect<
        A,
        E,
        PlatformSecretStore | RuntimeDb | RuntimeDatabasePort
    >
) =>
    Effect.runPromise(
        effect.pipe(
            Effect.provideService(PlatformSecretStore, store),
            Effect.provideService(RuntimeDb, {} as never),
            Effect.provideService(RuntimeDatabasePort, {} as never)
        )
    )

describe('PlatformSecretService', () => {
    it('creates versioned secrets and never leaks values through metadata reads', async () => {
        const world = fakeStore()
        const service = new PlatformSecretService.live()
        const created = await run(
            world.store,
            service.create(
                {
                    key: 'DATABASE_PASSWORD',
                    kind: 'secret',
                    value: 'first-secret-value',
                    projectId: PROJECT,
                    environmentId: ENVIRONMENT,
                },
                'user-1'
            )
        )
        expect(created.currentVersion).toBe(1)
        expect(created).toMatchObject({
            key: 'DATABASE_PASSWORD',
            kind: 'secret',
            projectId: PROJECT,
            environmentId: ENVIRONMENT,
        })
        expect(JSON.stringify(created)).not.toContain('first-secret-value')

        const updated = await run(
            world.store,
            service.update(
                created.id,
                { value: 'second-secret-value' },
                'user-1'
            )
        )
        expect(updated.currentVersion).toBe(2)
        const rotated = await run(
            world.store,
            service.rotate(
                created.id,
                { value: 'third-secret-value' },
                'user-2'
            )
        )
        expect(rotated.currentVersion).toBe(3)
        expect(JSON.stringify(rotated)).not.toContain('third-secret-value')

        const listed = await run(
            world.store,
            service.list({ limit: 50, offset: 0 })
        )
        expect(JSON.stringify(listed)).not.toContain('secret-value')
        const fetched = await run(world.store, service.get(created.id))
        expect(JSON.stringify(fetched)).not.toContain('secret-value')

        const history = await run(world.store, service.history(created.id))
        expect(history.versions.map((version) => version.version)).toEqual([
            3, 2, 1,
        ])
        expect(JSON.stringify(history)).not.toContain('secret-value')

        const revealed = await run(
            world.store,
            service.reveal(created.id, 'user-3', NOW)
        )
        expect(revealed).toMatchObject({
            id: created.id,
            version: 3,
            value: 'third-secret-value',
            revealedAt: NOW.toISOString(),
        })
        const audit = await run(
            world.store,
            world.store.listAudit(created.id, 'org-default')
        )
        expect(audit.map((event) => event.action)).toEqual([
            'created',
            'updated',
            'rotated',
            'revealed',
        ])
        expect(JSON.stringify(audit)).not.toContain('secret-value')
    })

    it('refuses environment scope without a project and duplicate keys', async () => {
        const world = fakeStore()
        const service = new PlatformSecretService.live()
        const invalid = await run(
            world.store,
            Effect.flip(
                service.create(
                    {
                        key: 'SCOPED',
                        kind: 'string',
                        value: 'x',
                        environmentId: ENVIRONMENT,
                    },
                    'user-1'
                )
            )
        )
        expect(invalid).toBeInstanceOf(RuntimeInvalid)

        await run(
            world.store,
            service.create(
                { key: 'DUP', kind: 'string', value: 'one' },
                'user-1'
            )
        )
        const conflict = await run(
            world.store,
            Effect.flip(
                service.create(
                    { key: 'DUP', kind: 'string', value: 'two' },
                    'user-1'
                )
            )
        )
        expect(conflict).toBeInstanceOf(RuntimeConflict)
    })

    it('refuses empty secret/file values and oversized values before persistence', async () => {
        const world = fakeStore()
        const service = new PlatformSecretService.live()
        for (const kind of ['secret', 'file'] as const) {
            const empty = await run(
                world.store,
                Effect.flip(
                    service.create(
                        { key: `EMPTY_${kind}`, kind, value: '' },
                        'user-1'
                    )
                )
            )
            expect(empty).toBeInstanceOf(RuntimeInvalid)
        }
        const huge = await run(
            world.store,
            Effect.flip(
                service.create(
                    {
                        key: 'TOO_BIG',
                        kind: 'string',
                        value: 'x'.repeat(64 * 1024 + 1),
                    },
                    'user-1'
                )
            )
        )
        expect(huge).toBeInstanceOf(RuntimeInvalid)
        expect(world.secrets).toHaveLength(0)
    })

    it('isolates every operation by active organization (cross-tenant refusal)', async () => {
        const world = fakeStore()
        const service = new PlatformSecretService.live()
        const created = await runWithTenant('org-a', () =>
            run(
                world.store,
                service.create(
                    { key: 'SHARED', kind: 'secret', value: 'tenant-a' },
                    'user-a'
                )
            )
        )
        // Same key in another tenant is allowed and isolated.
        const other = await runWithTenant('org-b', () =>
            run(
                world.store,
                service.create(
                    { key: 'SHARED', kind: 'secret', value: 'tenant-b' },
                    'user-b'
                )
            )
        )
        expect(other.id).not.toBe(created.id)

        const operations = await runWithTenant('org-b', async () => {
            const get = await run(
                world.store,
                Effect.flip(service.get(created.id))
            )
            const history = await run(
                world.store,
                Effect.flip(service.history(created.id))
            )
            const update = await run(
                world.store,
                Effect.flip(
                    service.update(created.id, { value: 'stolen' }, 'user-b')
                )
            )
            const rotate = await run(
                world.store,
                Effect.flip(
                    service.rotate(created.id, { value: 'stolen' }, 'user-b')
                )
            )
            const reveal = await run(
                world.store,
                Effect.flip(service.reveal(created.id, 'user-b', NOW))
            )
            const remove = await run(
                world.store,
                Effect.flip(service.remove(created.id, 'user-b'))
            )
            const list = await run(
                world.store,
                service.list({ limit: 50, offset: 0 })
            )
            return { get, history, update, rotate, reveal, remove, list }
        })
        for (const error of [
            operations.get,
            operations.history,
            operations.update,
            operations.rotate,
            operations.reveal,
            operations.remove,
        ]) {
            expect(error).toBeInstanceOf(RuntimeNotFound)
        }
        expect(operations.list.secrets.map((secret) => secret.id)).toEqual([
            other.id,
        ])
        expect(
            world.audit.filter((event) => event.action === 'revealed')
        ).toHaveLength(0)
    })

    it('deletes a secret and records the audit event', async () => {
        const world = fakeStore()
        const service = new PlatformSecretService.live()
        const created = await run(
            world.store,
            service.create(
                { key: 'GONE', kind: 'string', value: 'bye' },
                'user-1'
            )
        )
        await expect(
            run(world.store, service.remove(created.id, 'user-1'))
        ).resolves.toEqual({ deleted: true })
        const missing = await run(
            world.store,
            Effect.flip(service.get(created.id))
        )
        expect(missing).toBeInstanceOf(RuntimeNotFound)
        expect(world.audit.map((event) => event.action)).toEqual([
            'created',
            'deleted',
        ])
    })
})
