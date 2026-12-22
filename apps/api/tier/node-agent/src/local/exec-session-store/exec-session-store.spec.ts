import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import {
    EXEC_SESSION_GENESIS_HASH,
    execSessionEventHash,
    execSessionPayloadDigest,
} from '../../modules/exec-sessions/rules/exec-session'
import { openSqlite } from '../sqlite'

import {
    ExecSessionStoreError,
    openExecSessionStore,
} from './exec-session-store'

const dirs: string[] = []
const freshDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'exec-session-store-'))
    dirs.push(dir)
    return dir
}
afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

const DB_FILE = 'exec-sessions.db'

const sessionInput = (
    overrides: Partial<
        Parameters<
            Awaited<ReturnType<typeof openExecSessionStore>>['createSession']
        >[0]
    > = {}
) => ({
    sessionId: 'sess-1',
    nodeId: 'node-1',
    actorId: 'actor-1',
    organizationId: 'org-1',
    elevationId: 'elev-1',
    grantId: 'grant-1',
    processId: 'proc-1',
    commandDigest: 'a'.repeat(64),
    permissions: ['container:exec'],
    startedAt: 1_000,
    expiresAt: 10_000,
    createdAt: 1_000,
    ...overrides,
})

describe('exec session store', () => {
    it('creates sessions, appends a hash chain and verifies it', async () => {
        const store = await openExecSessionStore(freshDir())
        const created = await run(store.createSession(sessionInput()))
        expect(created).toMatchObject({
            sessionId: 'sess-1',
            state: 'active',
            eventCount: 0,
            headHash: EXEC_SESSION_GENESIS_HASH,
            permissions: ['container:exec'],
        })

        const first = await run(
            store.appendEvent({
                sessionId: 'sess-1',
                at: 1_001,
                kind: 'command',
                payload: { command: ['echo', 'hi'] },
            })
        )
        const second = await run(
            store.appendEvent({
                sessionId: 'sess-1',
                at: 1_002,
                kind: 'output',
                payload: { text: 'hi' },
            })
        )
        expect(first.seq).toBe(1)
        expect(first.prevHash).toBe(EXEC_SESSION_GENESIS_HASH)
        expect(second.seq).toBe(2)
        expect(second.prevHash).toBe(first.hash)
        expect(first.payloadHash).toBe(execSessionPayloadDigest(first.payload))
        expect(first.hash).toBe(
            execSessionEventHash({
                sessionId: first.sessionId,
                seq: first.seq,
                at: first.at,
                kind: first.kind,
                payloadHash: first.payloadHash,
                prevHash: first.prevHash,
            })
        )

        const updated = await run(store.session('sess-1'))
        expect(updated).toMatchObject({
            eventCount: 2,
            headHash: second.hash,
        })
        expect(await run(store.verifySession('sess-1'))).toEqual({
            ok: true,
            checked: 2,
            headHash: second.hash,
        })
        expect(
            (await run(store.events('sess-1'))).map((event) => event.seq)
        ).toEqual([1, 2])
        await run(store.close())
    })

    it('detects tampered payloads, event fields and deleted events after reopen', async () => {
        const dir = freshDir()
        const store = await openExecSessionStore(dir)
        await run(store.createSession(sessionInput()))
        const first = await run(
            store.appendEvent({
                sessionId: 'sess-1',
                at: 1_001,
                kind: 'command',
                payload: { command: ['echo', 'hi'] },
            })
        )
        const second = await run(
            store.appendEvent({
                sessionId: 'sess-1',
                at: 1_002,
                kind: 'output',
                payload: { text: 'hi' },
            })
        )
        await run(store.close())

        const handle = await openSqlite(join(dir, DB_FILE))
        handle
            .prepare(
                'UPDATE exec_session_events SET payload = ? WHERE session_id = ? AND seq = 2'
            )
            .run('{"text":"tampered"}', 'sess-1')
        handle.close()

        const reopened = await openExecSessionStore(dir)
        const payloadReport = await run(reopened.verifySession('sess-1'))
        expect(payloadReport.ok).toBe(false)
        expect(payloadReport.firstBroken).toEqual({
            seq: 2,
            reason: 'payload-hash',
        })
        await run(reopened.close())

        const handle2 = await openSqlite(join(dir, DB_FILE))
        handle2
            .prepare(
                'UPDATE exec_session_events SET payload = ?, payload_hash = ? WHERE session_id = ? AND seq = 2'
            )
            .run(second.payload, second.payloadHash, 'sess-1')
        handle2
            .prepare(
                'UPDATE exec_session_events SET at = ? WHERE session_id = ? AND seq = 2'
            )
            .run(second.at + 1, 'sess-1')
        handle2.close()

        const reopened2 = await openExecSessionStore(dir)
        expect(
            (await run(reopened2.verifySession('sess-1'))).firstBroken
        ).toEqual({ seq: 2, reason: 'hash-mismatch' })
        await run(reopened2.close())

        const handle3 = await openSqlite(join(dir, DB_FILE))
        handle3
            .prepare(
                'DELETE FROM exec_session_events WHERE session_id = ? AND seq = 1'
            )
            .run('sess-1')
        handle3.close()
        const reopened3 = await openExecSessionStore(dir)
        const report = await run(reopened3.verifySession('sess-1'))
        expect(report.ok).toBe(false)
        expect(report.firstBroken).toEqual({
            seq: 2,
            reason: 'seq-gap',
        })
        expect(first.hash).not.toBe(second.hash)
        await run(reopened3.close())
    })

    it('persists redacted payloads and rejects secrets at the store boundary', async () => {
        const store = await openExecSessionStore(freshDir())
        await run(store.createSession(sessionInput()))
        const event = await run(
            store.appendEvent({
                sessionId: 'sess-1',
                at: 1_001,
                kind: 'output',
                payload: {
                    line: 'Authorization: Bearer super-secret-token',
                    password: 'hunter2',
                    nested: { api_key: 'sk-123' },
                },
            })
        )
        expect(event.payload).not.toContain('super-secret-token')
        expect(event.payload).not.toContain('hunter2')
        expect(event.payload).not.toContain('sk-123')
        expect(event.payload).toContain('[REDACTED]')
        expect(await run(store.verifySession('sess-1'))).toMatchObject({
            ok: true,
        })
        await run(store.close())
    })

    it('reopens with owner-only permissions and retains state', async () => {
        const dir = freshDir()
        const store = await openExecSessionStore(dir)
        expect(statSync(dir).mode & 0o777).toBe(0o700)
        expect(statSync(join(dir, DB_FILE)).mode & 0o777).toBe(0o600)
        await run(store.createSession(sessionInput()))
        await run(
            store.appendEvent({
                sessionId: 'sess-1',
                at: 1_001,
                kind: 'system',
                payload: { note: 'ok' },
            })
        )
        await run(
            store.engageKillSwitch({
                reason: 'maintenance',
                actorId: 'admin-1',
                at: 1_100,
            })
        )
        await run(store.close())

        const reopened = await openExecSessionStore(dir)
        expect(await run(reopened.session('sess-1'))).toMatchObject({
            eventCount: 1,
            state: 'active',
        })
        expect(await run(reopened.killSwitch())).toEqual({
            engaged: true,
            reason: 'maintenance',
            actorId: 'admin-1',
            updatedAt: 1_100,
        })
        expect(await run(reopened.verifySession('sess-1'))).toMatchObject({
            ok: true,
            checked: 1,
        })
        await run(reopened.close())
    })

    it('engages/disengages the kill switch and kills every active session with a kill event', async () => {
        const store = await openExecSessionStore(freshDir())
        await run(store.createSession(sessionInput({ sessionId: 'sess-1' })))
        await run(
            store.createSession(
                sessionInput({
                    sessionId: 'sess-2',
                    startedAt: 1_010,
                    createdAt: 1_010,
                })
            )
        )
        await run(
            store.createSession(
                sessionInput({
                    sessionId: 'sess-3',
                    state: 'ended',
                    startedAt: 1_020,
                    createdAt: 1_020,
                })
            )
        )

        const engaged = await run(
            store.engageKillSwitch({
                reason: 'incident',
                actorId: 'admin-1',
                at: 2_000,
            })
        )
        expect(engaged).toEqual({
            engaged: true,
            reason: 'incident',
            actorId: 'admin-1',
            updatedAt: 2_000,
        })
        expect(
            await run(
                store.killAllActive({
                    reason: 'incident',
                    actorId: 'admin-1',
                    at: 2_001,
                })
            )
        ).toBe(2)

        for (const id of ['sess-1', 'sess-2']) {
            const session = await run(store.session(id))
            expect(session).toMatchObject({
                state: 'killed',
                killedAt: 2_001,
                endedAt: 2_001,
                killReason: 'incident',
                eventCount: 1,
            })
            const events = await run(store.events(id))
            expect(events[0]).toMatchObject({ kind: 'kill', seq: 1 })
            expect(events[0]?.payload).toContain('incident')
            expect(await run(store.verifySession(id))).toMatchObject({
                ok: true,
            })
        }
        expect(await run(store.session('sess-3'))).toMatchObject({
            state: 'ended',
            eventCount: 0,
        })

        const disengaged = await run(
            store.disengageKillSwitch({ actorId: 'admin-2', at: 2_100 })
        )
        expect(disengaged).toEqual({
            engaged: false,
            reason: null,
            actorId: 'admin-2',
            updatedAt: 2_100,
        })
        await run(store.close())
    })

    it('transitions sessions to ended, killed and expired states', async () => {
        const store = await openExecSessionStore(freshDir())
        await run(store.createSession(sessionInput({ sessionId: 'sess-1' })))
        await run(store.createSession(sessionInput({ sessionId: 'sess-2' })))
        await run(store.createSession(sessionInput({ sessionId: 'sess-3' })))

        expect(await run(store.endSession('sess-1', 3_000))).toMatchObject({
            state: 'ended',
            endedAt: 3_000,
        })
        expect(
            await run(store.killSession('sess-2', 3_100, 'operator stop'))
        ).toMatchObject({
            state: 'killed',
            endedAt: 3_100,
            killedAt: 3_100,
            killReason: 'operator stop',
        })
        expect(await run(store.expireSession('sess-3', 3_200))).toMatchObject({
            state: 'expired',
            endedAt: 3_200,
        })

        expect(
            (await run(store.listSessions({ state: 'ended' }))).map(
                (session) => session.sessionId
            )
        ).toEqual(['sess-1'])
        expect(await run(store.listSessions({ limit: 2 }))).toHaveLength(2)
        await expect(run(store.session('missing'))).resolves.toBeNull()
        await expect(
            run(store.setSessionState('missing', 'ended', { at: 1 }))
        ).rejects.toBeInstanceOf(ExecSessionStoreError)
        await run(store.close())
    })

    it('serialises concurrent appends into one contiguous chain', async () => {
        const store = await openExecSessionStore(freshDir())
        await run(store.createSession(sessionInput()))
        const events = await Promise.all(
            Array.from({ length: 20 }, (_, index) =>
                run(
                    store.appendEvent({
                        sessionId: 'sess-1',
                        at: 1_000 + index,
                        kind: 'output',
                        payload: { index },
                    })
                )
            )
        )
        const seqs = events.map((event) => event.seq).sort((a, b) => a - b)
        expect(seqs).toEqual(
            Array.from({ length: 20 }, (_, index) => index + 1)
        )
        const session = await run(store.session('sess-1'))
        expect(session?.eventCount).toBe(20)
        const report = await run(store.verifySession('sess-1'))
        expect(report).toMatchObject({ ok: true, checked: 20 })
        expect(report.headHash).toBe(session?.headHash)
        await run(store.close())
    })
})
