import '@orpc/effect/extensions/effect'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Context, Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import {
    openRuntimeGovernanceStore,
    type RuntimeGovernanceStoreShape,
} from '../../../local/runtime-audit-store/runtime-audit-store'
import { SERVICE_DOOR_PROCEDURES } from '../../../transport/service-door'
import { NodeIdentity } from '../../mesh/services/node-identity.service'
import { NodeState } from '../../node/services/node-state/node-state.service'
import { RuntimeAuditService } from '../services/runtime-audit.service'

import { RuntimeAuditAdminController } from './runtime-audit-admin.controller'

const dirs: string[] = []
const freshDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'runtime-audit-admin-'))
    dirs.push(dir)
    return dir
}
afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

function world(store: RuntimeGovernanceStoreShape) {
    const audit = new RuntimeAuditService.live(store)
    return {
        audit,
        context: (
            options: {
                nodeDoor?: boolean
                door?: string
                platformNodeId?: string
            } = {}
        ) => {
            const context = Context.empty().pipe(
                Context.add(NodeIdentity, { nodeId: 'node-a' }),
                Context.add(RuntimeAuditService, audit as never)
            )
            return {
                ...effectContext(
                    options.platformNodeId === undefined
                        ? context
                        : context.pipe(
                              Context.add(NodeState, {
                                  state: () =>
                                      Effect.succeed({
                                          agentId: 'node-a',
                                          configured: true,
                                          config: {
                                              nodeId: options.platformNodeId,
                                          },
                                      }),
                              } as never)
                          )
                ),
                nodeDoor: options.nodeDoor ?? true,
                door: options.door ?? 'admin',
            }
        },
    }
}

describe('RuntimeAuditAdminController', () => {
    it('declares admin-door procedures and stays outside the service-door allowlist', () => {
        expect(RuntimeAuditAdminController.procedures).toMatchObject({
            verify: { door: 'node', group: 'runtimeAudit', key: 'verify' },
            createCheckpoint: {
                door: 'node',
                group: 'runtimeAudit',
                key: 'createCheckpoint',
            },
            listCheckpoints: {
                door: 'node',
                group: 'runtimeAudit',
                key: 'listCheckpoints',
            },
            exportJsonl: {
                door: 'node',
                group: 'runtimeAudit',
                key: 'exportJsonl',
            },
            retentionStats: {
                door: 'node',
                group: 'runtimeAudit',
                key: 'retentionStats',
            },
            applyRetention: {
                door: 'node',
                group: 'runtimeAudit',
                key: 'applyRetention',
            },
        })
        for (const id of [
            'runtimeAudit.verify',
            'runtimeAudit.createCheckpoint',
            'runtimeAudit.listCheckpoints',
            'runtimeAudit.exportJsonl',
            'runtimeAudit.retentionStats',
            'runtimeAudit.applyRetention',
        ]) {
            expect(SERVICE_DOOR_PROCEDURES).not.toContain(id)
        }
    })

    it('serves verify, checkpoints, export, stats and anchored retention on the admin door', async () => {
        const store = await openRuntimeGovernanceStore(freshDir())
        const { audit, context } = world(store)
        const controller = new RuntimeAuditAdminController()
        await run(
            audit.record({
                workloadId: 'wl-1',
                serviceId: 'svc-api',
                deploymentId: 'dep-1',
                projectId: 'proj-1',
                environment: 'production',
                nodeId: 'node-a',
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
                occurredAt: 1_700_000_000_000,
            })
        )

        await expect(
            callProcedure(controller.verify(), {}, context())
        ).resolves.toMatchObject({
            nodeId: 'node-a',
            ok: true,
            checked: 1,
            headSeq: 1,
        })
        const created = await callProcedure<{
            readonly nodeId: string
            readonly checkpoint: { readonly headSeq: number }
        }>(controller.createCheckpoint(), {}, context())
        expect(created).toMatchObject({
            nodeId: 'node-a',
            checkpoint: { headSeq: 1 },
        })
        await expect(
            callProcedure(controller.listCheckpoints(), {}, context())
        ).resolves.toMatchObject({
            nodeId: 'node-a',
            checkpoints: [{ headSeq: 1 }],
        })
        const exported = await callProcedure<{
            readonly jsonl: string
            readonly contentHash: string
            readonly eventCount: number
        }>(controller.exportJsonl(), {}, context())
        expect(exported.eventCount).toBe(1)
        expect(exported.jsonl.endsWith('\n')).toBe(false)
        expect(exported.contentHash).toMatch(/^[0-9a-f]{64}$/)
        await expect(
            callProcedure(controller.retentionStats(), {}, context())
        ).resolves.toMatchObject({
            nodeId: 'node-a',
            eventCount: 1,
            checkpointCount: 1,
        })
        await expect(
            callProcedure(
                controller.applyRetention(),
                { maxEvents: 1, dryRun: true },
                context()
            )
        ).resolves.toMatchObject({
            nodeId: 'node-a',
            ok: true,
            pruned: 0,
        })
        await run(store.close())
    })

    it('refuses callers that did not arrive on the admin door', async () => {
        const store = await openRuntimeGovernanceStore(freshDir())
        const { context } = world(store)
        const controller = new RuntimeAuditAdminController()

        await expect(
            callProcedure(controller.verify(), {}, context({ nodeDoor: false }))
        ).rejects.toBeDefined()
        await expect(
            callProcedure(
                controller.verify(),
                {},
                context({ nodeDoor: true, door: 'service' })
            )
        ).rejects.toBeDefined()
        await expect(
            callProcedure(
                controller.verify(),
                {},
                context({ nodeDoor: true, door: 'admin' })
            )
        ).resolves.toMatchObject({ nodeId: 'node-a', ok: true })
        await run(store.close())
    })

    it('addresses the configured platform node id when setup assigned one', async () => {
        const store = await openRuntimeGovernanceStore(freshDir())
        const { context } = world(store)
        const controller = new RuntimeAuditAdminController()
        const platformNodeId = '11111111-1111-4111-8111-111111111111'

        await expect(
            callProcedure(controller.verify(), {}, context({ platformNodeId }))
        ).resolves.toMatchObject({ nodeId: platformNodeId, ok: true })
        await expect(
            callProcedure(
                controller.retentionStats(),
                {},
                context({ platformNodeId })
            )
        ).resolves.toMatchObject({ nodeId: platformNodeId })
        await run(store.close())
    })
})
