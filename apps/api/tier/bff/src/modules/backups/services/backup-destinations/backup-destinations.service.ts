import { Context, Effect, Result } from 'effect'

import type {
    BackupDestinationsCreate,
    BackupDestinationsDeleteQuery,
    BackupDestinationsDestination,
    BackupDestinationsList,
    BackupDestinationsListQuery,
    BackupDestinationsScheduleDestination,
    BackupDestinationsSetScheduleDestination,
    BackupDestinationsTest,
    BackupDestinationsUpdate,
} from '@deployer/bff-contracts/modules/backups/backup-destinations'
import { backupDestinationAdapterContract } from '@deployer/runtime-contracts/modules/backup-destinations'
import type { BackupDestinationAdapterInput } from '@deployer/runtime-contracts/modules/backup-destinations'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { BackupsClientsPort } from '../../backups.clients.port'
import { PlatformAuditRepository } from '../../../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../../../platform-audit/services/platform-audit.metadata'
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
    type BackupDestinationRecord,
    type BackupScheduleDestinationView,
} from '../../backup-destinations.port'
import {
    sanitizeBackupDestinationReason,
    secretsOfCredentials,
    validateBackupDestinationConfig,
} from '../../backup-destinations.rules'

export type BackupDestinationAuditActor = {
    readonly userId: string
    readonly label: string
}

export type BackupDestinationsServiceShape = {
    readonly list: (
        query?: BackupDestinationsListQuery
    ) => Effect.Effect<
        BackupDestinationsList,
        unknown,
        | BackupDestinationRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly get: (
        id: string
    ) => Effect.Effect<
        BackupDestinationsDestination,
        unknown,
        BackupDestinationRepository | DatabasePort
    >
    readonly create: (
        actor: BackupDestinationAuditActor,
        input: BackupDestinationsCreate
    ) => Effect.Effect<
        BackupDestinationsDestination,
        unknown,
        | BackupDestinationRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly update: (
        actor: BackupDestinationAuditActor,
        id: string,
        input: BackupDestinationsUpdate
    ) => Effect.Effect<
        BackupDestinationsDestination,
        unknown,
        | BackupDestinationRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly remove: (
        actor: BackupDestinationAuditActor,
        id: string,
        query?: BackupDestinationsDeleteQuery
    ) => Effect.Effect<
        { readonly deleted: true },
        unknown,
        | BackupDestinationRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly test: (
        actor: BackupDestinationAuditActor,
        id: string
    ) => Effect.Effect<
        BackupDestinationsTest,
        unknown,
        | BackupDestinationRepository
        | BackupsClientsPort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly scheduleDestination: () => Effect.Effect<
        BackupDestinationsScheduleDestination,
        unknown,
        BackupDestinationRepository | DatabasePort
    >
    readonly setScheduleDestination: (
        actor: BackupDestinationAuditActor,
        input: BackupDestinationsSetScheduleDestination
    ) => Effect.Effect<
        BackupDestinationsScheduleDestination,
        unknown,
        | BackupDestinationRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
}

const iso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

/** Map a read record to the secret-free contract view. */
export function toBackupDestinationView(
    record: BackupDestinationRecord
): BackupDestinationsDestination {
    return {
        id: record.id,
        organizationId: record.organizationId,
        name: record.name,
        kind: record.kind,
        endpoint: record.endpoint,
        region: record.region,
        bucket: record.bucket,
        prefix: record.prefix,
        forcePathStyle: record.forcePathStyle,
        accessKeyId: record.accessKeyId,
        mountPath: record.mountPath,
        host: record.host,
        port: record.port,
        username: record.username,
        remotePath: record.remotePath,
        options: { ...record.options },
        hasCredential: record.hasCredential,
        status: record.status,
        lastTestedAt: iso(record.lastTestedAt),
        lastTestResult:
            record.lastTestResult === null
                ? null
                : {
                      status: record.lastTestResult,
                      reason: record.lastTestReason,
                  },
        createdBy: record.createdBy,
        updatedBy: record.updatedBy,
        rowVersion: record.rowVersion,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
    }
}

function toAdapterInput(
    record: BackupDestinationCredentialRecord
): BackupDestinationAdapterInput {
    return {
        kind: record.kind,
        endpoint: record.endpoint,
        region: record.region,
        bucket: record.bucket,
        prefix: record.prefix,
        forcePathStyle: record.forcePathStyle,
        accessKeyId: record.accessKeyId,
        mountPath: record.mountPath,
        host: record.host,
        port: record.port,
        username: record.username,
        remotePath: record.remotePath,
        options: { ...record.options },
        credentials: record.credentials ?? {},
    }
}

function messageOf(cause: unknown): string {
    if (typeof cause === 'object' && cause !== null) {
        const publicMessage = (cause as { readonly publicMessage?: unknown })
            .publicMessage
        if (typeof publicMessage === 'function') {
            const value: unknown = (publicMessage as () => unknown).call(cause)
            if (typeof value === 'string' && value.trim() !== '') {
                return value
            }
        }
        const message = (cause as { readonly message?: unknown }).message
        if (typeof message === 'string' && message.trim() !== '') return message
    }
    if (cause instanceof Error && cause.message.trim() !== '') {
        return cause.message
    }
    return String(cause)
}

function bindingResponse(
    binding: BackupScheduleDestinationView | null
): BackupDestinationsScheduleDestination {
    return {
        destination:
            binding?.destination === undefined
                ? null
                : binding.destination === null
                  ? null
                  : toBackupDestinationView(binding.destination),
        updatedAt: binding?.binding.updatedAt.toISOString() ?? null,
        updatedBy: binding?.binding.updatedBy ?? null,
    }
}

const sameFields = (
    left: BackupDestinationRecord,
    right: BackupDestinationRecord
): boolean =>
    left.kind === right.kind &&
    left.endpoint === right.endpoint &&
    left.region === right.region &&
    left.bucket === right.bucket &&
    left.prefix === right.prefix &&
    left.forcePathStyle === right.forcePathStyle &&
    left.accessKeyId === right.accessKeyId &&
    left.mountPath === right.mountPath &&
    left.host === right.host &&
    left.port === right.port &&
    left.username === right.username &&
    left.remotePath === right.remotePath &&
    JSON.stringify(left.options) === JSON.stringify(right.options)

class BackupDestinationsServiceImpl implements BackupDestinationsServiceShape {
    private audit(input: {
        readonly actor: BackupDestinationAuditActor
        readonly action: string
        readonly resourceId?: string
        readonly summary: string
        readonly method: string
        readonly path: string
        readonly status: number
        readonly changedKeys?: readonly string[]
    }): Effect.Effect<
        void,
        never,
        PlatformAuditService | PlatformAuditRepository | DatabasePort
    > {
        return Effect.gen(function* () {
            const audit = yield* PlatformAuditService
            yield* audit.recordQuietly({
                actorUserId: input.actor.userId,
                actorLabel: input.actor.label,
                action: input.action,
                resourceType: 'backup_destination',
                ...(input.resourceId === undefined
                    ? {}
                    : { resourceId: input.resourceId }),
                summary: input.summary.slice(0, 2000),
                metadata:
                    input.changedKeys === undefined
                        ? requestAuditMetadata(
                              input.method,
                              input.path,
                              input.status
                          )
                        : requestAuditMetadata(
                              input.method,
                              input.path,
                              input.status,
                              input.changedKeys
                          ),
            })
        })
    }

    list(
        query: BackupDestinationsListQuery = {}
    ): ReturnType<BackupDestinationsServiceShape['list']> {
        return Effect.gen(function* () {
            const repository = yield* BackupDestinationRepository
            const records = yield* repository.listDestinations({
                organizationId: currentOrganizationId(),
                ...(query.kind === undefined ? {} : { kind: query.kind }),
                ...(query.status === undefined ? {} : { status: query.status }),
                ...(query.limit === undefined ? {} : { limit: query.limit }),
            })
            return { items: records.map(toBackupDestinationView) }
        })
    }

    get(id: string): ReturnType<BackupDestinationsServiceShape['get']> {
        return Effect.gen(function* () {
            const repository = yield* BackupDestinationRepository
            const record = yield* repository.findDestinationById(
                id,
                currentOrganizationId()
            )
            if (record === null) {
                return yield* new BackupDestinationNotFoundError({
                    destinationId: id,
                })
            }
            return toBackupDestinationView(record)
        })
    }

    create(
        actor: BackupDestinationAuditActor,
        input: BackupDestinationsCreate
    ): ReturnType<BackupDestinationsServiceShape['create']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* BackupDestinationRepository
            const organizationId = currentOrganizationId()
            const name = input.name.trim()
            const validated = validateBackupDestinationConfig({
                ...input,
                existingCredentials: null,
            })
            if (!validated.ok) {
                return yield* new BackupDestinationInvalidError({
                    reason: validated.reason,
                })
            }
            const existing = yield* repository.findDestinationByName(
                organizationId,
                name
            )
            if (existing !== null) {
                return yield* new BackupDestinationNameTakenError({ name })
            }
            const record = yield* repository.insertDestination({
                organizationId,
                name,
                ...validated.fields,
                credentials: validated.credentials,
                createdBy: actor.userId,
            })
            yield* this.audit({
                actor,
                action: 'backup_destination.created',
                resourceId: record.id,
                summary: `Created backup destination '${record.name}' (${record.kind})`,
                method: 'POST',
                path: '/backup-destinations',
                status: 200,
                changedKeys: ['name', 'kind', 'config'],
            })
            return toBackupDestinationView(record)
        })
    }

    update(
        actor: BackupDestinationAuditActor,
        id: string,
        input: BackupDestinationsUpdate
    ): ReturnType<BackupDestinationsServiceShape['update']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* BackupDestinationRepository
            const organizationId = currentOrganizationId()
            const current = yield* repository.findDestinationById(
                id,
                organizationId
            )
            if (current === null) {
                return yield* new BackupDestinationNotFoundError({
                    destinationId: id,
                })
            }
            if (input.rowVersion !== current.rowVersion) {
                return yield* new BackupDestinationStaleError({
                    destinationId: id,
                    expectedRowVersion: input.rowVersion,
                })
            }
            const credential = yield* repository.findDestinationCredentialById(
                id,
                organizationId
            )
            const existingCredentials = credential?.credentials ?? null
            const validated = validateBackupDestinationConfig({
                kind: input.kind ?? current.kind,
                endpoint:
                    input.endpoint !== undefined
                        ? input.endpoint
                        : current.endpoint,
                region:
                    input.region !== undefined ? input.region : current.region,
                bucket:
                    input.bucket !== undefined ? input.bucket : current.bucket,
                prefix:
                    input.prefix !== undefined ? input.prefix : current.prefix,
                forcePathStyle:
                    input.forcePathStyle !== undefined
                        ? input.forcePathStyle
                        : current.forcePathStyle,
                accessKeyId:
                    input.accessKeyId !== undefined
                        ? input.accessKeyId
                        : current.accessKeyId,
                mountPath:
                    input.mountPath !== undefined
                        ? input.mountPath
                        : current.mountPath,
                host: input.host !== undefined ? input.host : current.host,
                port: input.port !== undefined ? input.port : current.port,
                username:
                    input.username !== undefined
                        ? input.username
                        : current.username,
                remotePath:
                    input.remotePath !== undefined
                        ? input.remotePath
                        : current.remotePath,
                options:
                    input.options !== undefined
                        ? input.options
                        : current.options,
                secretAccessKey: input.secretAccessKey,
                sessionToken: input.sessionToken,
                password: input.password,
                privateKey: input.privateKey,
                passphrase: input.passphrase,
                existingCredentials,
            })
            if (!validated.ok) {
                return yield* new BackupDestinationInvalidError({
                    reason: validated.reason,
                })
            }
            const name =
                input.name === undefined ? current.name : input.name.trim()
            if (name !== current.name) {
                const existing = yield* repository.findDestinationByName(
                    organizationId,
                    name,
                    id
                )
                if (existing !== null) {
                    return yield* new BackupDestinationNameTakenError({ name })
                }
            }
            const credentialsChanged =
                input.secretAccessKey !== undefined ||
                input.sessionToken !== undefined ||
                input.password !== undefined ||
                input.privateKey !== undefined ||
                input.passphrase !== undefined
            const configChanged = !sameFields(
                {
                    ...current,
                    ...validated.fields,
                },
                current
            )
            const updated = yield* repository.updateDestination({
                id,
                organizationId,
                expectedRowVersion: input.rowVersion,
                patch: {
                    name,
                    ...validated.fields,
                    credentials: validated.credentials,
                    updatedBy: actor.userId,
                    resetTest: credentialsChanged || configChanged,
                },
            })
            if (updated === null) {
                return yield* new BackupDestinationStaleError({
                    destinationId: id,
                    expectedRowVersion: input.rowVersion,
                })
            }
            yield* this.audit({
                actor,
                action: 'backup_destination.updated',
                resourceId: updated.id,
                summary: `Updated backup destination '${updated.name}' (${updated.kind})`,
                method: 'PATCH',
                path: `/backup-destinations/${id}`,
                status: 200,
                changedKeys: [
                    ...(name !== current.name ? ['name'] : []),
                    ...(configChanged ? ['config'] : []),
                    ...(credentialsChanged ? ['credentials'] : []),
                ],
            })
            return toBackupDestinationView(updated)
        })
    }

    remove(
        actor: BackupDestinationAuditActor,
        id: string,
        query: BackupDestinationsDeleteQuery = {}
    ): ReturnType<BackupDestinationsServiceShape['remove']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* BackupDestinationRepository
            const organizationId = currentOrganizationId()
            const current = yield* repository.findDestinationById(
                id,
                organizationId
            )
            if (current === null) {
                return yield* new BackupDestinationNotFoundError({
                    destinationId: id,
                })
            }
            if (
                query.rowVersion !== undefined &&
                query.rowVersion !== current.rowVersion
            ) {
                return yield* new BackupDestinationStaleError({
                    destinationId: id,
                    expectedRowVersion: query.rowVersion,
                })
            }
            const deleted = yield* repository.deleteDestination({
                id,
                organizationId,
                ...(query.rowVersion === undefined
                    ? {}
                    : { expectedRowVersion: query.rowVersion }),
            })
            if (!deleted) {
                return yield* new BackupDestinationStaleError({
                    destinationId: id,
                    expectedRowVersion: query.rowVersion ?? current.rowVersion,
                })
            }
            yield* this.audit({
                actor,
                action: 'backup_destination.deleted',
                resourceId: id,
                summary: `Deleted backup destination '${current.name}' (${current.kind})`,
                method: 'DELETE',
                path: `/backup-destinations/${id}`,
                status: 200,
                changedKeys: [],
            })
            return { deleted: true as const }
        })
    }

    test(
        actor: BackupDestinationAuditActor,
        id: string
    ): ReturnType<BackupDestinationsServiceShape['test']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* BackupDestinationRepository
            const clients = yield* BackupsClientsPort
            const organizationId = currentOrganizationId()
            const credential = yield* repository.findDestinationCredentialById(
                id,
                organizationId
            )
            if (credential === null) {
                return yield* new BackupDestinationNotFoundError({
                    destinationId: id,
                })
            }
            const runtime = clients.effectFor(
                'runtime',
                backupDestinationAdapterContract
            )
            const attempted = yield* Effect.result(
                runtime.test(toAdapterInput(credential))
            )
            const testedAt = new Date()
            const secrets = secretsOfCredentials(credential.credentials)
            const persist = (status: 'ok' | 'failed', reason: string | null) =>
                repository.setDestinationTestResult({
                    id,
                    organizationId,
                    expectedRowVersion: credential.rowVersion,
                    status,
                    testedAt,
                    reason,
                    updatedBy: actor.userId,
                })

            if (Result.isFailure(attempted)) {
                const reason = sanitizeBackupDestinationReason(
                    messageOf(attempted.failure),
                    secrets
                )
                const updated = yield* persist('failed', reason)
                if (updated === null) {
                    return yield* new BackupDestinationStaleError({
                        destinationId: id,
                        expectedRowVersion: credential.rowVersion,
                    })
                }
                yield* this.audit({
                    actor,
                    action: 'backup_destination.tested',
                    resourceId: id,
                    summary: `Tested backup destination '${credential.name}' (${credential.kind}): failed (${reason})`,
                    method: 'POST',
                    path: `/backup-destinations/${id}/test`,
                    status: 502,
                    changedKeys: ['status'],
                })
                return yield* new BackupDestinationTestFailedError({
                    destinationId: id,
                    reason,
                })
            }

            const outcome = attempted.success
            if (outcome.status === 'ok') {
                const updated = yield* persist('ok', null)
                if (updated === null) {
                    return yield* new BackupDestinationStaleError({
                        destinationId: id,
                        expectedRowVersion: credential.rowVersion,
                    })
                }
                yield* this.audit({
                    actor,
                    action: 'backup_destination.tested',
                    resourceId: id,
                    summary: `Tested backup destination '${credential.name}' (${credential.kind}): ok`,
                    method: 'POST',
                    path: `/backup-destinations/${id}/test`,
                    status: 200,
                    changedKeys: ['status'],
                })
                return {
                    destination: toBackupDestinationView(updated),
                    result: {
                        status: 'ok' as const,
                        reason: null,
                        testedAt: testedAt.toISOString(),
                    },
                }
            }

            if (outcome.status === 'dependency_missing') {
                const dependency = outcome.dependency ?? 'external dependency'
                const manualPath =
                    outcome.manualPath ??
                    'perform the destination check manually'
                const reason = sanitizeBackupDestinationReason(
                    `backup_destination_dependency_missing: ${dependency} is unavailable; manual path: ${manualPath}`,
                    secrets
                )
                const updated = yield* persist('failed', reason)
                if (updated === null) {
                    return yield* new BackupDestinationStaleError({
                        destinationId: id,
                        expectedRowVersion: credential.rowVersion,
                    })
                }
                yield* this.audit({
                    actor,
                    action: 'backup_destination.tested',
                    resourceId: id,
                    summary: `Tested backup destination '${credential.name}' (${credential.kind}): dependency missing (${dependency})`,
                    method: 'POST',
                    path: `/backup-destinations/${id}/test`,
                    status: 424,
                    changedKeys: ['status'],
                })
                return yield* new BackupDestinationDependencyMissingError({
                    destinationId: id,
                    dependency,
                    manualPath,
                    reason: outcome.reason ?? 'dependency missing',
                })
            }

            const reason = sanitizeBackupDestinationReason(
                outcome.reason ??
                    'the adapter reported failure without a reason',
                secrets
            )
            const updated = yield* persist('failed', reason)
            if (updated === null) {
                return yield* new BackupDestinationStaleError({
                    destinationId: id,
                    expectedRowVersion: credential.rowVersion,
                })
            }
            yield* this.audit({
                actor,
                action: 'backup_destination.tested',
                resourceId: id,
                summary: `Tested backup destination '${credential.name}' (${credential.kind}): failed (${reason})`,
                method: 'POST',
                path: `/backup-destinations/${id}/test`,
                status: 502,
                changedKeys: ['status'],
            })
            return yield* new BackupDestinationTestFailedError({
                destinationId: id,
                reason,
            })
        })
    }

    scheduleDestination(): ReturnType<
        BackupDestinationsServiceShape['scheduleDestination']
    > {
        return Effect.gen(function* () {
            const repository = yield* BackupDestinationRepository
            const binding = yield* repository.readScheduleBinding(
                currentOrganizationId()
            )
            return bindingResponse(binding)
        })
    }

    setScheduleDestination(
        actor: BackupDestinationAuditActor,
        input: BackupDestinationsSetScheduleDestination
    ): ReturnType<BackupDestinationsServiceShape['setScheduleDestination']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* BackupDestinationRepository
            const organizationId = currentOrganizationId()
            if (input.destinationId === null) {
                const cleared = yield* repository.clearScheduleBinding({
                    organizationId,
                    updatedBy: actor.userId,
                })
                yield* this.audit({
                    actor,
                    action: 'backup_schedule.destination_cleared',
                    summary:
                        'Cleared the platform backup schedule destination binding',
                    method: 'PUT',
                    path: '/backups/schedule/destination',
                    status: 200,
                    changedKeys: ['destinationId'],
                })
                return bindingResponse(cleared)
            }
            const destination = yield* repository.findDestinationById(
                input.destinationId,
                organizationId
            )
            if (destination === null) {
                return yield* new BackupDestinationNotFoundError({
                    destinationId: input.destinationId,
                })
            }
            if (destination.status === 'failed') {
                return yield* new BackupScheduleDestinationInvalidError({
                    reason: 'The destination failed its last connection test; fix it and pass a test before binding it to the schedule.',
                })
            }
            const bound = yield* repository.upsertScheduleBinding({
                organizationId,
                destinationId: destination.id,
                updatedBy: actor.userId,
            })
            yield* this.audit({
                actor,
                action: 'backup_schedule.destination_bound',
                resourceId: destination.id,
                summary: `Bound platform backup schedule to destination '${destination.name}' (${destination.kind})`,
                method: 'PUT',
                path: '/backups/schedule/destination',
                status: 200,
                changedKeys: ['destinationId'],
            })
            return bindingResponse(bound)
        })
    }
}

export class BackupDestinationsService extends Context.Service<
    BackupDestinationsService,
    BackupDestinationsServiceShape
>()('bff/BackupDestinationsService') {
    static readonly live = BackupDestinationsServiceImpl
}
