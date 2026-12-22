import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { TrafficShadowObservationSource } from './traffic-shadow.observation-source'
import { TrafficShadowTargetResolver } from './traffic-shadow.target-resolver'

describe('live traffic shadow adapters', () => {
    it('resolves URL and host candidates without Docker', async () => {
        const resolver = new TrafficShadowTargetResolver.live()
        expect(
            await Effect.runPromise(
                resolver.resolve({
                    candidate: { url: 'http://candidate:8080/health' },
                })
            )
        ).toMatchObject({
            available: true,
            backendUrl: 'http://candidate:8080/health',
            targetKind: 'url',
        })
        expect(
            await Effect.runPromise(
                resolver.resolve({
                    candidate: { host: 'candidate', port: 9000 },
                })
            )
        ).toMatchObject({
            available: true,
            backendUrl: 'http://candidate:9000',
            targetKind: 'host',
        })
    })

    it('refuses Docker-backed candidates when DockerEngine is unavailable', async () => {
        const resolver = new TrafficShadowTargetResolver.live()
        const container = await Effect.runPromise(
            resolver.resolve({
                candidate: { containerName: 'candidate', port: 8080 },
            })
        )
        expect(container).toMatchObject({
            available: false,
            code: 'shadow_target_unavailable',
            dependency: 'DockerEngine',
        })
        const swarm = await Effect.runPromise(
            resolver.resolve({
                candidate: { swarmServiceName: 'candidate-canary', port: 8080 },
            })
        )
        expect(swarm).toMatchObject({
            available: false,
            code: 'shadow_target_unavailable',
            dependency: 'DockerEngine',
        })
    })

    it('shipped observation source refuses/unknown instead of fabricating zero', async () => {
        const source = new TrafficShadowObservationSource.live()
        const observation = await Effect.runPromise(
            source.observe({
                serviceId: 's1',
                environment: 'production',
                windowStartedAt: new Date(),
                windowEndedAt: new Date(),
            })
        )
        expect(observation).toMatchObject({
            available: false,
            dependency: 'traefik mirroring metrics/access logs',
        })
    })
})
