import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { resolveLocalServerUrl } from './mesh-server-url.utils'

import type { EnvService } from '../../../../../config/env/env.module'

const envWith = (appUrl: string | undefined): EnvService =>
    ({
        get: (key: string) => (key === 'APP_URL' ? appUrl : undefined),
    }) as unknown as EnvService

describe('resolveLocalServerUrl', () => {
    const originalAppUrl = process.env.APP_URL

    beforeEach(() => {
        delete process.env.APP_URL
    })

    afterEach(() => {
        if (originalAppUrl === undefined) {
            delete process.env.APP_URL
        } else {
            process.env.APP_URL = originalAppUrl
        }
    })

    it('returns the origin of a configured APP_URL', () => {
        expect(
            resolveLocalServerUrl(envWith('https://api.example.com/v1'))
        ).toBe('https://api.example.com')
    })

    it('prefers the EnvService value over process.env', () => {
        process.env.APP_URL = 'https://from-process.example.com'
        expect(
            resolveLocalServerUrl(envWith('https://from-service.example.com'))
        ).toBe('https://from-service.example.com')
    })

    it('falls back to localhost only when APP_URL is unset', () => {
        expect(resolveLocalServerUrl(envWith(undefined))).toBe(
            'http://localhost:3001'
        )
        expect(resolveLocalServerUrl()).toBe('http://localhost:3001')
    })

    it.each(['not-a-url', 'http://', 'localhost:3001', '://api.example.com'])(
        'fails loudly, naming APP_URL, for malformed value %s',
        (value) => {
            expect(() => resolveLocalServerUrl(envWith(value))).toThrow(
                /APP_URL/
            )
        }
    )

    it('names APP_URL when the malformed value comes from process.env', () => {
        process.env.APP_URL = 'not-a-url'
        expect(() => resolveLocalServerUrl()).toThrow(/APP_URL/)
    })
})
