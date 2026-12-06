import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import { SetupSessionService } from './setup-session.service'

function harness(setupState: string | null) {
    const ingress = { bootstrap: vi.fn(() => Promise.resolve()) }
    const routes = { bootstrap: vi.fn(() => Promise.resolve()) }
    const gate = { start: vi.fn() }
    const handover = {
        start: vi.fn(),
        withdraw: vi.fn(() => Promise.resolve()),
    }
    const phases = { record: vi.fn() }

    const service = new SetupSessionService.live(
        ingress as never,
        routes as never,
        gate as never,
        handover as never,
        {
            find: () =>
                Effect.succeed(
                    setupState === null ? null : ({ setupState } as never)
                ),
        } as unknown as LocalNodeConfig['Service'],
        phases as never
    )

    return { service, ingress, routes, gate, handover, phases }
}

describe('SetupSessionService', () => {
    it('releases the wizard on a node that has never been configured', async () => {
        const { service, ingress, routes, gate, handover } =
            harness('not_started')

        await service.start()

        expect(ingress.bootstrap).toHaveBeenCalledOnce()
        expect(routes.bootstrap).toHaveBeenCalledOnce()
        expect(handover.start).toHaveBeenCalledOnce()
        expect(gate.start).toHaveBeenCalledOnce()
        expect(handover.withdraw).not.toHaveBeenCalled()
    })

    /**
     * The bootstrap ingress publishes the entry port. On a live platform the
     * promoted ingress owns it, so re-releasing setup would fight for the socket.
     */
    it('touches nothing privileged on a configured node, but keeps retry reachable', async () => {
        const { service, ingress, routes, gate, handover, phases } =
            harness('setup_done')

        await service.start()

        expect(phases.record).toHaveBeenCalledWith(
            'ready',
            expect.stringContaining('already complete')
        )
        expect(ingress.bootstrap).not.toHaveBeenCalled()
        expect(routes.bootstrap).not.toHaveBeenCalled()
        expect(gate.start).not.toHaveBeenCalled()
        expect(handover.start).toHaveBeenCalledOnce()
        // The wizard's hostname must still answer: it is rewritten, not deleted.
        expect(handover.withdraw).toHaveBeenCalledOnce()
    })

    it('is idempotent', async () => {
        const { service, handover } = harness('setup_done')

        await service.start()
        await service.start()

        expect(handover.start).toHaveBeenCalledOnce()
    })

    it('treats an unreadable node_config as unconfigured', async () => {
        const { service, ingress } = harness(null)

        await service.start()

        expect(ingress.bootstrap).toHaveBeenCalledOnce()
    })
})
