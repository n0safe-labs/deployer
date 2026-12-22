import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    BffClient,
    type BffClientShape,
    type BffEffectClient,
} from '../../../client/bff-client'
import {
    CredentialStore,
    type CredentialStoreShape,
} from '../../../client/credential-store'
import { CommandUsageError } from '../../../runtime/output-errors/errors'

import {
    AuditStreamSinkDisableCommand,
    AuditStreamSinkEnableCommand,
    AuditStreamSinkListCommand,
    AuditStreamSinkTestCommand,
} from './audit-stream.command'
import { AuditStreamCommandService } from './audit-stream.service'

const emptyStore = {} as CredentialStoreShape
const ID = '11111111-1111-4111-8111-111111111111'
const NOW = '2026-12-16T12:00:00.000Z'

const SINK = {
    id: ID,
    organizationId: null,
    scope: 'platform' as const,
    name: 'Production SIEM',
    kind: 'splunk_hec' as const,
    endpoint: 'https://93.184.216.34:8088',
    config: { tls: false },
    filter: {
        sources: ['platform_audit' as const],
        actionPrefixes: [],
        resourceTypePrefixes: [],
    },
    retryPolicy: {
        maxAttempts: 5,
        backoffBaseMs: 1000,
        backoffMaxMs: 60000,
        timeoutMs: 10000,
    },
    batchSize: 100,
    hasCredential: true,
    enabled: true,
    lastTestAt: null,
    lastTestStatus: null,
    lastTestError: null,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    rowVersion: 1,
    createdAt: NOW,
    updatedAt: NOW,
}

function bffWith(client: unknown): BffClientShape {
    return {
        connect: () =>
            Effect.succeed({
                apiUrl: 'http://bff.test',
                profile: null,
                credential: null,
                client: client as BffEffectClient,
            }),
    }
}

function run<A, E>(
    effect: Effect.Effect<
        A,
        E,
        AuditStreamCommandService | BffClient | CredentialStore
    >,
    client: unknown
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(BffClient, bffWith(client)),
            Effect.provideService(CredentialStore, emptyStore),
            Effect.provideService(
                AuditStreamCommandService,
                new AuditStreamCommandService.live() as never
            )
        )
    )
}

function fakeClient() {
    const calls: { method: string; input: unknown }[] = []
    const record = (method: string, result: unknown) => (input: unknown) => {
        calls.push({ method, input })
        return Effect.succeed(result)
    }
    return {
        client: {
            auditStream: {
                list: record('list', { items: [SINK] }),
                test: record('test', {
                    sink: { ...SINK, lastTestStatus: 'ok', lastTestAt: NOW },
                    result: { status: 'ok', reason: null, testedAt: NOW },
                }),
                enable: record('enable', {
                    ...SINK,
                    enabled: true,
                    rowVersion: 3,
                }),
                disable: record('disable', {
                    ...SINK,
                    enabled: false,
                    rowVersion: 2,
                }),
            },
        },
        calls,
    }
}

describe('AuditStreamCommandService', () => {
    it('lists sinks with filters and never prints a credential', async () => {
        const { client, calls } = fakeClient()
        const service = new AuditStreamCommandService.live()
        const result = await run(
            service.listSinks({ kind: 'splunk_hec', enabled: true }),
            client
        )
        expect(calls).toEqual([
            {
                method: 'list',
                input: { query: { kind: 'splunk_hec', enabled: 'true' } },
            },
        ])
        expect(result.human).toContain(ID)
        expect(result.human).toContain('splunk_hec')
        expect(result.human).toContain('credential=sealed')
        expect(result.human).not.toContain('hec-token')
    })

    it('sends optional test message and enable/disable rowVersion', async () => {
        const { client, calls } = fakeClient()
        const service = new AuditStreamCommandService.live()
        const tested = await run(service.testSink(ID, ' hello '), client)
        expect(tested.human).toContain('Connection test ok')
        await run(service.testSink(ID), client)
        await run(service.enableSink(ID, 2), client)
        const disabled = await run(service.disableSink(ID, 2), client)
        expect(disabled.human).toContain('checkpoint preserved')
        expect(calls).toEqual([
            {
                method: 'test',
                input: { params: { id: ID }, body: { message: 'hello' } },
            },
            {
                method: 'test',
                input: { params: { id: ID }, body: {} },
            },
            {
                method: 'enable',
                input: { params: { id: ID }, body: { rowVersion: 2 } },
            },
            {
                method: 'disable',
                input: { params: { id: ID }, body: { rowVersion: 2 } },
            },
        ])
    })
})

describe('audit-stream commands', () => {
    it('map list/test/enable/disable options to the service', async () => {
        const { client, calls } = fakeClient()
        await run(
            new AuditStreamSinkListCommand().execute([], {
                kind: 'webhook',
                enabled: 'false',
            }),
            client
        )
        await run(
            new AuditStreamSinkTestCommand().execute([ID], {
                message: ' ping ',
            }),
            client
        )
        await run(
            new AuditStreamSinkEnableCommand().execute([ID], {
                rowVersion: '2',
            }),
            client
        )
        await run(
            new AuditStreamSinkDisableCommand().execute([ID], {
                rowVersion: '2',
            }),
            client
        )
        expect(calls).toEqual([
            {
                method: 'list',
                input: { query: { kind: 'webhook', enabled: 'false' } },
            },
            {
                method: 'test',
                input: { params: { id: ID }, body: { message: 'ping' } },
            },
            {
                method: 'enable',
                input: { params: { id: ID }, body: { rowVersion: 2 } },
            },
            {
                method: 'disable',
                input: { params: { id: ID }, body: { rowVersion: 2 } },
            },
        ])
    })

    it('refuses missing ids and rowVersion usage errors', async () => {
        const { client } = fakeClient()
        await expect(
            run(new AuditStreamSinkTestCommand().execute([], {}), client)
        ).rejects.toBeInstanceOf(CommandUsageError)
        await expect(
            run(new AuditStreamSinkEnableCommand().execute([ID], {}), client)
        ).rejects.toBeInstanceOf(CommandUsageError)
        await expect(
            run(
                new AuditStreamSinkDisableCommand().execute([ID], {
                    rowVersion: '0',
                }),
                client
            )
        ).rejects.toBeInstanceOf(CommandUsageError)
    })
})
