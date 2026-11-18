import { describe, expect, it } from 'vitest'

import { ServiceTimeout } from '../errors'

import { withServiceDeadline } from './service-deadline'

import type { ClientContext, ClientLink } from '@orpc/client'

const options = {
    service: 'project',
    origin: 'http://project:3002',
    timeoutMs: 20,
}

const hanging = (seen?: {
    signal?: AbortSignal
}): ClientLink<ClientContext> => ({
    call: (_path, _input, callOptions) => {
        if (seen) seen.signal = callOptions.signal
        return new Promise(() => undefined)
    },
})

describe('withServiceDeadline', () => {
    it('fails with a ServiceTimeout when the link never answers', async () => {
        const seen: { signal?: AbortSignal } = {}
        const failure = await withServiceDeadline(hanging(seen), options)
            .call([], undefined, {} as never)
            .catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(ServiceTimeout)
        expect((failure as ServiceTimeout).kind).toBe('bad_gateway')
        // The underlying call was aborted, not merely abandoned.
        expect(seen.signal?.aborted).toBe(true)
    })

    it("propagates the caller's abort instead of reporting a timeout", async () => {
        const controller = new AbortController()
        const pending = withServiceDeadline(hanging(), {
            ...options,
            timeoutMs: 60_000,
        }).call([], undefined, { signal: controller.signal } as never)

        controller.abort(new Error('caller left'))

        await expect(pending).rejects.toThrow('caller left')
    })
})
