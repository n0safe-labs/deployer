import { describe, expect, it } from 'vitest'

import { resolveContribution, type Contribution } from './contribution'

const descriptor = (id: string, kind: Contribution['kind'] = 'builder') => ({
    kind,
    id,
    version: '1.0.0',
})

describe('resolveContribution', () => {
    it('lets core win and reports the extension as shadowed', () => {
        const contributions: Contribution[] = [
            {
                kind: 'builder',
                id: 'dockerfile',
                from: 'core',
                descriptor: descriptor('dockerfile'),
            },
            {
                kind: 'builder',
                id: 'dockerfile',
                from: { extensionId: 'acme.custom', version: '2.0.0' },
                descriptor: descriptor('dockerfile'),
            },
        ]

        const resolved = resolveContribution(contributions, 'dockerfile')

        expect(resolved.winner?.from).toBe('core')
        expect(resolved.shadowed).toHaveLength(1)
    })

    it('keeps the first extension when core has no contribution', () => {
        const contributions: Contribution[] = [
            {
                kind: 'channel',
                id: 'ntfy',
                from: { extensionId: 'deployer.ntfy', version: '1.0.0' },
                descriptor: descriptor('ntfy', 'channel'),
            },
            {
                kind: 'channel',
                id: 'ntfy',
                from: { extensionId: 'acme.ntfy', version: '1.0.0' },
                descriptor: descriptor('ntfy', 'channel'),
            },
        ]

        const resolved = resolveContribution(contributions, 'ntfy')

        expect(resolved.winner?.from).toEqual({
            extensionId: 'deployer.ntfy',
            version: '1.0.0',
        })
        expect(resolved.shadowed).toHaveLength(1)
    })
})
