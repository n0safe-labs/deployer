import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { BackupDestinationAdapterInput } from '@deployer/runtime-contracts/modules/backup-destinations'
import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import { PlatformAuditRepository } from '../../../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../../../platform-audit/services/platform-audit.service'
import {
    BackupDestinationDependencyMissingError,
    BackupDestinationInvalidError,
    BackupDestinationNameTakenError,
    BackupDestinationNotFoundError,
    BackupDestinationStaleError,
    BackupDestinationTestFailedError,
    BackupScheduleDestinationInvalidError,
} from '../../backup-destinations.errors'
import {
    BackupDestinationRepository,
    type BackupDestinationCredentialRecord,
    type BackupDestinationPatch,
    type BackupDestinationRecord,
    type BackupDestinationRepositoryShape,
    type BackupScheduleDestinationBindingRecord,
    type BackupScheduleDestinationCredential,
    type BackupScheduleDestinationView,
    type NewBackupDestinationInput,
} from '../../backup-destinations.port'
import { BackupsClientsPort } from '../../backups.clients.port'

import { BackupDestinationsService } from './backup-destinations.service'

const ORG_A = 'org-a'
const ORG_B = 'org-b'
const DEST_C = '33333333-3333-4333-8333-333333333333'
const ACTOR = { userId: 'user-1', label: 'Ada Lovelace' }

type StoredDestination = BackupDestinationRecord & {
    credentials: BackupDestinationCredentialRecord['credentials']
}

const S3_CREATE = {
    name: 'Offsite S3',
    kind: 's3' as const,
    endpoint: 'https://s3.example.test',
    region: 'us-east-1',
    bucket: 'deployer-backups',
    prefix: 'platform',
    accessKeyId: 'AKIAEXAMPLE',
    secretAccessKey: 'super-secret-access-key',
    options: {},
}

const NFS_CREATE = {
    name: 'NFS vault',
    kind: 'nfs' as const,
    mountPath: '/mnt/backups',
    remotePath: 'platform',
    options: {},
}

function publicRecord(row: StoredDestination): BackupDestinationRecord {
    const { credentials: _credentials, ...rest } = row
    return { ...rest, hasCredential: row.credentials !== null }
}

function makeWorld() {
    const destinations = new Map<string, StoredDestination>()
    const audits: unknown[] = []
    let binding: BackupScheduleDestinationBindingRecord | null = null
    let seq = 0
    let adapterOutcome:
        | {
              status: 'ok'
              latencyMs: number
          }
        | { status: 'failed'; reason: string }
        | {
              status: 'dependency_missing'
              dependency: string
              manualPath: string
              reason: string
          } = { status: 'ok', latencyMs: 4 }
    const adapterInputs: BackupDestinationAdapterInput[] = []

    const nextId = (): string => {
        seq += 1
        return `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`
    }

    const find = (id: string, org: string): StoredDestination | undefined => {
        const row = destinations.get(id)
        return row?.organizationId === org ? row : undefined
    }

    const repository: BackupDestinationRepositoryShape = {
        listDestinations: (input) =>
            Effect.succeed(
                [...destinations.values()]
                    .filter(
                        (row) =>
                            row.organizationId === input.organizationId &&
                            (input.kind === undefined ||
                                row.kind === input.kind) &&
                            (input.status === undefined ||
                                row.status === input.status)
                    )
                    .sort((left, right) => left.name.localeCompare(right.name))
                    .slice(0, input.limit ?? 200)
                    .map(publicRecord)
            ),
        findDestinationById: (id, org) => {
            const row = find(id, org)
            return Effect.succeed(row === undefined ? null : publicRecord(row))
        },
        findDestinationCredentialById: (id, org) => {
            const row = find(id, org)
            return Effect.succeed(
                row === undefined
                    ? null
                    : { ...publicRecord(row), credentials: row.credentials }
            )
        },
        findDestinationByName: (org, name, excludeId) =>
            Effect.succeed(
                [...destinations.values()]
                    .filter(
                        (row) =>
                            row.organizationId === org &&
                            row.name === name &&
                            row.id !== excludeId
                    )
                    .map(publicRecord)[0] ?? null
            ),
        insertDestination: (input: NewBackupDestinationInput) => {
            const now = new Date('2026-12-22T10:00:00.000Z')
            const row: StoredDestination = {
                id: nextId(),
                organizationId: input.organizationId,
                name: input.name,
                kind: input.kind,
                endpoint: input.endpoint,
                region: input.region,
                bucket: input.bucket,
                prefix: input.prefix,
                forcePathStyle: input.forcePathStyle,
                accessKeyId: input.accessKeyId,
                mountPath: input.mountPath,
                host: input.host,
                port: input.port,
                username: input.username,
                remotePath: input.remotePath,
                options: input.options,
                hasCredential: input.credentials !== null,
                status: 'untested',
                lastTestedAt: null,
                lastTestResult: null,
                lastTestReason: null,
                createdBy: input.createdBy,
                updatedBy: input.createdBy,
                rowVersion: 1,
                createdAt: now,
                updatedAt: now,
                credentials: input.credentials,
            }
            destinations.set(row.id, row)
            return Effect.succeed(publicRecord(row))
        },
        updateDestination: (input: {
            id: string
            organizationId: string
            expectedRowVersion: number
            patch: BackupDestinationPatch
        }) => {
            const current = find(input.id, input.organizationId)
            if (current?.rowVersion !== input.expectedRowVersion) {
                return Effect.succeed(null)
            }
            const patch = input.patch
            const next: StoredDestination = {
                ...current,
                ...(patch.name === undefined ? {} : { name: patch.name }),
                ...(patch.kind === undefined ? {} : { kind: patch.kind }),
                ...(patch.endpoint === undefined
                    ? {}
                    : { endpoint: patch.endpoint }),
                ...(patch.region === undefined ? {} : { region: patch.region }),
                ...(patch.bucket === undefined ? {} : { bucket: patch.bucket }),
                ...(patch.prefix === undefined ? {} : { prefix: patch.prefix }),
                ...(patch.forcePathStyle === undefined
                    ? {}
                    : { forcePathStyle: patch.forcePathStyle }),
                ...(patch.accessKeyId === undefined
                    ? {}
                    : { accessKeyId: patch.accessKeyId }),
                ...(patch.mountPath === undefined
                    ? {}
                    : { mountPath: patch.mountPath }),
                ...(patch.host === undefined ? {} : { host: patch.host }),
                ...(patch.port === undefined ? {} : { port: patch.port }),
                ...(patch.username === undefined
                    ? {}
                    : { username: patch.username }),
                ...(patch.remotePath === undefined
                    ? {}
                    : { remotePath: patch.remotePath }),
                ...(patch.options === undefined
                    ? {}
                    : { options: patch.options }),
                ...(patch.credentials === undefined
                    ? {}
                    : { credentials: patch.credentials }),
                ...(patch.resetTest
                    ? {
                          status: 'untested' as const,
                          lastTestedAt: null,
                          lastTestResult: null,
                          lastTestReason: null,
                      }
                    : {}),
                updatedBy: patch.updatedBy,
                updatedAt: new Date('2026-12-22T11:00:00.000Z'),
                rowVersion: current.rowVersion + 1,
            }
            destinations.set(next.id, next)
            return Effect.succeed(publicRecord(next))
        },
        setDestinationTestResult: (input) => {
            const current = find(input.id, input.organizationId)
            if (current?.rowVersion !== input.expectedRowVersion) {
                return Effect.succeed(null)
            }
            const next: StoredDestination = {
                ...current,
                status: input.status,
                lastTestedAt: input.testedAt,
                lastTestResult: input.status,
                lastTestReason: input.reason,
                updatedBy: input.updatedBy,
                updatedAt: input.testedAt,
                rowVersion: current.rowVersion + 1,
            }
            destinations.set(next.id, next)
            return Effect.succeed(publicRecord(next))
        },
        deleteDestination: (input) => {
            const current = find(input.id, input.organizationId)
            if (current === undefined) return Effect.succeed(false)
            if (
                input.expectedRowVersion !== undefined &&
                input.expectedRowVersion !== current.rowVersion
            ) {
                return Effect.succeed(false)
            }
            destinations.delete(input.id)
            return Effect.succeed(true)
        },
        readScheduleBinding: (
            org
        ): Effect.Effect<
            BackupScheduleDestinationView | null,
            StorageFailure,
            DatabasePort
        > => {
            if (binding?.organizationId !== org) {
                return Effect.succeed(null)
            }
            const destination =
                binding.destinationId === null
                    ? null
                    : (() => {
                          const row = find(binding.destinationId, org)
                          return row === undefined ? null : publicRecord(row)
                      })()
            return Effect.succeed({ binding, destination })
        },
        readScheduleDestinationCredential: (): Effect.Effect<
            BackupScheduleDestinationCredential | null,
            StorageFailure,
            DatabasePort
        > => {
            if (binding === null) return Effect.succeed(null)
            const row =
                binding.destinationId === null
                    ? undefined
                    : find(binding.destinationId, binding.organizationId)
            return Effect.succeed({
                binding,
                destination:
                    row === undefined
                        ? null
                        : {
                              ...publicRecord(row),
                              credentials: row.credentials,
                          },
            })
        },
        upsertScheduleBinding: (input) => {
            const now = new Date('2026-12-22T12:00:00.000Z')
            binding = {
                scheduleId: 'default',
                organizationId: input.organizationId,
                destinationId: input.destinationId,
                updatedBy: input.updatedBy,
                createdAt: binding?.createdAt ?? now,
                updatedAt: now,
            }
            const row = find(input.destinationId, input.organizationId)
            return Effect.succeed({
                binding,
                destination: row === undefined ? null : publicRecord(row),
            })
        },
        clearScheduleBinding: (input) => {
            if (binding?.organizationId !== input.organizationId) {
                return Effect.succeed(null)
            }
            binding = {
                ...binding,
                destinationId: null,
                updatedBy: input.updatedBy,
                updatedAt: new Date('2026-12-22T12:30:00.000Z'),
            }
            return Effect.succeed({ binding, destination: null })
        },
    }

    const runtime = {
        test: vi.fn((input: BackupDestinationAdapterInput) => {
            adapterInputs.push(input)
            return Effect.succeed(adapterOutcome)
        }),
    }
    const effectFor = vi.fn(() => runtime)
    const recordQuietly = vi.fn((input: unknown) => {
        audits.push(input)
        return Effect.void
    })
    const service = new BackupDestinationsService.live()

    function run<A, E>(
        effect: Effect.Effect<
            A,
            E,
            | BackupDestinationRepository
            | BackupsClientsPort
            | PlatformAuditService
            | PlatformAuditRepository
            | DatabasePort
        >,
        organizationId: string = ORG_A
    ): Promise<A> {
        return runWithTenant(organizationId, () =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(
                        BackupDestinationRepository,
                        repository as never
                    ),
                    Effect.provideService(BackupsClientsPort, {
                        effectFor,
                    } as never),
                    Effect.provideService(PlatformAuditService, {
                        recordQuietly,
                    } as never),
                    Effect.provideService(PlatformAuditRepository, {} as never),
                    Effect.provideService(DatabasePort, {} as never)
                )
            )
        )
    }

    return {
        service,
        destinations,
        repository,
        run,
        audits,
        recordQuietly,
        runtime,
        adapterInputs,
        binding: () => binding,
        setAdapterOutcome: (outcome: typeof adapterOutcome) => {
            adapterOutcome = outcome
        },
    }
}

describe('BackupDestinationsService', () => {
    it('creates a destination, seals credentials internally, never exposes secrets and audits the write', async () => {
        const world = makeWorld()

        const created = await world.run(world.service.create(ACTOR, S3_CREATE))

        expect(created).toMatchObject({
            organizationId: ORG_A,
            name: 'Offsite S3',
            kind: 's3',
            endpoint: 'https://s3.example.test',
            bucket: 'deployer-backups',
            hasCredential: true,
            status: 'untested',
            rowVersion: 1,
        })
        expect(JSON.stringify(created)).not.toContain('super-secret-access-key')
        expect('credentials' in created).toBe(false)
        expect([...world.destinations.values()][0]?.credentials).toEqual({
            secretAccessKey: 'super-secret-access-key',
        })
        expect(world.recordQuietly).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'backup_destination.created',
                resourceType: 'backup_destination',
                actorUserId: 'user-1',
                resourceId: created.id,
            })
        )
    })

    it('supports CRUD with optimistic rowVersion, duplicate-name conflict, validation and delete', async () => {
        const world = makeWorld()
        const created = await world.run(world.service.create(ACTOR, S3_CREATE))
        const nfs = await world.run(world.service.create(ACTOR, NFS_CREATE))
        expect(
            JSON.stringify(await world.run(world.service.list()))
        ).not.toContain('super-secret-access-key')
        expect(
            JSON.stringify(await world.run(world.service.get(created.id)))
        ).not.toContain('super-secret-access-key')

        const duplicate = await world.run(
            Effect.flip(world.service.create(ACTOR, S3_CREATE))
        )
        expect(duplicate).toBeInstanceOf(BackupDestinationNameTakenError)

        const updated = await world.run(
            world.service.update(ACTOR, created.id, {
                name: 'Offsite S3 updated',
                rowVersion: 1,
            })
        )
        expect(updated.rowVersion).toBe(2)
        expect(updated.name).toBe('Offsite S3 updated')
        expect(world.recordQuietly).toHaveBeenCalledWith(
            expect.objectContaining({ action: 'backup_destination.updated' })
        )

        const stale = await world.run(
            Effect.flip(
                world.service.update(ACTOR, created.id, {
                    name: 'Stale',
                    rowVersion: 1,
                })
            )
        )
        expect(stale).toBeInstanceOf(BackupDestinationStaleError)

        const duplicateName = await world.run(
            Effect.flip(
                world.service.update(ACTOR, created.id, {
                    name: nfs.name,
                    rowVersion: 2,
                })
            )
        )
        expect(duplicateName).toBeInstanceOf(BackupDestinationNameTakenError)

        const invalid = await world.run(
            Effect.flip(
                world.service.create(ACTOR, {
                    ...S3_CREATE,
                    name: 'Bad URL',
                    endpoint: 'https://user:pass@s3.example.test',
                })
            )
        )
        expect(invalid).toBeInstanceOf(BackupDestinationInvalidError)

        await world.run(world.service.remove(ACTOR, nfs.id, { rowVersion: 1 }))
        expect(world.audits).toContainEqual(
            expect.objectContaining({ action: 'backup_destination.deleted' })
        )
        const missing = await world.run(Effect.flip(world.service.get(nfs.id)))
        expect(missing).toBeInstanceOf(BackupDestinationNotFoundError)
    })

    it('tests through the runtime adapter, persists ok and audits; maps failed and dependency refusals', async () => {
        const world = makeWorld()
        const created = await world.run(world.service.create(ACTOR, S3_CREATE))

        world.setAdapterOutcome({ status: 'ok', latencyMs: 9 })
        const ok = await world.run(world.service.test(ACTOR, created.id))
        expect(ok.result).toMatchObject({ status: 'ok', reason: null })
        expect(ok.destination.status).toBe('ok')
        expect(ok.destination.lastTestResult).toEqual({
            status: 'ok',
            reason: null,
        })
        expect(world.adapterInputs[0]).toMatchObject({
            kind: 's3',
            endpoint: 'https://s3.example.test',
            credentials: { secretAccessKey: 'super-secret-access-key' },
        })
        expect(world.recordQuietly).toHaveBeenCalledWith(
            expect.objectContaining({ action: 'backup_destination.tested' })
        )

        world.setAdapterOutcome({
            status: 'failed',
            reason: 'connection refused for super-secret-access-key',
        })
        const failed = await world.run(
            Effect.flip(world.service.test(ACTOR, created.id))
        )
        expect(failed).toBeInstanceOf(BackupDestinationTestFailedError)
        expect(
            (failed as BackupDestinationTestFailedError).reason
        ).not.toContain('super-secret-access-key')
        expect((await world.run(world.service.get(created.id))).status).toBe(
            'failed'
        )

        world.setAdapterOutcome({
            status: 'dependency_missing',
            dependency: 'ssh2 (SFTP transport)',
            manualPath: 'sftp -P 22 backup@backup.example.test',
            reason: 'missing',
        })
        const refused = await world.run(
            Effect.flip(world.service.test(ACTOR, created.id))
        )
        expect(refused).toBeInstanceOf(BackupDestinationDependencyMissingError)
        expect(JSON.stringify(refused)).toContain('sftp -P 22')
        expect(
            (await world.run(world.service.get(created.id))).lastTestResult
                ?.reason
        ).toContain('backup_destination_dependency_missing')
    })

    it('binds the platform schedule destination only inside the organization and validates missing/failed destinations', async () => {
        const world = makeWorld()
        const created = await world.run(world.service.create(ACTOR, S3_CREATE))
        expect(await world.run(world.service.scheduleDestination())).toEqual({
            destination: null,
            updatedAt: null,
            updatedBy: null,
        })

        const bound = await world.run(
            world.service.setScheduleDestination(ACTOR, {
                destinationId: created.id,
            })
        )
        expect(bound.destination?.id).toBe(created.id)
        expect(bound.updatedBy).toBe('user-1')
        expect(world.recordQuietly).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'backup_schedule.destination_bound',
            })
        )

        const missing = await world.run(
            Effect.flip(
                world.service.setScheduleDestination(ACTOR, {
                    destinationId: DEST_C,
                })
            )
        )
        expect(missing).toBeInstanceOf(BackupDestinationNotFoundError)

        world.setAdapterOutcome({ status: 'failed', reason: 'no route' })
        await world.run(Effect.flip(world.service.test(ACTOR, created.id)))
        const failedDestination = await world.run(
            Effect.flip(
                world.service.setScheduleDestination(ACTOR, {
                    destinationId: created.id,
                })
            )
        )
        expect(failedDestination).toBeInstanceOf(
            BackupScheduleDestinationInvalidError
        )

        const cleared = await world.run(
            world.service.setScheduleDestination(ACTOR, {
                destinationId: null,
            })
        )
        expect(cleared.destination).toBeNull()
        expect(world.recordQuietly).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'backup_schedule.destination_cleared',
            })
        )
    })

    it('hides another organization’s destinations and binding on every read/mutation and refuses foreign binding', async () => {
        const world = makeWorld()
        const a = await world.run(world.service.create(ACTOR, S3_CREATE), ORG_A)
        await world.run(
            world.service.create(ACTOR, {
                ...NFS_CREATE,
                name: 'Org B vault',
                mountPath: '/mnt/b-backups',
            }),
            ORG_B
        )

        const listB = await world.run(world.service.list(), ORG_B)
        expect(listB.items.map((item) => item.organizationId)).toEqual([ORG_B])
        expect(JSON.stringify(listB)).not.toContain(a.id)
        expect(await world.run(world.service.list(), ORG_A)).toMatchObject({
            items: [expect.objectContaining({ id: a.id })],
        })

        const operations: readonly Effect.Effect<
                unknown,
                unknown,
                | BackupDestinationRepository
                | BackupsClientsPort
                | PlatformAuditService
                | PlatformAuditRepository
                | DatabasePort
            >[] = [
            world.service.get(a.id),
            world.service.update(ACTOR, a.id, {
                name: 'hijack',
                rowVersion: 1,
            }),
            world.service.remove(ACTOR, a.id),
            world.service.test(ACTOR, a.id),
        ]
        for (const operation of operations) {
            const error = await world.run(Effect.flip(operation), ORG_B)
            expect(error).toBeInstanceOf(BackupDestinationNotFoundError)
        }

        await world.run(
            world.service.setScheduleDestination(ACTOR, {
                destinationId: a.id,
            }),
            ORG_A
        )
        expect(
            await world.run(world.service.scheduleDestination(), ORG_B)
        ).toEqual({ destination: null, updatedAt: null, updatedBy: null })
        const foreignBind = await world.run(
            Effect.flip(
                world.service.setScheduleDestination(ACTOR, {
                    destinationId: a.id,
                })
            ),
            ORG_B
        )
        expect(foreignBind).toBeInstanceOf(BackupDestinationNotFoundError)
        const foreignClear = await world.run(
            world.service.setScheduleDestination(ACTOR, {
                destinationId: null,
            }),
            ORG_B
        )
        expect(foreignClear.destination).toBeNull()
        // Org A's binding was not cleared by org B.
        expect(
            (await world.run(world.service.scheduleDestination(), ORG_A))
                .destination?.id
        ).toBe(a.id)
    })
})
