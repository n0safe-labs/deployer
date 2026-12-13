import { Logger } from '@nestjs/common'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { SupervisorOrchestratorShape } from '@deployer/supervision'

import { EDGE_CONNECTOR_SUPERVISOR_ID } from '../../../supervisors/platform/edge-connector/edge-connector.supervisor'
import { PLATFORM_INGRESS_SUPERVISOR_ID } from '../../../supervisors/platform/traefik/traefik.supervisor'

import { TraefikConfigRefresher } from './traefik-config-refresher.service'

/** `refresh` reads only `convergeNow`; the rest of the registry is unreachable from it. */
const orchestratorOver = (
    convergeNow: SupervisorOrchestratorShape['convergeNow']
): SupervisorOrchestratorShape => ({
    register: () => Effect.void,
    list: () => [],
    has: () => false,
    get: () => null,
    find: () => null,
    awaitMatch: () => Effect.succeed(null),
    getMatching: () => Effect.succeed(null),
    getById: () => Effect.succeed(null),
    ensureAll: Effect.sync(() => new Map()),
    convergeNow,
    degraded: Effect.succeed([]),
    healthOfAll: Effect.succeed([]),
    startDriftControl: Effect.die('unused'),
})

describe('TraefikConfigRefresher', () => {
    it('re-converges the ingress and the tunnel connectors', async () => {
        let converged: () => void = () => undefined
        const twice = new Promise<void>((resolve) => {
            converged = resolve
        })
        let calls = 0
        const convergeNow = vi.fn<SupervisorOrchestratorShape['convergeNow']>(
            () => {
                calls += 1
                if (calls === 2) converged()
                return Effect.succeed('converged')
            }
        )
        new TraefikConfigRefresher.live(orchestratorOver(convergeNow)).refresh()

        // `refresh` is fire-and-forget; this resolves on the second converge, so
        // there is no polling interval deciding when the assertion runs.
        await twice
        expect(convergeNow).toHaveBeenCalledTimes(2)
        expect(convergeNow).toHaveBeenNthCalledWith(
            1,
            PLATFORM_INGRESS_SUPERVISOR_ID
        )
        expect(convergeNow).toHaveBeenNthCalledWith(
            2,
            EDGE_CONNECTOR_SUPERVISOR_ID
        )
    })

    it('never throws, and still re-converges the connectors when the ingress fails', async () => {
        let converged: () => void = () => undefined
        const twice = new Promise<void>((resolve) => {
            converged = resolve
        })
        let calls = 0
        const convergeNow = vi.fn<SupervisorOrchestratorShape['convergeNow']>(
            () => {
                calls += 1
                if (calls === 2) converged()
                return calls === 1
                    ? Effect.die(new Error('engine down'))
                    : Effect.succeed('converged')
            }
        )
        const refresher = new TraefikConfigRefresher.live(
            orchestratorOver(convergeNow)
        )
        const warn = vi
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined)

        expect(() => {
            refresher.refresh()
        }).not.toThrow()
        await twice
        expect(convergeNow).toHaveBeenCalledTimes(2)
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('engine down')
        )
    })
})
