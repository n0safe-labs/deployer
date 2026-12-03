import { describe, expect, it } from 'vitest'

import { isPlatformHost } from './preview-wake.edge'

describe('preview wake host gate', () => {
    it('skips the platform hosts', () => {
        expect(isPlatformHost('web.deployer.localhost')).toBe(true)
        expect(isPlatformHost('api.deployer.localhost')).toBe(true)
        expect(isPlatformHost('setup.deployer.localhost')).toBe(true)
        expect(isPlatformHost('localhost')).toBe(true)
        expect(isPlatformHost('127.0.0.1')).toBe(true)
    })

    it('skips internal service names so the console API is not a preview', () => {
        // Next's /api rewrite forwards to the BFF with Host: bff.
        expect(isPlatformHost('bff')).toBe(true)
        expect(isPlatformHost('compose-bff-dev')).toBe(true)
        expect(isPlatformHost('svc-runtime')).toBe(true)
    })

    it('treats real preview hosts as previews', () => {
        expect(isPlatformHost('pr-123.deployer.localhost')).toBe(false)
        expect(isPlatformHost('myapp-pr-123.preview.example.com')).toBe(false)
    })
})
