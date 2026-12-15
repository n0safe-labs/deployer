import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import {
    RUNTIME_AUDIT_GENESIS_HASH,
    runtimeAuditEventHash,
    type RuntimeAuditEventInput,
} from '../../modules/runtime/rules/runtime-audit/runtime-audit'
import { openSqlite } from '../sqlite'

import {
    RuntimeGovernanceStoreError,
    openRuntimeGovernanceStore,
    runtimeGovernanceStoreOver,
} from './runtime-audit-store'

const dirs: string[] = []
const freshDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'runtime-audit-store-'))
    dirs.push(dir)
    return dir
}
afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

const entry = (
    overrides: Partial<RuntimeAuditEventInput> = {}
): RuntimeAuditEventInput => ({
    occurredAt: 1_700_000_000_000,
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
    scope: null,
    decision: 'allowed',
    status: 200,
    errorCode: null,
    targetHash: 'a'.repeat(64),
    requestId: 'req-1',
    ...overrides,
})

const DB_FILE = 'runtime-governance.db'

describe('runtime governance store audit chain', () => {
    it('appends ordered events linked from genesis and verifies the chain', async () => {
        const store = await openRuntimeGovernanceStore(freshDir())

        const first = await run(
            store.appendAuditEvent(entry({ requestId: 'req-1' }))
        )
        const second = await run(
            store.appendAuditEvent(
                entry({ requestId: 'req-2', occurredAt: 1_700_000_000_001 })
            )
        )
        const third = await run(
            store.appendAuditEvent(
                entry({ requestId: 'req-3', occurredAt: 1_700_000_000_002 })
            )
        )

        expect([first.seq, second.seq, third.seq]).toEqual([1, 2, 3])
        expect(first.prevHash).toBe(RUNTIME_AUDIT_GENESIS_HASH)
        expect(second.prevHash).toBe(first.hash)
        expect(third.prevHash).toBe(second.hash)
        expect(first.hash).toBe(runtimeAuditEventHash(first))
        expect(second.hash).toBe(runtimeAuditEventHash(second))
        expect(third.hash).toBe(runtimeAuditEventHash(third))

        const report = await run(store.verifyAudit())
        expect(report).toEqual({
            ok: true,
            checked: 3,
            headSeq: 3,
            headHash: third.hash,
        })
        await run(store.close())
    })

    it('detects a tampered event field after reopen', async () => {
        const dir = freshDir()
        const store = await openRuntimeGovernanceStore(dir)
        await run(store.appendAuditEvent(entry({ requestId: 'req-1' })))
        await run(store.appendAuditEvent(entry({ requestId: 'req-2' })))
        await run(store.appendAuditEvent(entry({ requestId: 'req-3' })))
        await run(store.close())

        const handle = await openSqlite(join(dir, DB_FILE))
        handle
            .prepare('UPDATE runtime_audit_events SET action = ? WHERE seq = 2')
            .run('tampered.action')
        handle.close()

        const reopened = await openRuntimeGovernanceStore(dir)
        const report = await run(reopened.verifyAudit())

        expect(report.ok).toBe(false)
        expect(report.firstBroken).toEqual({
            seq: 2,
            reason: 'hash-mismatch',
        })
        expect(report.checked).toBe(2)
        await run(reopened.close())
    })

    it('verifies checkpoints and detects a truncated checkpointed tail', async () => {
        const dir = freshDir()
        const store = await openRuntimeGovernanceStore(dir)
        const first = await run(store.appendAuditEvent(entry()))
        const second = await run(
            store.appendAuditEvent(entry({ requestId: 'req-2' }))
        )
        const third = await run(
            store.appendAuditEvent(entry({ requestId: 'req-3' }))
        )
        const checkpoint = await run(
            store.appendAuditCheckpoint(1_700_000_000_100)
        )

        expect(checkpoint).toMatchObject({
            headSeq: 3,
            headHash: third.hash,
            createdAt: 1_700_000_000_100,
        })
        expect(checkpoint.digest).toMatch(/^[0-9a-f]{64}$/)
        expect(await run(store.verifyAudit())).toMatchObject({
            ok: true,
            checked: 3,
            headSeq: 3,
            headHash: third.hash,
        })
        expect(second.prevHash).toBe(first.hash)
        await run(store.close())

        const handle = await openSqlite(join(dir, DB_FILE))
        handle.prepare('DELETE FROM runtime_audit_events WHERE seq = 3').run()
        handle.close()

        const reopened = await openRuntimeGovernanceStore(dir)
        const report = await run(reopened.verifyAudit())
        expect(report.ok).toBe(false)
        expect(report.firstBroken).toEqual({
            seq: 3,
            reason: 'checkpoint-head',
        })
        await run(reopened.close())
    })

    it('detects a tampered checkpoint digest', async () => {
        const dir = freshDir()
        const store = await openRuntimeGovernanceStore(dir)
        await run(store.appendAuditEvent(entry()))
        await run(store.appendAuditCheckpoint(1_700_000_000_100))
        await run(store.close())

        const handle = await openSqlite(join(dir, DB_FILE))
        handle
            .prepare(
                'UPDATE runtime_audit_checkpoints SET digest = ? WHERE id = 1'
            )
            .run('f'.repeat(64))
        handle.close()

        const reopened = await openRuntimeGovernanceStore(dir)
        const report = await run(reopened.verifyAudit())
        expect(report.ok).toBe(false)
        expect(report.firstBroken).toMatchObject({
            reason: 'checkpoint-digest',
        })
        await run(reopened.close())
    })

    it('exports ordered JSONL without extra fields or secrets', async () => {
        const store = await openRuntimeGovernanceStore(freshDir())
        // A cast with extra secret-shaped properties proves the store projects
        // only its allow-listed fields.
        const dangerous = {
            ...entry({ requestId: 'req-1' }),
            authorization: 'Bearer super-secret-token',
            token: 'super-secret-token',
            body: 'super-secret-body',
        } as unknown as RuntimeAuditEventInput
        await run(store.appendAuditEvent(dangerous))
        await run(
            store.appendAuditEvent(
                entry({ requestId: 'req-2', occurredAt: 1_700_000_000_001 })
            )
        )
        await run(
            store.appendAuditEvent(
                entry({ requestId: 'req-3', occurredAt: 1_700_000_000_002 })
            )
        )

        const events = await run(store.auditEvents())
        const text = events.map((event) => JSON.stringify(event)).join('\n')
        const lines = text.split('\n')

        expect(lines).toHaveLength(3)
        expect(
            lines.map((line) => (JSON.parse(line) as { seq: number }).seq)
        ).toEqual([1, 2, 3])
        expect(text).not.toContain('super-secret-token')
        expect(text).not.toContain('super-secret-body')
        expect(Object.keys(events[0] ?? {})).not.toContain('authorization')
        await run(store.close())
    })

    it('persists events and checkpoints across reopen with WAL pragmas and owner-only files', async () => {
        const dir = freshDir()
        const store = await openRuntimeGovernanceStore(dir)
        const event = await run(store.appendAuditEvent(entry()))
        await run(store.appendAuditCheckpoint(1_700_000_000_100))
        await run(store.close())

        expect(statSync(join(dir, DB_FILE)).mode & 0o777).toBe(0o600)
        expect(statSync(dir).mode & 0o777).toBe(0o700)

        const raw = await openSqlite(join(dir, DB_FILE))
        expect(raw.prepare('PRAGMA journal_mode').get()).toEqual({
            journal_mode: 'wal',
        })
        expect(raw.prepare('PRAGMA busy_timeout').get()).toEqual({
            timeout: 5000,
        })
        expect(raw.prepare('PRAGMA user_version').get()).toEqual({
            user_version: 1,
        })
        raw.close()

        const reopened = await openRuntimeGovernanceStore(dir)
        const events = await run(reopened.auditEvents())
        expect(events).toEqual([event])
        expect(await run(reopened.auditCheckpoints())).toHaveLength(1)
        expect(await run(reopened.verifyAudit())).toMatchObject({
            ok: true,
            headSeq: 1,
            headHash: event.hash,
        })
        // Reopening a migrated file is a no-op.
        const migrated = await openSqlite(join(dir, DB_FILE))
        expect(migrated.prepare('PRAGMA user_version').get()).toEqual({
            user_version: 1,
        })
        migrated.close()
        await run(reopened.close())
    })

    it('serializes concurrent appends into one contiguous chain', async () => {
        const store = await openRuntimeGovernanceStore(freshDir())
        const events = await run(
            Effect.all(
                Array.from({ length: 12 }, (_, index) =>
                    store.appendAuditEvent(
                        entry({
                            requestId: `req-${String(index)}`,
                            occurredAt: 1_700_000_000_000 + index,
                        })
                    )
                ),
                { concurrency: 'unbounded' }
            )
        )

        expect(events.map((event) => event.seq).sort((a, b) => a - b)).toEqual(
            Array.from({ length: 12 }, (_, index) => index + 1)
        )
        const report = await run(store.verifyAudit())
        expect(report.ok).toBe(true)
        expect(report.checked).toBe(12)
        await run(store.close())
    })

    it('fails with a typed store error on a closed handle', async () => {
        const store = await openRuntimeGovernanceStore(freshDir())
        await run(store.close())

        const appendError = await run(
            store.appendAuditEvent(entry()).pipe(Effect.flip)
        )
        expect(appendError).toBeInstanceOf(RuntimeGovernanceStoreError)
        expect(appendError).toMatchObject({
            _tag: 'RuntimeGovernanceStoreError',
            operation: 'appendAuditEvent',
        })

        const verifyError = await run(store.verifyAudit().pipe(Effect.flip))
        expect(verifyError).toMatchObject({ operation: 'verifyAudit' })
    })

    it('rolls back a mutation budget increment when a concurrency slot is refused', async () => {
        const dir = freshDir()
        const store = await openRuntimeGovernanceStore(dir)
        const base = {
            workloadKey: '["wl-1","dep-1"]',
            now: 1_700_000_000_000,
            mutation: true,
            mutationWindowMs: 60_000,
            mutationMax: 2,
            leaseKind: 'concurrency' as const,
            leaseMax: 1,
            leaseRetryAfterMs: 1_000,
        }
        const firstLease = await run(
            store.acquireQuota({ ...base, leaseId: 'lease-1' })
        )
        expect(firstLease).toMatchObject({
            allowed: true,
            mutationRemaining: 1,
            leaseRemaining: 0,
        })

        // Concurrency is full, so the second mutation must be refused without
        // spending the mutation budget.
        const refused = await run(
            store.acquireQuota({ ...base, leaseId: 'lease-2' })
        )
        expect(refused).toMatchObject({
            allowed: false,
            kind: 'concurrency',
            code: 'QUOTA_EXCEEDED',
        })

        await run(
            store.releaseQuotaLease({
                workloadKey: base.workloadKey,
                leaseId: 'lease-1',
            })
        )
        const allowedAgain = await run(
            store.acquireQuota({ ...base, leaseId: 'lease-3' })
        )
        expect(allowedAgain).toMatchObject({ allowed: true })
        await run(store.close())

        const handle = await openSqlite(join(dir, DB_FILE))
        const row = handle
            .prepare(
                `SELECT count FROM runtime_quota_budgets
                 WHERE workload_key = ? AND kind = 'mutation_window'`
            )
            .get(base.workloadKey) as { count: number }
        expect(row.count).toBe(2)
        handle.close()
    })

    it('exposes a store over an in-memory handle', async () => {
        const handle = await openSqlite(':memory:')
        const store = runtimeGovernanceStoreOver(handle)
        const event = await run(store.appendAuditEvent(entry()))
        expect(event.seq).toBe(1)
        await run(store.close())
    })
})
