import { Context, Effect } from 'effect'

import type {
    PlatformAuditExport,
    PlatformAuditPage,
    PlatformAuditRetention,
    PlatformAuditVerification,
} from '@deployer/bff-contracts'

import { BffClient } from '../../../client/bff-client'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

export type AuditListOptions = {
    readonly action?: string
    readonly beforeId?: number
    readonly limit: number
}

export type AuditVerifyOptions = {
    readonly fromId?: number
    readonly toId?: number
    readonly limit: number
}

export type AuditExportOptions = {
    readonly action?: string
    readonly format: 'ndjson' | 'csv'
    readonly limit: number
}

export type AuditCommandServiceShape = {
    readonly list: (
        options: AuditListOptions
    ) => Effect.Effect<
        CommandResult<PlatformAuditPage>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly verify: (
        options: AuditVerifyOptions
    ) => Effect.Effect<
        CommandResult<PlatformAuditVerification>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly export: (
        options: AuditExportOptions
    ) => Effect.Effect<
        CommandResult<PlatformAuditExport>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly retention: () => Effect.Effect<
        CommandResult<PlatformAuditRetention>,
        CommandError,
        BffClient | CredentialStore
    >
}

class AuditCommandServiceImpl implements AuditCommandServiceShape {
    list(
        options: AuditListOptions
    ): ReturnType<AuditCommandServiceShape['list']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const page = yield* client.audit.list({
                query: {
                    limit: options.limit,
                    ...(options.action === undefined
                        ? {}
                        : { action: options.action }),
                    ...(options.beforeId === undefined
                        ? {}
                        : { beforeId: options.beforeId }),
                },
            })
            return {
                data: page,
                human: renderAuditPage(page),
            }
        }).pipe(Effect.withSpan('cli.audit.list'))
    }

    verify(
        options: AuditVerifyOptions
    ): ReturnType<AuditCommandServiceShape['verify']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.audit.verify({
                query: {
                    limit: options.limit,
                    ...(options.fromId === undefined
                        ? {}
                        : { fromId: options.fromId }),
                    ...(options.toId === undefined
                        ? {}
                        : { toId: options.toId }),
                },
            })
            return {
                data: result,
                human: result.ok
                    ? `Chain verified (${String(result.checked)} event(s)).`
                    : `Chain broken at ${String(result.broken?.id ?? 'unknown')}: ${result.broken?.reason ?? 'unknown reason'}`,
            }
        }).pipe(Effect.withSpan('cli.audit.verify'))
    }

    export(
        options: AuditExportOptions
    ): ReturnType<AuditCommandServiceShape['export']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const exported = yield* client.audit.export({
                query: {
                    format: options.format,
                    limit: options.limit,
                    ...(options.action === undefined
                        ? {}
                        : { action: options.action }),
                },
            })
            return {
                data: exported,
                human: `Exported ${String(exported.manifest.count)} event(s) to ${exported.filename}${exported.manifest.truncated ? ' (truncated at the cap)' : ''}.`,
            }
        }).pipe(Effect.withSpan('cli.audit.export'))
    }

    retention(): ReturnType<AuditCommandServiceShape['retention']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const retention = yield* client.audit.retention({})
            return {
                data: retention,
                human: [
                    `Retention: ${String(retention.retentionDays ?? 'disabled')} day(s)${retention.usable ? '' : ' (not usable)'}`,
                    `Events: ${String(retention.eventCount)}  checkpoints: ${String(retention.checkpointCount)}  cutoff: ${retention.cutoff ?? 'none'}`,
                ].join('\n'),
            }
        }).pipe(Effect.withSpan('cli.audit.retention'))
    }
}

function renderAuditPage(page: PlatformAuditPage): string {
    if (page.items.length === 0) return 'No audit events.'
    const lines = page.items.map(
        (event) =>
            `${event.occurredAt}  ${event.action}  ${event.actorLabel}  ${event.summary}`
    )
    if (page.hasMore && page.nextCursor !== null) {
        lines.push(`More: --before-id ${String(page.nextCursor)}`)
    }
    return lines.join('\n')
}

export class AuditCommandService extends Context.Service<
    AuditCommandService,
    AuditCommandServiceShape
>()('cli/commands/AuditCommandService') {
    static readonly live = AuditCommandServiceImpl
}
