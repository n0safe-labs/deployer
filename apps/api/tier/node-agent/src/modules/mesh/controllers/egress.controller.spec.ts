import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { EgressExecutor } from '../../../network/egress/egress-executor.service'

import { EgressController } from './egress.controller'

const chain = 'DEPLOYER-EG-abcdef01'

const status = {
    chain,
    mode: 'static' as const,
    state: 'enforced' as const,
    scope: 'tasks' as const,
    serviceName: 'web',
    nodeId: 'node-1',
    detail: 'Chain verified',
    selectors: ['10.20.0.5/32'],
    boundarySubnet: '10.20.0.0/16',
    platformSubnet: '10.10.0.0/24',
    checkedAt: 1,
}

describe('EgressController', () => {
    const apply = vi.fn(() => Effect.succeed(status))
    const check = vi.fn(() => Effect.succeed({ statuses: [status] }))
    const remove = vi.fn(() =>
        Effect.succeed({ chain, removed: true, detail: 'removed' })
    )
    const executor = {
        apply,
        status: check,
        remove,
        reconcile: () => Effect.void,
        run: () => Effect.never,
    } as unknown as EgressExecutor['Service']

    const context = () =>
        effectContext(
            Context.empty().pipe(Context.add(EgressExecutor, executor))
        )

    beforeEach(() => {
        apply.mockClear()
        check.mockClear()
        remove.mockClear()
    })

    it('serves the nested router on the node door', () => {
        const procedures = EgressController.procedures.egress
        expect(procedures.door).toBe('node')
        expect(procedures.group).toBe('node')
        expect(procedures.key).toBe('egress')
    })

    it('delegates apply, status and remove to the executor', async () => {
        const controller = new EgressController()
        const procedures = controller.egress()
        await expect(
            callProcedure(procedures.apply, { chain }, context())
        ).resolves.toEqual(status)
        expect(apply).toHaveBeenCalledWith({ chain })

        await expect(
            callProcedure(procedures.status, { chain }, context())
        ).resolves.toEqual({ statuses: [status] })
        expect(check).toHaveBeenCalledWith({ chain })

        await expect(
            callProcedure(procedures.remove, { chain }, context())
        ).resolves.toEqual({ chain, removed: true, detail: 'removed' })
        expect(remove).toHaveBeenCalledWith(chain)
    })
})
