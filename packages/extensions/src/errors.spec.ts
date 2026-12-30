import { describe, expect, it } from 'vitest'

import { ExtensionRefused, isExtensionRefused } from './errors'

describe('ExtensionRefused', () => {
    it('carries reason, extension id and detail', () => {
        const error = new ExtensionRefused('digest-mismatch', {
            extensionId: 'deployer.ntfy',
            detail: 'digest differs',
        })

        expect(error).toBeInstanceOf(Error)
        expect(error).toBeInstanceOf(ExtensionRefused)
        expect(error.name).toBe('ExtensionRefused')
        expect(error.reason).toBe('digest-mismatch')
        expect(error.extensionId).toBe('deployer.ntfy')
        expect(error.detail).toBe('digest differs')
        expect(error.message).toContain('digest-mismatch')
        expect(error.message).toContain('deployer.ntfy')
    })

    it('accepts an init object and string detail', () => {
        expect(new ExtensionRefused({ reason: 'schema' }).reason).toBe('schema')
        expect(new ExtensionRefused('payload', 'too big').detail).toBe(
            'too big'
        )
    })

    it('identifies refusal instances', () => {
        expect(isExtensionRefused(new ExtensionRefused('conflict'))).toBe(true)
        expect(isExtensionRefused(new Error('plain'))).toBe(false)
        expect(isExtensionRefused({ reason: 'schema' })).toBe(false)
        expect(isExtensionRefused(null)).toBe(false)
    })
})
