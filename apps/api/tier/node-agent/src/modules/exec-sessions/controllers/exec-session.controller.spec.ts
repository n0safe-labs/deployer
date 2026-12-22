import '@orpc/effect/extensions/effect'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Context, Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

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
import { SERVICE_DOOR_PROCEDURES } from '../../../transport/service-door'
import { NodeIdentity } from '../../mesh/services/node-identity.service'
import { NodeState } from '../../node/services/node-state/node-state.service'
import {
    EXEC_ELEVATION_CONTEXT,
    type ExecElevationGrant,
} from '../rules/exec-session'
import { ExecSessionService } from '../services/exec-session.service'

import { ExecSessionController } from './exec-session.controller'

const dirs: string[] = []
const freshDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'exec-session-controller-'))
    dirs.push(dir)
    return dir
}
afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
const SECRET = 'controller-platform-secret'
const NODE_ID = 'node-1'
const NOW = 1_700_000_000_000

function mintToken(overrides: Partial<ExecElevationGrant> = {}): string {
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
    return `${payloadB64}.${signature}`
}

async function world() {
    const store: ExecSessionStoreShape = await openExecSessionStore(freshDir())
    const auditStore: RuntimeGovernanceStoreShape =
        await openRuntimeGovernanceStore(freshDir())
    const service = new ExecSessionService.live({
        now: () => NOW,
        maxSessionMs: 60_000,
    })
    const nodeState = {
        state: () =>
            Effect.succeed({
                agentId: 'agent-1',
                configured: true,
                config: {
                    nodeId: NODE_ID,
                    platformSecret: SECRET,
                    platformSecretPrevious: [],
                },
            }),
    } as never
    const context = (
        options: { readonly nodeDoor?: boolean; readonly door?: string } = {}
    ) => {
        const ctx = Context.empty().pipe(
            Context.add(ExecSessionStore, store),
            Context.add(NodeState, nodeState),
            Context.add(NodeIdentity, { nodeId: 'agent-1' } as never),
            Context.add(AgentStore, {} as never),
            Context.add(RuntimeGovernanceStore, auditStore),
            Context.add(ExecSessionService, service as never)
        )
        return {
            ...effectContext(ctx),
            nodeDoor: options.nodeDoor ?? true,
            door: options.door ?? 'admin',
        }
    }
    return {
        store,
        auditStore,
        controller: new ExecSessionController(),
        context,
    }
}

describe('ExecSessionController', () => {
    it('declares admin-door procedures and stays outside the service-door allowlist', () => {
        expect(ExecSessionController.procedures).toMatchObject({
            start: { door: 'node', group: 'execSessions', key: 'start' },
            list: { door: 'node', group: 'execSessions', key: 'list' },
            get: { door: 'node', group: 'execSessions', key: 'get' },
            record: { door: 'node', group: 'execSessions', key: 'record' },
            replay: { door: 'node', group: 'execSessions', key: 'replay' },
            verify: { door: 'node', group: 'execSessions', key: 'verify' },
            kill: { door: 'node', group: 'execSessions', key: 'kill' },
            killSwitchStatus: {
                door: 'node',
                group: 'execSessions',
                key: 'killSwitchStatus',
            },
            engageKillSwitch: {
                door: 'node',
                group: 'execSessions',
                key: 'engageKillSwitch',
            },
            disengageKillSwitch: {
                door: 'node',
                group: 'execSessions',
                key: 'disengageKillSwitch',
            },
        })
        for (const id of [
            'execSessions.start',
            'execSessions.list',
            'execSessions.get',
            'execSessions.record',
            'execSessions.replay',
            'execSessions.verify',
            'execSessions.kill',
            'execSessions.killSwitchStatus',
            'execSessions.engageKillSwitch',
            'execSessions.disengageKillSwitch',
        ]) {
            expect(SERVICE_DOOR_PROCEDURES).not.toContain(id)
        }
    })

    it('serves start, record, replay, verify, get, list, kill and kill switch on the admin door', async () => {
        const w = await world()
        const { controller } = w
        const started = await callProcedure<{
            readonly session: {
                readonly sessionId: string
                readonly state: string
                readonly eventCount: number
            }
            readonly elevation: { readonly actorId: string }
        }>(
            controller.start(),
            { elevationToken: mintToken(), command: ['echo', 'hello'] },
            w.context()
        )
        expect(started.session).toMatchObject({
            state: 'active',
            eventCount: 1,
        })
        expect(started.elevation.actorId).toBe('actor-1')
        const sessionId = started.session.sessionId

        const recorded = await callProcedure<{
            readonly session: { readonly eventCount: number }
            readonly event: { readonly payload: unknown; readonly kind: string }
        }>(
            controller.record(),
            {
                params: { id: sessionId },
                body: {
                    kind: 'output',
                    payload: {
                        line: 'password=hunter2 token=abc',
                        secret: 'shh',
                    },
                },
            },
            w.context()
        )
        expect(recorded.session.eventCount).toBe(2)
        expect(recorded.event.kind).toBe('output')
        expect(JSON.stringify(recorded.event.payload)).not.toContain('hunter2')
        expect(JSON.stringify(recorded.event.payload)).not.toContain('shh')

        const replayed = await callProcedure<{
            readonly verification: {
                readonly ok: boolean
                readonly checked: number
            }
            readonly events: readonly { readonly kind: string }[]
        }>(controller.replay(), { params: { id: sessionId } }, w.context())
        expect(replayed.verification).toMatchObject({ ok: true, checked: 2 })
        expect(replayed.events.map((event) => event.kind)).toEqual([
            'command',
            'output',
        ])
        expect(JSON.stringify(replayed.events)).not.toContain('hunter2')

        const verified = await callProcedure<{
            readonly verification: {
                readonly ok: boolean
                readonly firstBroken: unknown
            }
        }>(controller.verify(), { params: { id: sessionId } }, w.context())
        expect(verified.verification).toMatchObject({
            ok: true,
            firstBroken: null,
        })

        const got = await callProcedure<{
            readonly session: { readonly sessionId: string }
        }>(controller.get(), { params: { id: sessionId } }, w.context())
        expect(got.session.sessionId).toBe(sessionId)

        const listed = await callProcedure<{
            readonly sessions: readonly { readonly sessionId: string }[]
        }>(controller.list(), { state: 'active' }, w.context())
        expect(listed.sessions.map((session) => session.sessionId)).toEqual([
            sessionId,
        ])

        const killed = await callProcedure<{
            readonly session: {
                readonly state: string
                readonly killReason: string | null
            }
        }>(
            controller.kill(),
            { params: { id: sessionId }, body: { reason: 'operator stop' } },
            w.context()
        )
        expect(killed.session).toMatchObject({
            state: 'killed',
            killReason: 'operator stop',
        })

        const status = await callProcedure<{
            readonly killSwitch: { readonly engaged: boolean }
        }>(controller.killSwitchStatus(), {}, w.context())
        expect(status.killSwitch.engaged).toBe(false)

        const engaged = await callProcedure<{
            readonly killSwitch: { readonly engaged: boolean }
            readonly killed: number
        }>(controller.engageKillSwitch(), { reason: 'freeze' }, w.context())
        expect(engaged).toMatchObject({
            killSwitch: { engaged: true, reason: 'freeze' },
            killed: 0,
        })

        const disengaged = await callProcedure<{
            readonly killSwitch: { readonly engaged: boolean }
        }>(controller.disengageKillSwitch(), {}, w.context())
        expect(disengaged.killSwitch.engaged).toBe(false)

        await run(w.store.close())
        await run(w.auditStore.close())
    })

    it('refuses callers that did not arrive on the admin door and maps typed failures', async () => {
        const w = await world()
        const { controller } = w
        const body = { elevationToken: mintToken(), command: ['echo', 'x'] }
        await expect(
            callProcedure(
                controller.start(),
                body,
                w.context({ nodeDoor: false })
            )
        ).rejects.toBeDefined()
        await expect(
            callProcedure(
                controller.start(),
                body,
                w.context({ nodeDoor: true, door: 'service' })
            )
        ).rejects.toBeDefined()
        await expect(
            callProcedure(
                controller.start(),
                body,
                w.context({ nodeDoor: true, door: 'admin' })
            )
        ).resolves.toMatchObject({ session: { state: 'active' } })

        const wrongPermission = mintToken({
            permissions: ['container:read'],
        })
        await expect(
            callProcedure(
                controller.start(),
                { elevationToken: wrongPermission, command: ['echo', 'x'] },
                w.context()
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            callProcedure(
                controller.start(),
                { elevationToken: 'not.a.token', command: ['echo', 'x'] },
                w.context()
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        await expect(
            callProcedure(
                controller.replay(),
                { params: { id: 'missing' } },
                w.context()
            )
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })

        await run(w.store.close())
        await run(w.auditStore.close())
    })
})
