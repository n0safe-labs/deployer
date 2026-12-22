import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import { AgentStore } from '../../../local/agent-store/agent-store'
import {
    ExecSessionStore,
    openExecSessionStore,
    type ExecSessionStoreShape,
} from '../../../local/exec-session-store/exec-session-store'
import {
    openRuntimeGovernanceStore,
    RuntimeGovernanceStore,
    type RuntimeGovernanceStoreShape,
} from '../../../local/runtime-audit-store/runtime-audit-store'
import { openSqlite } from '../../../local/sqlite'
import { NodeIdentity } from '../../mesh/services/node-identity.service'
import { NodeState } from '../../node/services/node-state/node-state.service'
import {
    EXEC_ELEVATION_CONTEXT,
    ExecElevationExpired,
    ExecElevationInvalid,
    ExecElevationWrongNode,
    ExecElevationWrongPermission,
    ExecKillSwitchEngaged,
    ExecPermissionDenied,
    ExecSessionAlreadyClosed,
    ExecSessionExpired,
    ExecSessionNotFound,
    ExecSessionTampered,
    type ExecElevationGrant,
} from '../rules/exec-session'

import { ExecSessionService } from './exec-session.service'

const dirs: string[] = []
const freshDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'exec-session-service-'))
    dirs.push(dir)
    return dir
}
afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const SECRET = 'service-platform-secret'
const NODE_ID = 'node-1'
const NOW = 1_700_000_000_000

function mintGrant(overrides: Partial<ExecElevationGrant> = {}) {
    const payload: ExecElevationGrant = {
        kind: 'exec_elevation',
        elevationId: 'elev-1',
        grantId: 'grant-1',
        actorId: 'actor-1',
        organizationId: 'org-1',
        permissions: ['container:exec'],
        nodeId: NODE_ID,
        issuedAt: NOW,
        expiresAt: NOW + 30_000,
        nonce: 'nonce-1',
        ...overrides,
    }
    const key = createHmac('sha256', SECRET)
        .update(EXEC_ELEVATION_CONTEXT)
        .digest()
    const payloadB64 = Buffer.from(JSON.stringify(payload)).toString(
        'base64url'
    )
    const signature = createHmac('sha256', key)
        .update(payloadB64)
        .digest('base64url')
    return { token: `${payloadB64}.${signature}`, payload }
}

type World = {
    readonly dir: string
    readonly store: ExecSessionStoreShape
    readonly auditStore: RuntimeGovernanceStoreShape
    readonly service: ExecSessionService['Service']
    readonly clock: { now: number }
    readonly run: <A, E>(effect: Effect.Effect<A, E, never>) => Promise<A>
    readonly runRaw: <A, E>(effect: Effect.Effect<A, E, any>) => Promise<A>
    readonly expectFailure: <A, E>(
        effect: Effect.Effect<A, E, any>
    ) => Promise<E>
}

async function makeWorld(
    options: {
        readonly maxSessionMs?: number
        readonly platformSecret?: string | null
    } = {}
): Promise<World> {
    const dir = freshDir()
    const store = await openExecSessionStore(dir)
    const auditStore = await openRuntimeGovernanceStore(freshDir())
    const clock = { now: NOW }
    const service = new ExecSessionService.live({
        now: () => clock.now,
        maxSessionMs: options.maxSessionMs ?? 60_000,
    })
    const platformSecret =
        options.platformSecret === undefined ? SECRET : options.platformSecret
    const nodeState = {
        state: () =>
            Effect.succeed({
                agentId: 'agent-1',
                configured: true,
                config: {
                    nodeId: NODE_ID,
                    platformSecret,
                    platformSecretPrevious: [],
                },
            }),
    } as never
    const provide = <A, E>(
        effect: Effect.Effect<A, E, any>
    ): Effect.Effect<A, E, never> =>
        (effect as Effect.Effect<A, E, any>).pipe(
            Effect.provideService(ExecSessionStore, store),
            Effect.provideService(NodeState, nodeState),
            Effect.provideService(NodeIdentity, { nodeId: 'agent-1' }),
            Effect.provideService(AgentStore, {} as never),
            Effect.provideService(RuntimeGovernanceStore, auditStore)
        ) as Effect.Effect<A, E, never>
    const runRaw = <A, E>(effect: Effect.Effect<A, E, any>) =>
        Effect.runPromise(provide(effect))
    const expectFailure = async <A, E>(
        effect: Effect.Effect<A, E, any>
    ): Promise<E> => {
        try {
            await runRaw(effect)
        } catch (error) {
            return error as E
        }
        throw new Error('expected the effect to fail')
    }
    return {
        dir,
        store,
        auditStore,
        service,
        clock,
        run: runRaw,
        runRaw,
        expectFailure,
    }
}

const ADMIN = { id: 'admin-1', role: 'admin' }

describe('ExecSessionService', () => {
    it('starts a session from a verified elevation grant and audits it', async () => {
        const world = await makeWorld()
        const { token, payload } = mintGrant()
        const started = await world.run(
            world.service.start({
                elevationToken: token,
                processId: 'proc-1',
                command: ['echo', 'hello'],
            })
        )
        expect(started.session).toMatchObject({
            nodeId: NODE_ID,
            actorId: payload.actorId,
            organizationId: payload.organizationId,
            elevationId: payload.elevationId,
            grantId: payload.grantId,
            processId: 'proc-1',
            state: 'active',
            eventCount: 1,
            startedAt: NOW,
            expiresAt: NOW + 30_000,
        })
        expect(started.elevation).toEqual(payload)
        const events = await world.run(
            world.store.events(started.session.sessionId)
        )
        expect(events).toHaveLength(1)
        expect(events[0]).toMatchObject({ kind: 'command', seq: 1 })
        expect(JSON.parse(events[0]?.payload ?? '{}')).toMatchObject({
            command: ['echo', 'hello'],
            commandDigest: started.session.commandDigest,
            processId: 'proc-1',
        })
        const audits = await world.run(world.auditStore.auditEvents())
        expect(audits).toContainEqual(
            expect.objectContaining({
                action: 'exec.session.start',
                decision: 'allowed',
                targetHash: started.session.commandDigest,
                nodeId: NODE_ID,
            })
        )
        await world.run(world.store.close())
        await world.run(world.auditStore.close())
    })

    it('caps session expiry at maxSessionMs and ignores an untrusted actorId input', async () => {
        const world = await makeWorld({ maxSessionMs: 5_000 })
        const { token, payload } = mintGrant()
        const started = await world.run(
            world.service.start({
                elevationToken: token,
                command: ['echo', 'cap'],
                actorId: 'spoofed',
            } as never)
        )
        expect(started.session.actorId).toBe(payload.actorId)
        expect(started.session.expiresAt).toBe(NOW + 5_000)
        await world.run(world.store.close())
        await world.run(world.auditStore.close())
    })

    it('refuses forged, expired, wrong-permission and wrong-node grants and invalid commands', async () => {
        const world = await makeWorld()
        const forged = await world.expectFailure(
            world.service.start({
                elevationToken: 'not.a.valid.token',
                command: ['echo', 'x'],
            })
        )
        expect(forged).toBeInstanceOf(ExecElevationInvalid)

        const { token: wrongPermissionToken } = mintGrant({
            permissions: ['container:read'],
        })
        expect(
            await world.expectFailure(
                world.service.start({
                    elevationToken: wrongPermissionToken,
                    command: ['echo', 'x'],
                })
            )
        ).toBeInstanceOf(ExecElevationWrongPermission)

        const { token: wrongNodeToken } = mintGrant({ nodeId: 'node-2' })
        expect(
            await world.expectFailure(
                world.service.start({
                    elevationToken: wrongNodeToken,
                    command: ['echo', 'x'],
                })
            )
        ).toBeInstanceOf(ExecElevationWrongNode)

        const { token: expiredToken } = mintGrant({
            issuedAt: NOW - 60_000,
            expiresAt: NOW - 1,
        })
        expect(
            await world.expectFailure(
                world.service.start({
                    elevationToken: expiredToken,
                    command: ['echo', 'x'],
                })
            )
        ).toBeInstanceOf(ExecElevationExpired)

        const { token } = mintGrant()
        expect(
            await world.expectFailure(
                world.service.start({
                    elevationToken: token,
                    command: [],
                })
            )
        ).toMatchObject({ _tag: 'ExecCommandInvalid' })
        await world.run(world.store.close())
        await world.run(world.auditStore.close())
    })

    it('refuses start when the node has no platform secret', async () => {
        const world = await makeWorld({ platformSecret: null })
        const { token } = mintGrant()
        const failure = await world.expectFailure(
            world.service.start({
                elevationToken: token,
                command: ['echo', 'x'],
            })
        )
        expect(failure).toBeInstanceOf(ExecElevationInvalid)
        await world.run(world.store.close())
        await world.run(world.auditStore.close())
    })

    it('redacts secrets when recording and replaying output', async () => {
        const world = await makeWorld()
        const { token } = mintGrant()
        const started = await world.run(
            world.service.start({
                elevationToken: token,
                command: ['echo', 'secret'],
            })
        )
        const sessionId = started.session.sessionId
        const recorded = await world.run(
            world.service.recordOutput({
                sessionId,
                actor: ADMIN,
                output: {
                    line: 'Authorization: Bearer super-secret-token',
                    password: 'hunter2',
                    nested: { api_key: 'sk-live-123' },
                },
            })
        )
        expect(JSON.stringify(recorded.event.payload)).not.toContain(
            'super-secret-token'
        )
        expect(JSON.stringify(recorded.event.payload)).not.toContain('hunter2')
        expect(JSON.stringify(recorded.event.payload)).not.toContain(
            'sk-live-123'
        )
        const replayed = await world.run(
            world.service.replay({ sessionId, actor: ADMIN })
        )
        expect(replayed.verification).toEqual({
            ok: true,
            checked: 2,
            headHash: replayed.events[1]?.hash,
            firstBroken: null,
        })
        const serialized = JSON.stringify(replayed.events)
        expect(serialized).not.toContain('super-secret-token')
        expect(serialized).not.toContain('hunter2')
        expect(serialized).not.toContain('sk-live-123')
        expect(replayed.events[1]).toMatchObject({ kind: 'output', seq: 2 })

        const ended = await world.run(
            world.service.recordEvent({
                sessionId,
                kind: 'exit',
                payload: { code: 0 },
                actor: ADMIN,
            })
        )
        expect(ended.session).toMatchObject({ state: 'ended' })
        await world.run(world.store.close())
        await world.run(world.auditStore.close())
    })

    it('throws typed tampered error on replay, while verify reports the break', async () => {
        const world = await makeWorld()
        const { token } = mintGrant()
        const started = await world.run(
            world.service.start({
                elevationToken: token,
                command: ['echo', 'tamper'],
            })
        )
        const sessionId = started.session.sessionId
        await world.run(
            world.service.recordOutput({
                sessionId,
                actor: ADMIN,
                output: { line: 'original' },
            })
        )
        const handle = await openSqlite(join(world.dir, 'exec-sessions.db'))
        handle
            .prepare(
                'UPDATE exec_session_events SET payload = ? WHERE session_id = ? AND seq = 2'
            )
            .run('{"line":"tampered"}', sessionId)
        handle.close()

        const replayFailure = await world.expectFailure(
            world.service.replay({ sessionId, actor: ADMIN })
        )
        expect(replayFailure).toBeInstanceOf(ExecSessionTampered)
        expect(replayFailure).toMatchObject({
            sessionId,
            seq: 2,
            reason: 'payload-hash',
        })
        const verified = await world.run(
            world.service.verify({ sessionId, actor: ADMIN })
        )
        expect(verified.verification.ok).toBe(false)
        expect(verified.verification.firstBroken).toEqual({
            seq: 2,
            reason: 'payload-hash',
        })
        await world.run(world.store.close())
        await world.run(world.auditStore.close())
    })

    it('kills one session, persists the kill event and audits the action', async () => {
        const world = await makeWorld()
        const { token } = mintGrant()
        const started = await world.run(
            world.service.start({
                elevationToken: token,
                command: ['sleep', '999'],
            })
        )
        const sessionId = started.session.sessionId
        const killed = await world.run(
            world.service.killSession({
                sessionId,
                reason: 'operator requested',
                actor: ADMIN,
            })
        )
        expect(killed.session).toMatchObject({
            state: 'killed',
            killReason: 'operator requested',
            killedAt: NOW,
            endedAt: NOW,
            eventCount: 2,
        })
        const events = await world.run(world.store.events(sessionId))
        expect(events[1]).toMatchObject({ kind: 'kill', seq: 2 })
        expect(events[1]?.payload).toContain('operator requested')
        expect(
            await world.expectFailure(
                world.service.killSession({ sessionId, actor: ADMIN })
            )
        ).toBeInstanceOf(ExecSessionAlreadyClosed)
        expect(
            await world.expectFailure(
                world.service.recordOutput({
                    sessionId,
                    actor: ADMIN,
                    output: 'late',
                })
            )
        ).toBeInstanceOf(ExecSessionAlreadyClosed)
        const audits = await world.run(world.auditStore.auditEvents())
        expect(audits).toContainEqual(
            expect.objectContaining({
                action: 'exec.session.kill',
                decision: 'allowed',
                targetHash: killed.session.headHash,
            })
        )
        await world.run(world.store.close())
        await world.run(world.auditStore.close())
    })

    it('engageKillSwitch kills active sessions, blocks new starts, and disengage restores starts', async () => {
        const world = await makeWorld()
        const { token } = mintGrant()
        const first = await world.run(
            world.service.start({
                elevationToken: token,
                command: ['echo', 'one'],
            })
        )
        const second = await world.run(
            world.service.start({
                elevationToken: token,
                command: ['echo', 'two'],
            })
        )
        const engaged = await world.run(
            world.service.engageKillSwitch({
                reason: 'incident 42',
                actor: ADMIN,
            })
        )
        expect(engaged).toEqual({
            killSwitch: {
                engaged: true,
                reason: 'incident 42',
                actorId: ADMIN.id,
                updatedAt: NOW,
            },
            killed: 2,
        })
        for (const id of [first.session.sessionId, second.session.sessionId]) {
            expect(
                (
                    await world.run(
                        world.service.get({ sessionId: id, actor: ADMIN })
                    )
                ).session
            ).toMatchObject({
                state: 'killed',
                killReason: 'incident 42',
            })
            const events = await world.run(world.store.events(id))
            expect(events.at(-1)).toMatchObject({ kind: 'kill' })
            expect(
                await world.run(world.store.verifySession(id))
            ).toMatchObject({
                ok: true,
            })
        }
        expect(
            await world.expectFailure(
                world.service.start({
                    elevationToken: token,
                    command: ['echo', 'blocked'],
                })
            )
        ).toBeInstanceOf(ExecKillSwitchEngaged)
        const status = await world.run(
            world.service.killSwitchStatus({ actor: ADMIN })
        )
        expect(status.killSwitch.engaged).toBe(true)
        const audits = await world.run(world.auditStore.auditEvents())
        expect(audits).toContainEqual(
            expect.objectContaining({
                action: 'exec.kill_switch.engage',
                decision: 'allowed',
            })
        )

        const disengaged = await world.run(
            world.service.disengageKillSwitch({ actor: ADMIN })
        )
        expect(disengaged.killSwitch).toMatchObject({
            engaged: false,
            reason: null,
            actorId: ADMIN.id,
        })
        const allowed = await world.run(
            world.service.start({
                elevationToken: token,
                command: ['echo', 'allowed'],
            })
        )
        expect(allowed.session.state).toBe('active')
        const listed = await world.run(
            world.service.list({ actor: ADMIN, state: 'active' })
        )
        expect(listed.sessions.map((session) => session.sessionId)).toEqual([
            allowed.session.sessionId,
        ])
        await world.run(world.store.close())
        await world.run(world.auditStore.close())
    })

    it('expires stale sessions and refuses events after expiry', async () => {
        const world = await makeWorld({ maxSessionMs: 1_000 })
        const { token } = mintGrant({ expiresAt: NOW + 1_000 })
        const started = await world.run(
            world.service.start({
                elevationToken: token,
                command: ['echo', 'short'],
            })
        )
        const sessionId = started.session.sessionId
        expect(started.session.expiresAt).toBe(NOW + 1_000)

        world.clock.now = NOW + 1_000
        const expired = await world.expectFailure(
            world.service.recordOutput({
                sessionId,
                actor: ADMIN,
                output: 'too late',
            })
        )
        expect(expired).toBeInstanceOf(ExecSessionExpired)
        const after = await world.run(
            world.service.get({ sessionId, actor: ADMIN })
        )
        expect(after.session).toMatchObject({
            state: 'expired',
            endedAt: NOW + 1_000,
        })
        expect(
            await world.expectFailure(
                world.service.start({
                    elevationToken: token,
                    command: ['echo', 'late'],
                })
            )
        ).toBeInstanceOf(ExecElevationExpired)
        await world.run(world.store.close())
        await world.run(world.auditStore.close())
    })

    it('requires an actor for admin operations and reports not-found sessions', async () => {
        const world = await makeWorld()
        expect(
            await world.expectFailure(world.service.list({ actor: undefined }))
        ).toBeInstanceOf(ExecPermissionDenied)
        expect(
            await world.expectFailure(
                world.service.get({ sessionId: 'missing', actor: undefined })
            )
        ).toBeInstanceOf(ExecPermissionDenied)
        expect(
            await world.expectFailure(
                world.service.get({ sessionId: 'missing', actor: ADMIN })
            )
        ).toBeInstanceOf(ExecSessionNotFound)
        expect(
            await world.expectFailure(
                world.service.replay({ sessionId: 'missing' })
            )
        ).toBeInstanceOf(ExecPermissionDenied)
        await world.run(world.store.close())
        await world.run(world.auditStore.close())
    })
})
