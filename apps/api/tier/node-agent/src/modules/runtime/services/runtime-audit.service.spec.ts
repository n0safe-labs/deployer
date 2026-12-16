import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Clock, Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import {
    AuditUnavailableError,
    unixAuditTargetHash,
    type UnixAuditEntry,
} from '@deployer/effect-unix'

import {
    openRuntimeGovernanceStore,
    type RuntimeGovernanceStoreShape,
} from '../../../local/runtime-audit-store/runtime-audit-store'
import { openSqlite } from '../../../local/sqlite'

import { RuntimeAuditService } from './runtime-audit.service'

const dirs: string[] = []
const freshDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'runtime-audit-service-'))
    dirs.push(dir)
    return dir
}
afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

const entry = (overrides: Partial<UnixAuditEntry> = {}): UnixAuditEntry => ({
    workloadId: 'wl-1',
    serviceId: 'svc-api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    nodeId: 'node-1',
    action: '/v1/meta',
    procedure: '/v1/meta',
    method: 'GET',
    pathname: '/api/v1/meta',
    scope: 'identity',
    decision: 'allowed',
    status: 200,
    errorCode: null,
    targetHash: unixAuditTargetHash('GET', '/api/v1/meta'),
    requestId: 'req-1',
    occurredAt: 1_700_000_000_000,
    ...overrides,
})

const fixedClock = (millis: number): Clock.Clock => {
    const nanos = BigInt(millis) * 1_000_000n
    return {
        currentTimeMillisUnsafe: () => millis,
        currentTimeMillis: Effect.succeed(millis),
        monotonicTimeNanosUnsafe: () => nanos,
        monotonicTimeNanos: Effect.succeed(nanos),
        currentTimeNanosUnsafe: () => nanos,
        currentTimeNanos: Effect.succeed(nanos),
        sleep: () => Effect.void,
    }
}

async function serviceWithStore(dir = freshDir()): Promise<{
    readonly dir: string
    readonly store: RuntimeGovernanceStoreShape
    readonly service: RuntimeAuditService['Service']
}> {
    const store = await openRuntimeGovernanceStore(dir)
    return {
        dir,
        store,
        service: new RuntimeAuditService.live(store),
    }
}

describe('RuntimeAuditService', () => {
    it('records immutable entries, verifies the chain, checkpoints and exports JSONL', async () => {
        const { service, store } = await serviceWithStore()
        await run(
            service.record(
                entry({
                    requestId: 'req-1',
                    decision: 'allowed',
                    status: 200,
                    occurredAt: 1_700_000_000_000,
                })
            )
        )
        await run(
            service.record(
                entry({
                    requestId: 'req-2',
                    decision: 'denied',
                    status: 429,
                    errorCode: 'TOO_MANY_REQUESTS',
                    occurredAt: 1_700_000_000_001,
                })
            )
        )
        await run(
            service.record(
                entry({
                    requestId: 'req-3',
                    decision: 'error',
                    status: 503,
                    errorCode: 'AUDIT_UNAVAILABLE',
                    occurredAt: 1_700_000_000_002,
                })
            )
        )

        const report = await run(service.verify())
        expect(report).toMatchObject({
            ok: true,
            checked: 3,
            headSeq: 3,
        })

        const checkpoint = await run(
            Effect.provideService(
                service.checkpoint(),
                Clock.Clock,
                fixedClock(1_700_000_000_500)
            )
        )
        expect(checkpoint).toMatchObject({
            headSeq: 3,
            headHash: report.headHash,
            createdAt: 1_700_000_000_500,
        })
        expect(checkpoint.digest).toMatch(/^[0-9a-f]{64}$/)

        const jsonl = await run(service.exportJsonl())
        const lines = jsonl.split('\n')
        expect(lines).toHaveLength(3)
        expect(
            lines.map(
                (line) => (JSON.parse(line) as { requestId: string }).requestId
            )
        ).toEqual(['req-1', 'req-2', 'req-3'])
        expect(lines[1]).not.toContain('errorMessage')
        expect(JSON.stringify(await run(service.events()))).not.toContain(
            'authorization'
        )
        await run(store.close())
    })

    it('projects only allow-listed fields even if the entry carries extra runtime secrets', async () => {
        const { service, store } = await serviceWithStore()
        const dangerous = {
            ...entry({ requestId: 'req-secret' }),
            authorization: 'Bearer super-secret-token',
            token: 'super-secret-token',
            body: 'super-secret-body',
        } as unknown as UnixAuditEntry
        await run(service.record(dangerous))

        const jsonl = await run(service.exportJsonl())
        expect(jsonl).not.toContain('super-secret-token')
        expect(jsonl).not.toContain('super-secret-body')
        expect(jsonl).not.toContain('authorization')
        await run(store.close())
    })

    it('detects tampering after reopening the store', async () => {
        const dir = freshDir()
        const first = await serviceWithStore(dir)
        await run(first.service.record(entry({ requestId: 'req-1' })))
        await run(first.service.record(entry({ requestId: 'req-2' })))
        await run(first.store.close())

        const handle = await openSqlite(join(dir, 'runtime-governance.db'))
        handle
            .prepare(
                'UPDATE runtime_audit_events SET status = 403 WHERE seq = 2'
            )
            .run()
        handle.close()

        const reopened = await serviceWithStore(dir)
        const report = await run(reopened.service.verify())
        expect(report.ok).toBe(false)
        expect(report.firstBroken).toEqual({
            seq: 2,
            reason: 'hash-mismatch',
        })
        await run(reopened.store.close())
    })

    it('stamps traceparent from the trace registry without leaking headers or tokens', async () => {
        const dir = freshDir()
        const store = await openRuntimeGovernanceStore(dir)
        const traceparent =
            '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
        const service = new RuntimeAuditService.live(store, {
            get: (requestId) =>
                requestId === 'req-trace' ? traceparent : undefined,
        })

        await run(service.record(entry({ requestId: 'req-trace' })))
        await run(service.record(entry({ requestId: 'req-untraced' })))

        const events = await run(service.events())
        expect(events.map((event) => event.traceparent)).toEqual([
            traceparent,
            null,
        ])
        const jsonl = await run(service.exportJsonl())
        expect(jsonl).toContain(traceparent)
        expect(jsonl).not.toContain('authorization')
        expect(await run(service.verify())).toMatchObject({
            ok: true,
            checked: 2,
        })
        await run(store.close())

        const noRegistry = await serviceWithStore()
        await run(noRegistry.service.record(entry({ requestId: 'req-1' })))
        const eventsWithoutRegistry = await run(noRegistry.service.events())
        expect(eventsWithoutRegistry[0]?.traceparent).toBe(null)
        await run(noRegistry.store.close())
    })

    it('maps a closed store failure to typed AuditUnavailableError', async () => {
        const { service, store } = await serviceWithStore()
        await run(store.close())

        const recordError = await run(service.record(entry()).pipe(Effect.flip))
        expect(recordError).toBeInstanceOf(AuditUnavailableError)
        expect(recordError).toMatchObject({
            status: 503,
            code: 'AUDIT_UNAVAILABLE',
            message: 'Audit logging is unavailable',
        })

        const verifyError = await run(service.verify().pipe(Effect.flip))
        expect(verifyError).toBeInstanceOf(AuditUnavailableError)
        const exportError = await run(service.exportJsonl().pipe(Effect.flip))
        expect(exportError).toBeInstanceOf(AuditUnavailableError)
        const checkpointError = await run(
            service.checkpoint().pipe(Effect.flip)
        )
        expect(checkpointError).toBeInstanceOf(AuditUnavailableError)
    })
})
