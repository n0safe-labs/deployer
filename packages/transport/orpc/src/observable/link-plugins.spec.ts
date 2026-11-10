import { describe, expect, it, vi } from 'vitest'

import { withLinkPlugins, type LinkPluginShape } from './link-plugins'

import type { ClientContext, ClientLink } from '@orpc/client'

/** A link that records what reached the transport. */
function recordingLink(result: unknown = 'response') {
    const calls: { path: readonly string[]; input: unknown }[] = []
    const link = {
        call: (path: readonly string[], input: unknown) => {
            calls.push({ path, input })
            return Promise.resolve(result)
        },
    } as unknown as ClientLink<ClientContext>
    return { link, calls }
}

function plugin(
    name: string,
    hook: (input: unknown) => unknown = (input) => input
): LinkPluginShape {
    return {
        name,
        async intercept(call, next) {
            return next({ path: call.path, input: hook(call.input) })
        },
    }
}

describe('withLinkPlugins', () => {
    it('returns the link unchanged when there are no plugins', () => {
        const { link } = recordingLink()
        expect(withLinkPlugins(link, undefined)).toBe(link)
        expect(withLinkPlugins(link, [])).toBe(link)
    })

    it('runs plugins in array order, outermost first', async () => {
        const order: string[] = []
        const first: LinkPluginShape = {
            name: 'first',
            async intercept(call, next) {
                order.push('first:in')
                const result = await next(call)
                order.push('first:out')
                return result
            },
        }
        const second: LinkPluginShape = {
            name: 'second',
            async intercept(call, next) {
                order.push('second:in')
                const result = await next(call)
                order.push('second:out')
                return result
            },
        }
        const { link } = recordingLink()

        await withLinkPlugins(link, [first, second]).call(
            ['a'] as never,
            undefined as never,
            undefined as never
        )

        expect(order).toEqual([
            'first:in',
            'second:in',
            'second:out',
            'first:out',
        ])
    })

    it('lets each plugin rewrite the input on the way out', async () => {
        const { link, calls } = recordingLink()
        const doubled = plugin('double', (input) => Number(input) * 2)

        await withLinkPlugins(link, [doubled]).call(
            ['a'] as never,
            21 as never,
            undefined as never
        )

        expect(calls[0]?.input).toBe(42)
    })

    it('lets a plugin rewrite the output on the way back', async () => {
        const { link } = recordingLink('raw')
        const upper: LinkPluginShape = {
            name: 'upper',
            async intercept(call, next) {
                const result = await next(call)
                return String(result).toUpperCase()
            },
        }

        const result = await withLinkPlugins(link, [upper]).call(
            ['a'] as never,
            undefined as never,
            undefined as never
        )

        expect(result).toBe('RAW')
    })

    it('passes the path through untouched, so a contract-scoped prefix survives', async () => {
        const { link, calls } = recordingLink()

        await withLinkPlugins(link, [plugin('noop')]).call(
            ['contract-id', 'nodes', 'stream'] as never,
            undefined as never,
            undefined as never
        )

        expect(calls[0]?.path).toEqual(['contract-id', 'nodes', 'stream'])
    })

    it('lets a plugin fail the call without reaching the transport', async () => {
        const { link, calls } = recordingLink()
        const failing: LinkPluginShape = {
            name: 'failing',
            intercept() {
                return Promise.reject(new Error('blocked'))
            },
        }

        await expect(
            withLinkPlugins(link, [failing]).call(
                ['a'] as never,
                undefined as never,
                undefined as never
            )
        ).rejects.toThrow('blocked')
        expect(calls).toHaveLength(0)
    })
})
