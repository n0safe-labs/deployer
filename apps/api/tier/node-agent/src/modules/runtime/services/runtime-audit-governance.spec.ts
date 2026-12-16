import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import {
    openRuntimeGovernanceStore,
    type RuntimeGovernanceStoreShape,
} from '../../../local/runtime-audit-store/runtime-audit-store'
import { openSqlite } from '../../../local/sqlite'
import {
    RUNTIME_AUDIT_GENESIS_HASH,
    runtimeAuditCheckpointDigest,
    runtimeAuditEventHash,
    runtimeAuditEventsToExport,
    verifyRuntimeAudit,
    type RuntimeAuditCheckpoint,
    type RuntimeAuditEvent,
    type RuntimeAuditEventInput,
} from '../rules/runtime-audit/runtime-audit'

import { RuntimeAuditService } from './runtime-audit.service'
import {
    RuntimeGovernanceScheduler,
    resolveRuntimeGovernanceSchedule,
} from './runtime-governance.scheduler'

const dirs: string[] = []
const freshDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'runtime-audit-governance-'))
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

async function seed(
    store: RuntimeGovernanceStoreShape,
    count: number,
    options: {
        checkpointAt?: number
        occurredAt?: (index: number) => number
    } = {}
): Promise<RuntimeAuditEvent[]> {
    const events: RuntimeAuditEvent[] = []
    for (let index = 1; index <= count; index += 1) {
        events.push(
            await run(
                store.appendAuditEvent(
                    entry({
                        requestId: `req-${String(index)}`,
                        occurredAt:
                            (options.occurredAt?.(index) ?? 1_700_000_000_000) +
                            index,
                    })
                )
            )
        )
        if (options.checkpointAt === index) {
            await run(store.appendAuditCheckpoint(1_700_000_000_500 + index))
        }
    }
    return events
}

describe('runtime audit retention store', () => {
    it('prunes only up to an anchored checkpoint and still verifies after reopen', async () => {
        const dir = freshDir()
        const store = await openRuntimeGovernanceStore(dir)
        const events = await seed(store, 4, { checkpointAt: 2 })

        // Keeping 1 event would need pruning 1..3, but the only checkpoint is at 2.
        const result = await run(
            store.applyAuditRetention({
                now: 1_700_000_010_000,
                maxEvents: 1,
            })
        )
        expect(result).toEqual({
            ok: true,
            pruned: 2,
            prunedThroughSeq: 2,
            retained: 2,
        })
        expect(
            (await run(store.auditEvents())).map((event) => event.seq)
        ).toEqual([3, 4])
        const report = await run(store.verifyAudit())
        expect(report).toMatchObject({
            ok: true,
            checked: 2,
            headSeq: 4,
            headHash: events[3]?.hash,
        })
        expect(await run(store.auditCheckpoints())).toHaveLength(1)
        const stats = await run(store.auditRetentionStats())
        expect(stats).toMatchObject({
            eventCount: 2,
            oldestSeq: 3,
            newestSeq: 4,
            checkpointCount: 1,
            prunedCount: 2,
        })
        expect(stats.bytes).toBeGreaterThan(0)
        await run(store.close())

        const reopened = await openRuntimeGovernanceStore(dir)
        expect(await run(reopened.verifyAudit())).toMatchObject({
            ok: true,
            checked: 2,
            headSeq: 4,
        })
        // The chain continues from the last retained event.
        const next = await run(
            reopened.appendAuditEvent(entry({ requestId: 'req-5' }))
        )
        expect(next.seq).toBe(5)
        expect(next.prevHash).toBe(events[3]?.hash)
        expect(await run(reopened.verifyAudit())).toMatchObject({
            ok: true,
            checked: 3,
            headSeq: 5,
        })
        await run(reopened.close())
    })

    it('refuses to prune without an anchor and refuses to prune a tampered chain', async () => {
        const dir = freshDir()
        const store = await openRuntimeGovernanceStore(dir)
        await seed(store, 4)

        const unanchored = await run(
            store.applyAuditRetention({
                now: 1_700_000_010_000,
                maxEvents: 1,
            })
        )
        expect(unanchored).toMatchObject({
            ok: true,
            pruned: 0,
            prunedThroughSeq: null,
            reason: 'no_anchored_checkpoint',
        })
        expect(await run(store.auditEvents())).toHaveLength(4)

        const checkpoint = await run(
            store.appendAuditCheckpoint(1_700_000_000_900)
        )
        await run(store.close())
        const raw = await openSqlite(join(dir, 'runtime-governance.db'))
        raw.prepare(
            'UPDATE runtime_audit_events SET action = ? WHERE seq = 2'
        ).run('tampered.action')
        raw.close()

        const reopened = await openRuntimeGovernanceStore(dir)
        const blocked = await run(
            reopened.applyAuditRetention({
                now: 1_700_000_010_000,
                maxEvents: 1,
            })
        )
        expect(blocked).toMatchObject({
            ok: false,
            pruned: 0,
            reason: 'chain_invalid',
        })
        expect(await run(reopened.auditEvents())).toHaveLength(4)
        expect(checkpoint.headSeq).toBe(4)
        await run(reopened.close())
    })

    it('prunes by age and bytes only through checkpoints and supports dry runs', async () => {
        const dir = freshDir()
        const store = await openRuntimeGovernanceStore(dir)
        const base = 1_700_000_000_000
        await seed(store, 6, {
            checkpointAt: 4,
            occurredAt: (index) => base + index * 1_000,
        })

        const dry = await run(
            store.applyAuditRetention({
                now: base + 10_000,
                maxAgeMs: 5_000,
                dryRun: true,
            })
        )
        // Expired events 1..5 target the checkpoint at 4, so only 1..4 are anchored.
        expect(dry).toMatchObject({
            ok: true,
            pruned: 4,
            prunedThroughSeq: 4,
            retained: 2,
        })
        expect(await run(store.auditEvents())).toHaveLength(6)

        const applied = await run(
            store.applyAuditRetention({
                now: base + 10_000,
                maxAgeMs: 5_000,
            })
        )
        expect(applied).toMatchObject({
            ok: true,
            pruned: 4,
            prunedThroughSeq: 4,
            retained: 2,
        })
        expect(await run(store.verifyAudit())).toMatchObject({
            ok: true,
            checked: 2,
            headSeq: 6,
        })

        const bytes = await run(store.auditRetentionStats())
        const tooBig = await run(
            store.applyAuditRetention({
                now: base + 10_000,
                maxBytes: Math.max(1, bytes.bytes - 1),
            })
        )
        expect(tooBig).toMatchObject({
            ok: true,
            pruned: 0,
            prunedThroughSeq: null,
            retained: 2,
        })
        await run(store.close())
    })

    it('exports ordered JSONL with no trailing newline and a SHA-256 content hash', async () => {
        const store = await openRuntimeGovernanceStore(freshDir())
        const events = await seed(store, 3)
        const service = new RuntimeAuditService.live(store)
        const document = await run(service.exportDocument())
        expect(document.jsonl.endsWith('\n')).toBe(false)
        expect(document.jsonl.split('\n')).toHaveLength(3)
        expect(document.eventCount).toBe(3)
        expect(document.firstSeq).toBe(1)
        expect(document.lastSeq).toBe(3)
        expect(document.contentHash).toBe(
            createHash('sha256').update(document.jsonl, 'utf8').digest('hex')
        )
        expect(document.contentHash).toBe(
            runtimeAuditEventsToExport(events).contentHash
        )
        expect(await run(service.exportJsonl())).toBe(document.jsonl)
        await run(store.close())
    })
})

describe('runtime audit anchor verification', () => {
    const digest = (value: string) => value.repeat(64)

    function chain(count: number): RuntimeAuditEvent[] {
        const events: RuntimeAuditEvent[] = []
        let prevHash = RUNTIME_AUDIT_GENESIS_HASH
        for (let seq = 1; seq <= count; seq += 1) {
            const fields = entry({ requestId: `req-${String(seq)}` })
            const event: RuntimeAuditEvent = {
                ...fields,
                traceparent: null,
                seq,
                prevHash,
                hash: runtimeAuditEventHash({
                    ...fields,
                    traceparent: null,
                    seq,
                    prevHash,
                }),
            }
            events.push(event)
            prevHash = event.hash
        }
        return events
    }

    const checkpoint = (
        id: number,
        headSeq: number,
        headHash: string
    ): RuntimeAuditCheckpoint => ({
        id,
        headSeq,
        headHash,
        digest: runtimeAuditCheckpointDigest({ headSeq, headHash }),
        createdAt: 1_700_000_000_000 + id,
    })

    it('preserves legacy unpruned verification', () => {
        const events = chain(4)
        expect(verifyRuntimeAudit(events)).toMatchObject({
            ok: true,
            checked: 4,
            headSeq: 4,
            headHash: events[3]?.hash,
        })
        expect(
            verifyRuntimeAudit(events, [
                checkpoint(1, 4, events[3]?.hash ?? ''),
            ])
        ).toMatchObject({ ok: true, checked: 4 })
    })

    it('reports tampering explicitly for edit, middle delete, head truncation and checkpoint damage', () => {
        const events = chain(4)
        const edited = events.map((event) =>
            event.seq === 2 ? { ...event, action: 'edited' } : event
        )
        expect(verifyRuntimeAudit(edited).firstBroken).toEqual({
            seq: 2,
            reason: 'hash-mismatch',
        })
        const deletedMiddle = events.filter((event) => event.seq !== 2)
        expect(verifyRuntimeAudit(deletedMiddle).firstBroken).toEqual({
            seq: 3,
            reason: 'seq-gap',
        })
        const truncatedHead = events.filter((event) => event.seq !== 1)
        expect(verifyRuntimeAudit(truncatedHead).firstBroken).toEqual({
            seq: 2,
            reason: 'anchor-missing',
        })
        const badDigest = checkpoint(1, 4, events[3]?.hash ?? '')
        expect(
            verifyRuntimeAudit(events, [{ ...badDigest, digest: digest('f') }])
                .firstBroken
        ).toEqual({ seq: 4, reason: 'checkpoint-digest' })
        expect(
            verifyRuntimeAudit(events, [
                checkpoint(1, 4, events[2]?.hash ?? ''),
            ]).firstBroken
        ).toEqual({ seq: 4, reason: 'checkpoint-head' })
    })

    it('accepts a pruned prefix with a matching anchor and rejects a mismatched one', () => {
        const events = chain(5)
        const checkpoints = [
            checkpoint(1, 2, events[1]?.hash ?? ''),
            checkpoint(2, 4, events[3]?.hash ?? ''),
        ]
        const pruned = events.filter((event) => event.seq > 2)
        expect(verifyRuntimeAudit(pruned, checkpoints)).toMatchObject({
            ok: true,
            checked: 3,
            headSeq: 5,
            headHash: events[4]?.hash,
        })

        const mismatched = checkpoints.map((cp) =>
            cp.id === 1
                ? {
                      ...checkpoint(1, 2, digest('b')),
                  }
                : cp
        )
        expect(verifyRuntimeAudit(pruned, mismatched).firstBroken).toEqual({
            seq: 3,
            reason: 'anchor-mismatch',
        })

        const gap = [checkpoint(1, 1, events[0]?.hash ?? '')]
        expect(verifyRuntimeAudit(pruned, gap).firstBroken).toEqual({
            seq: 3,
            reason: 'seq-gap',
        })
    })

    it('accepts an all-pruned snapshot when the newest checkpoint is intact', () => {
        const events = chain(3)
        const checkpoint = {
            ...checkpointRow(1, 3, events[2]?.hash ?? ''),
        }
        expect(verifyRuntimeAudit([], [checkpoint])).toMatchObject({
            ok: true,
            checked: 0,
            headSeq: 3,
            headHash: events[2]?.hash,
        })
    })

    function checkpointRow(
        id: number,
        headSeq: number,
        headHash: string
    ): RuntimeAuditCheckpoint {
        return checkpoint(id, headSeq, headHash)
    }
})

describe('runtime governance scheduler', () => {
    it('creates a checkpoint then prunes only anchored events', async () => {
        const store = await openRuntimeGovernanceStore(freshDir())
        await seed(store, 2, { checkpointAt: 2 })
        await run(store.appendAuditEvent(entry({ requestId: 'req-3' })))
        await run(store.appendAuditEvent(entry({ requestId: 'req-4' })))
        const audit = new RuntimeAuditService.live(store)
        const scheduler = new RuntimeGovernanceScheduler.live({
            checkpointIntervalMs: 1_000,
            retentionPolicy: {
                enabled: true,
                maxEvents: 2,
            },
            now: () => 1_700_000_010_000,
        })

        const result = await run(
            scheduler
                .tick({ now: 1_700_000_010_000 })
                .pipe(Effect.provideService(RuntimeAuditService, audit))
        )
        expect(result.checkpoint.headSeq).toBe(4)
        expect(result.retention).toEqual({
            ok: true,
            pruned: 2,
            prunedThroughSeq: 2,
            retained: 2,
        })
        expect(
            (await run(store.auditEvents())).map((event) => event.seq)
        ).toEqual([3, 4])
        expect(await run(store.verifyAudit())).toMatchObject({
            ok: true,
            checked: 2,
            headSeq: 4,
        })
        await run(store.close())
    })

    it('reads cadence and retention limits from the environment', () => {
        const config = resolveRuntimeGovernanceSchedule({
            RUNTIME_AUDIT_GOVERNANCE_INTERVAL_MS: '60000',
            RUNTIME_AUDIT_RETENTION_MAX_AGE_MS: '86400000',
            RUNTIME_AUDIT_RETENTION_MAX_EVENTS: '1000',
            RUNTIME_AUDIT_RETENTION_MAX_BYTES: '2048',
        })
        expect(config).toEqual({
            checkpointIntervalMs: 60_000,
            retentionPolicy: {
                enabled: true,
                maxAgeMs: 86_400_000,
                maxEvents: 1_000,
                maxBytes: 2_048,
            },
        })
        expect(
            resolveRuntimeGovernanceSchedule({}).retentionPolicy.enabled
        ).toBe(true)
    })
})
