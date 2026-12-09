import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    API_SERVICE_NAMES,
    apiServiceUrl,
    type ApiServiceName,
} from '@deployer/env'

import { PlatformHealthServiceImpl } from './platform-health.service'

/** One service's answer: a status code, or a thrown network error. */
type Answer = number | Error

/**
 * A fetch that answers `/health/ready` from `answer`.
 *
 * It rejects a URL that is not the catalog's probe for a named service, so a
 * change to the probe path cannot silently pass the suite.
 */
function fakeFetch(answer: (name: ApiServiceName) => Answer): typeof fetch {
    const fetchImpl = (input: RequestInfo | URL): Promise<Response> => {
        const url =
            typeof input === 'string'
                ? input
                : input instanceof URL
                  ? input.href
                  : input.url
        const name = API_SERVICE_NAMES.find(
            (candidate) => url === `${apiServiceUrl(candidate)}/health/ready`
        )
        if (name === undefined) throw new Error(`unexpected probe: ${url}`)
        const result = answer(name)
        if (result instanceof Error) throw result
        return Promise.resolve(new Response(null, { status: result }))
    }
    // Bun's `fetch` carries a `preconnect` helper the probe never calls; the
    // call signature is all the service uses.
    return fetchImpl as unknown as typeof fetch
}

const health = (answer: (name: ApiServiceName) => Answer) =>
    Effect.runPromise(
        new PlatformHealthServiceImpl(fakeFetch(answer)).getHealth()
    )

describe('PlatformHealthService verdict', () => {
    it('is healthy when every service answers, and marks node-agent optional', async () => {
        const view = await health(() => 200)

        expect(view.state).toBe('healthy')
        expect(
            view.services.every(
                (service) => typeof service.required === 'boolean'
            )
        ).toBe(true)
        if (API_SERVICE_NAMES.includes('node-agent')) {
            expect(
                view.services.find((service) => service.name === 'node-agent')
                    ?.required
            ).toBe(false)
        }
    })

    it('is unreachable when every required service is down but node-agent answers', async () => {
        const view = await health((name) =>
            name === 'node-agent' ? 200 : new Error('ECONNREFUSED')
        )

        expect(view.state).toBe('unreachable')
    })

    it('is degraded when one required service is not ready', async () => {
        const failing = API_SERVICE_NAMES.find((name) => name !== 'node-agent')
        if (failing === undefined) {
            throw new Error('the catalog has no required service to fail')
        }

        const view = await health((name) => (name === failing ? 503 : 200))

        expect(view.state).toBe('degraded')
    })
})
