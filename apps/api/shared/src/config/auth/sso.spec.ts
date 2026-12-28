import { describe, expect, it } from 'vitest'

import { sealSsoSecret, SsoSecretUnreadable } from '@deployer/auth/server'

import { derivePurposeKey } from '../../core/modules/node-state/purpose-keys'
import { openSsoSecretWithKeys, type SsoSecretKeys } from './sso'
import { openLegacySsoSecret } from './sso-legacy'

const ROOT = 'raw-root-secret-for-sso-compat-tests'
const PLAINTEXT = 'client-secret-value'

const emptyKeys = (): SsoSecretKeys => ({
    sso: [],
    session: [],
    legacy: [],
})

describe('openSsoSecretWithKeys', () => {
    it('opens a new envelope sealed under the sso purpose key', () => {
        const ssoKey = derivePurposeKey(ROOT, 'sso', 1)
        const sealed = sealSsoSecret(ssoKey, PLAINTEXT)

        expect(
            openSsoSecretWithKeys(sealed, {
                ...emptyKeys(),
                sso: [ssoKey],
            })
        ).toBe(PLAINTEXT)
    })

    it('opens a v2 envelope sealed under the session purpose ring', () => {
        const sessionKey = derivePurposeKey(ROOT, 'session', 1)
        const sealed = sealSsoSecret(sessionKey, PLAINTEXT)

        expect(
            openSsoSecretWithKeys(sealed, {
                ...emptyKeys(),
                session: [sessionKey],
            })
        ).toBe(PLAINTEXT)
    })

    it('opens a pre-v2 raw-root envelope through the projected sso-legacy purpose key', () => {
        const legacyKey = derivePurposeKey(ROOT, 'sso-legacy', 1)
        const oldEnvelope = sealSsoSecret(ROOT, PLAINTEXT)

        expect(
            openSsoSecretWithKeys(oldEnvelope, {
                sso: [],
                session: [],
                legacy: [legacyKey],
            })
        ).toBe(PLAINTEXT)
        expect(openLegacySsoSecret(legacyKey, oldEnvelope)).toBe(PLAINTEXT)
    })

    it('does not open a pre-v2 raw-root envelope with the sso purpose key alone', () => {
        const oldEnvelope = sealSsoSecret(ROOT, PLAINTEXT)

        expect(() =>
            openSsoSecretWithKeys(oldEnvelope, {
                sso: [derivePurposeKey(ROOT, 'sso', 1)],
                session: [],
                legacy: [],
            })
        ).toThrow(SsoSecretUnreadable)
    })

    it('fails closed on a tampered envelope or missing keys', () => {
        const ssoKey = derivePurposeKey(ROOT, 'sso', 1)
        const sealed = sealSsoSecret(ssoKey, PLAINTEXT)
        const parts = sealed.split('.')
        const tampered = [parts[0], parts[1], parts[2], 'AAAA'].join('.')

        expect(() =>
            openSsoSecretWithKeys(tampered, {
                ...emptyKeys(),
                sso: [ssoKey],
            })
        ).toThrow(SsoSecretUnreadable)
        expect(() => openSsoSecretWithKeys(sealed, emptyKeys())).toThrow(
            /cannot open with available keys/
        )
        expect(() => openLegacySsoSecret('not-hex', sealed)).toThrow(
            'legacy SSO secret cannot be opened'
        )
    })

    it('never leaks the secret values in errors', () => {
        const ssoKey = derivePurposeKey(ROOT, 'sso', 1)
        const sealed = sealSsoSecret(ssoKey, PLAINTEXT)
        try {
            openSsoSecretWithKeys(sealed, emptyKeys())
            throw new Error('expected openSsoSecretWithKeys to throw')
        } catch (error) {
            expect(String(error)).not.toContain(PLAINTEXT)
            expect(String(error)).not.toContain(ROOT)
            expect(String(error)).not.toContain(ssoKey)
        }
    })
})
