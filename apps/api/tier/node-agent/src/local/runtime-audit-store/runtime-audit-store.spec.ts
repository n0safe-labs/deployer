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
            user_version: 4,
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
            user_version: 4,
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

    it('stores traceparent, verifies the chain and persists it across reopen', async () => {
        const dir = freshDir()
        const traceparent =
            '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
        const store = await openRuntimeGovernanceStore(dir)
        const event = await run(
            store.appendAuditEvent(
                entry({ requestId: 'req-trace', traceparent })
            )
        )

        expect(event.traceparent).toBe(traceparent)
        expect(event.hash).toBe(runtimeAuditEventHash(event))
        expect(await run(store.verifyAudit())).toMatchObject({
            ok: true,
            checked: 1,
        })
        await run(store.close())

        const raw = await openSqlite(join(dir, DB_FILE))
        expect(
            raw
                .prepare(
                    'SELECT traceparent FROM runtime_audit_events WHERE seq = 1'
                )
                .get()
        ).toEqual({ traceparent })
        raw.close()

        const reopened = await openRuntimeGovernanceStore(dir)
        const events = await run(reopened.auditEvents())
        expect(events).toEqual([event])
        expect(events[0]?.traceparent).toBe(traceparent)
        expect(await run(reopened.verifyAudit())).toMatchObject({
            ok: true,
            checked: 1,
        })
        await run(reopened.close())
    })

    it('detects a tampered traceparent in the raw row', async () => {
        const dir = freshDir()
        const traceparent =
            '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
        const store = await openRuntimeGovernanceStore(dir)
        await run(
            store.appendAuditEvent(entry({ requestId: 'req-1', traceparent }))
        )
        await run(
            store.appendAuditEvent(
                entry({
                    requestId: 'req-2',
                    traceparent:
                        '00-11111111111111111111111111111111-2222222222222222-01',
                })
            )
        )
        await run(store.close())

        const handle = await openSqlite(join(dir, DB_FILE))
        handle
            .prepare(
                'UPDATE runtime_audit_events SET traceparent = ? WHERE seq = 2'
            )
            .run('00-33333333333333333333333333333333-4444444444444444-01')
        handle.close()

        const reopened = await openRuntimeGovernanceStore(dir)
        const report = await run(reopened.verifyAudit())
        expect(report.ok).toBe(false)
        expect(report.firstBroken).toEqual({
            seq: 2,
            reason: 'hash-mismatch',
        })
        await run(reopened.close())
    })

    it('keeps the legacy v1 hash for rows without traceparent', async () => {
        const dir = freshDir()
        const store = await openRuntimeGovernanceStore(dir)
        const event = await run(store.appendAuditEvent(entry()))
        await run(store.close())

        expect(event.traceparent).toBe(null)
        expect(event.hash).toBe(runtimeAuditEventHash(event))
        const legacy = runtimeAuditEventHash({
            ...entry(),
            traceparent: null,
            seq: 1,
            prevHash: RUNTIME_AUDIT_GENESIS_HASH,
        })
        expect(event.hash).toBe(legacy)

        const raw = await openSqlite(join(dir, DB_FILE))
        expect(
            raw
                .prepare(
                    'SELECT traceparent FROM runtime_audit_events WHERE seq = 1'
                )
                .get()
        ).toEqual({ traceparent: null })
        raw.close()

        const reopened = await openRuntimeGovernanceStore(dir)
        expect(await run(reopened.verifyAudit())).toMatchObject({
            ok: true,
            checked: 1,
        })
        await run(reopened.close())
    })

    it('exposes a store over an in-memory handle', async () => {
        const handle = await openSqlite(':memory:')
        const store = runtimeGovernanceStoreOver(handle)
        const event = await run(store.appendAuditEvent(entry()))
        expect(event.seq).toBe(1)
        await run(store.close())
    })
})

describe('runtime governance store idempotency', () => {
    const hashA = 'a'.repeat(64)
    const hashB = 'b'.repeat(64)
    const base = {
        workloadKey: '["wl-1","dep-1"]',
        key: 'idem-key-1',
        now: 1_700_000_000_000,
        ttlMs: 60_000,
        requestId: 'req-original',
    }
    const completeBase = {
        workloadKey: base.workloadKey,
        key: base.key,
        bodyHash: hashA,
        status: 201,
        body: JSON.stringify({ ok: true, data: [1, 2] }),
    }

    it('runs new -> in_progress -> completed -> replay with safe result only', async () => {
        const dir = freshDir()
        const store = await openRuntimeGovernanceStore(dir)

        expect(
            await run(store.beginIdempotency({ ...base, bodyHash: hashA }))
        ).toEqual({ kind: 'new' })
        expect(
            await run(
                store.beginIdempotency({
                    ...base,
                    bodyHash: hashA,
                    requestId: 'req-other',
                })
            )
        ).toEqual({ kind: 'in_progress' })
        expect(
            await run(
                store.completeIdempotency({
                    ...completeBase,
                    now: base.now + 5,
                })
            )
        ).toBe(true)
        expect(
            await run(
                store.completeIdempotency({
                    ...completeBase,
                    now: base.now + 6,
                })
            )
        ).toBe(false)

        const replay = await run(
            store.beginIdempotency({
                ...base,
                bodyHash: hashA,
                now: base.now + 10,
                requestId: 'req-later',
            })
        )
        expect(replay).toEqual({
            kind: 'replay',
            status: 201,
            body: { ok: true, data: [1, 2] },
            requestId: 'req-original',
        })
        await run(store.close())

        const raw = await openSqlite(join(dir, DB_FILE))
        const row = raw
            .prepare(
                `SELECT body_hash, state, response_status, request_id
                 FROM runtime_idempotency_records
                 WHERE workload_key = ? AND idempotency_key = ?`
            )
            .get(base.workloadKey, base.key)
        expect(row).toEqual({
            body_hash: hashA,
            state: 'completed',
            response_status: 201,
            request_id: 'req-original',
        })
        raw.close()
    })

    it('reports a conflict when the same key is reused with a different body hash', async () => {
        const store = await openRuntimeGovernanceStore(freshDir())

        expect(
            await run(store.beginIdempotency({ ...base, bodyHash: hashA }))
        ).toEqual({ kind: 'new' })
        expect(
            await run(store.beginIdempotency({ ...base, bodyHash: hashB }))
        ).toEqual({ kind: 'conflict' })
        await run(
            store.completeIdempotency({ ...completeBase, now: base.now + 1 })
        )
        expect(
            await run(
                store.beginIdempotency({
                    ...base,
                    bodyHash: hashB,
                    now: base.now + 2,
                })
            )
        ).toEqual({ kind: 'conflict' })
        await run(store.close())
    })

    it('treats an expired row as new and overwrites it', async () => {
        const dir = freshDir()
        const store = await openRuntimeGovernanceStore(dir)

        expect(
            await run(
                store.beginIdempotency({
                    ...base,
                    bodyHash: hashA,
                    ttlMs: 1_000,
                })
            )
        ).toEqual({ kind: 'new' })
        await run(
            store.completeIdempotency({ ...completeBase, now: base.now + 1 })
        )
        expect(
            await run(
                store.beginIdempotency({
                    ...base,
                    bodyHash: hashA,
                    now: base.now + 999,
                })
            )
        ).toEqual({
            kind: 'replay',
            status: 201,
            body: { ok: true, data: [1, 2] },
            requestId: 'req-original',
        })
        expect(
            await run(
                store.beginIdempotency({
                    ...base,
                    bodyHash: hashB,
                    now: base.now + 1_000,
                    requestId: 'req-new',
                })
            )
        ).toEqual({ kind: 'new' })
        expect(
            await run(
                store.beginIdempotency({
                    ...base,
                    bodyHash: hashA,
                    now: base.now + 1_001,
                })
            )
        ).toEqual({ kind: 'conflict' })
        await run(store.close())

        const raw = await openSqlite(join(dir, DB_FILE))
        const row = raw
            .prepare(
                `SELECT body_hash, state, request_id
                 FROM runtime_idempotency_records
                 WHERE workload_key = ? AND idempotency_key = ?`
            )
            .get(base.workloadKey, base.key)
        expect(row).toEqual({
            body_hash: hashB,
            state: 'in_progress',
            request_id: 'req-new',
        })
        raw.close()
    })

    it('aborts an in_progress record so the handler can be retried', async () => {
        const store = await openRuntimeGovernanceStore(freshDir())

        expect(
            await run(store.beginIdempotency({ ...base, bodyHash: hashA }))
        ).toEqual({ kind: 'new' })
        expect(
            await run(
                store.abortIdempotency({
                    workloadKey: base.workloadKey,
                    key: base.key,
                    bodyHash: hashB,
                })
            )
        ).toBe(false)
        expect(
            await run(
                store.abortIdempotency({
                    workloadKey: base.workloadKey,
                    key: base.key,
                    bodyHash: hashA,
                })
            )
        ).toBe(true)
        expect(
            await run(
                store.abortIdempotency({
                    workloadKey: base.workloadKey,
                    key: base.key,
                    bodyHash: hashA,
                })
            )
        ).toBe(false)
        expect(
            await run(store.beginIdempotency({ ...base, bodyHash: hashA }))
        ).toEqual({ kind: 'new' })
        expect(
            await run(
                store.completeIdempotency({
                    ...completeBase,
                    now: base.now + 1,
                })
            )
        ).toBe(true)
        expect(
            await run(
                store.beginIdempotency({
                    ...base,
                    bodyHash: hashA,
                    now: base.now + 2,
                })
            )
        ).toMatchObject({ kind: 'replay', status: 201 })
        await run(store.close())
    })

    it('allows only one concurrent begin to win', async () => {
        const store = await openRuntimeGovernanceStore(freshDir())
        const results = await run(
            Effect.all(
                Array.from({ length: 10 }, (_, index) =>
                    store.beginIdempotency({
                        ...base,
                        bodyHash: hashA,
                        requestId: `req-${String(index)}`,
                    })
                ),
                { concurrency: 'unbounded' }
            )
        )

        expect(results.filter((result) => result.kind === 'new')).toHaveLength(
            1
        )
        expect(
            results.filter((result) => result.kind === 'in_progress')
        ).toHaveLength(9)
        await run(store.close())
    })

    it('persists completed records across reopen for durable replay', async () => {
        const dir = freshDir()
        const store = await openRuntimeGovernanceStore(dir)
        await run(store.beginIdempotency({ ...base, bodyHash: hashA }))
        await run(
            store.completeIdempotency({ ...completeBase, now: base.now + 1 })
        )
        await run(store.close())

        const reopened = await openRuntimeGovernanceStore(dir)
        expect(
            await run(
                reopened.beginIdempotency({
                    ...base,
                    bodyHash: hashA,
                    now: base.now + 100,
                })
            )
        ).toEqual({
            kind: 'replay',
            status: 201,
            body: { ok: true, data: [1, 2] },
            requestId: 'req-original',
        })
        expect(
            await run(
                reopened.beginIdempotency({
                    ...base,
                    bodyHash: hashB,
                    now: base.now + 100,
                })
            )
        ).toEqual({ kind: 'conflict' })
        await run(reopened.close())
    })

    it('prunes expired records and returns the deleted count', async () => {
        const store = await openRuntimeGovernanceStore(freshDir())
        await run(
            store.beginIdempotency({
                ...base,
                key: 'short',
                bodyHash: hashA,
                now: 1_000,
                ttlMs: 100,
            })
        )
        await run(
            store.beginIdempotency({
                ...base,
                key: 'long',
                bodyHash: hashA,
                now: 1_000,
                ttlMs: 500,
            })
        )
        await run(
            store.beginIdempotency({
                ...base,
                key: 'other-workload',
                workloadKey: '["wl-2","dep-2"]',
                bodyHash: hashA,
                now: 1_000,
                ttlMs: 100,
            })
        )

        expect(await run(store.pruneIdempotency(1_099))).toBe(0)
        expect(await run(store.pruneIdempotency(1_100))).toBe(2)
        expect(await run(store.pruneIdempotency(1_500))).toBe(1)
        expect(await run(store.pruneIdempotency(1_500))).toBe(0)
        await run(store.close())
    })

    it('fails with a typed store error on invalid input or malformed stored JSON', async () => {
        const dir = freshDir()
        const store = await openRuntimeGovernanceStore(dir)

        const invalidInputs: Effect.Effect<
            unknown,
            RuntimeGovernanceStoreError
        >[] = [
            store.beginIdempotency({ ...base, key: '', bodyHash: hashA }),
            store.beginIdempotency({ ...base, key: 'k', bodyHash: 'abc' }),
            store.beginIdempotency({
                ...base,
                key: 'k',
                bodyHash: 'g'.repeat(64),
            }),
            store.beginIdempotency({
                ...base,
                key: 'k',
                bodyHash: hashA,
                ttlMs: 0,
            }),
            store.beginIdempotency({
                ...base,
                key: 'k',
                bodyHash: hashA,
                ttlMs: -5,
            }),
            store.beginIdempotency({
                ...base,
                key: 'k',
                bodyHash: hashA,
                ttlMs: Number.NaN,
            }),
            store.beginIdempotency({
                ...base,
                key: 'k',
                bodyHash: hashA,
                ttlMs: Number.POSITIVE_INFINITY,
            }),
            store.beginIdempotency({
                ...base,
                key: 'k',
                bodyHash: hashA,
                ttlMs: 1.5,
            }),
            store.completeIdempotency({
                ...completeBase,
                key: 'k',
                body: 'not-json',
                now: base.now,
            }),
            store.abortIdempotency({
                workloadKey: base.workloadKey,
                key: '',
                bodyHash: hashA,
            }),
            store.pruneIdempotency(Number.NaN),
        ]
        for (const invalid of invalidInputs) {
            const error = await run(invalid.pipe(Effect.flip))
            expect(error).toBeInstanceOf(RuntimeGovernanceStoreError)
            expect(error).toMatchObject({ _tag: 'RuntimeGovernanceStoreError' })
        }

        await run(store.beginIdempotency({ ...base, bodyHash: hashA }))
        await run(
            store.completeIdempotency({ ...completeBase, now: base.now + 1 })
        )
        await run(store.close())

        const raw = await openSqlite(join(dir, DB_FILE))
        raw.prepare(
            `UPDATE runtime_idempotency_records SET response_body = '{broken'`
        ).run()
        raw.close()

        const reopened = await openRuntimeGovernanceStore(dir)
        const malformedError = await run(
            reopened
                .beginIdempotency({
                    ...base,
                    bodyHash: hashA,
                    now: base.now + 2,
                })
                .pipe(Effect.flip)
        )
        expect(malformedError).toBeInstanceOf(RuntimeGovernanceStoreError)
        expect(malformedError).toMatchObject({
            _tag: 'RuntimeGovernanceStoreError',
            operation: 'beginIdempotency',
        })
        await run(reopened.close())
    })
})
