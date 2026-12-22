import { Context, Effect } from 'effect'

import type {
    AuditSiemKind,
    AuditSiemList,
    AuditSiemSink,
    AuditSiemTest,
} from '@deployer/bff-contracts/modules/audit-stream/audit-stream'

import { BffClient } from '../../../client/bff-client'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

/**
 * The BFF audit-stream namespace is structurally typed here until generated SDK
 * regeneration includes `auditStream`; the shapes are the contract schemas.
 */
type AuditStreamClientShape = {
    readonly list: (input: {
        readonly query: {
            readonly kind?: AuditSiemKind
            readonly enabled?: 'true' | 'false'
        }
    }) => Effect.Effect<AuditSiemList, unknown>
    readonly test: (input: {
        readonly params: { readonly id: string }
        readonly body: { readonly message?: string }
    }) => Effect.Effect<AuditSiemTest, unknown>
    readonly enable: (input: {
        readonly params: { readonly id: string }
        readonly body: { readonly rowVersion: number }
    }) => Effect.Effect<AuditSiemSink, unknown>
    readonly disable: (input: {
        readonly params: { readonly id: string }
        readonly body: { readonly rowVersion: number }
    }) => Effect.Effect<AuditSiemSink, unknown>
}

function auditStreamOf(client: unknown): AuditStreamClientShape {
    return (client as { readonly auditStream: AuditStreamClientShape })
        .auditStream
}

export type AuditStreamListOptions = {
    readonly kind?: AuditSiemKind
    readonly enabled?: boolean
}

function sinkLine(sink: AuditSiemSink): string {
    const scope =
        sink.organizationId === null
            ? 'platform'
            : `organization ${sink.organizationId}`
    const test =
        sink.lastTestStatus === null
            ? 'untested'
            : `${sink.lastTestStatus}${sink.lastTestError === null ? '' : ` (${sink.lastTestError})`}`
    return `${sink.id}  ${sink.name}  ${sink.kind}  ${scope}  ${sink.enabled ? 'enabled' : 'disabled'}  credential=${sink.hasCredential ? 'sealed' : 'missing'}  test=${test}  v${String(sink.rowVersion)}`
}

export type AuditStreamCommandServiceShape = {
    readonly listSinks: (
        options: AuditStreamListOptions
    ) => Effect.Effect<
        CommandResult<AuditSiemList>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly testSink: (
        id: string,
        message?: string
    ) => Effect.Effect<
        CommandResult<AuditSiemTest>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly enableSink: (
        id: string,
        rowVersion: number
    ) => Effect.Effect<
        CommandResult<AuditSiemSink>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly disableSink: (
        id: string,
        rowVersion: number
    ) => Effect.Effect<
        CommandResult<AuditSiemSink>,
        CommandError,
        BffClient | CredentialStore
    >
}

class AuditStreamCommandServiceImpl implements AuditStreamCommandServiceShape {
    listSinks(
        options: AuditStreamListOptions
    ): ReturnType<AuditStreamCommandServiceShape['listSinks']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const list = yield* auditStreamOf(client).list({
                query: {
                    ...(options.kind === undefined
                        ? {}
                        : { kind: options.kind }),
                    ...(options.enabled === undefined
                        ? {}
                        : { enabled: options.enabled ? 'true' : 'false' }),
                },
            })
            return {
                data: list,
                human:
                    list.items.length === 0
                        ? 'No audit SIEM sinks.'
                        : list.items.map(sinkLine).join('\n'),
            }
        }).pipe(Effect.withSpan('cli.audit-stream.sink.list'))
    }

    testSink(
        id: string,
        message?: string
    ): ReturnType<AuditStreamCommandServiceShape['testSink']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* auditStreamOf(client).test({
                params: { id },
                body:
                    message === undefined || message.trim() === ''
                        ? {}
                        : { message: message.trim() },
            })
            return {
                data: result,
                human: `Connection test ${result.result.status} for ${result.sink.name} at ${result.result.testedAt}`,
            }
        }).pipe(Effect.withSpan('cli.audit-stream.sink.test'))
    }

    enableSink(
        id: string,
        rowVersion: number
    ): ReturnType<AuditStreamCommandServiceShape['enableSink']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const sink = yield* auditStreamOf(client).enable({
                params: { id },
                body: { rowVersion },
            })
            return {
                data: sink,
                human: `Enabled audit SIEM sink ${sink.name} (${sink.id}); checkpoint preserved. v${String(sink.rowVersion)}`,
            }
        }).pipe(Effect.withSpan('cli.audit-stream.sink.enable'))
    }

    disableSink(
        id: string,
        rowVersion: number
    ): ReturnType<AuditStreamCommandServiceShape['disableSink']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const sink = yield* auditStreamOf(client).disable({
                params: { id },
                body: { rowVersion },
            })
            return {
                data: sink,
                human: `Disabled audit SIEM sink ${sink.name} (${sink.id}); checkpoint preserved. v${String(sink.rowVersion)}`,
            }
        }).pipe(Effect.withSpan('cli.audit-stream.sink.disable'))
    }
}

export class AuditStreamCommandService extends Context.Service<
    AuditStreamCommandService,
    AuditStreamCommandServiceShape
>()('cli/commands/AuditStreamCommandService') {
    static readonly live = AuditStreamCommandServiceImpl
}
