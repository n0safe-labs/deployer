import { describe, expect, it } from 'vitest'

import { gitCredentialEnv, redactCredential } from './git-credential'

const basic = (header: string): string =>
    Buffer.from(header.split(' ').at(-1) ?? '', 'base64').toString('utf8')

describe('git credential environment', () => {
    it('keeps the GitHub default username when a credential does not name one', () => {
        const env = gitCredentialEnv({ kind: 'token', token: 'ghs-token' })
        expect(basic(env.GIT_CONFIG_VALUE_0 ?? '')).toBe(
            'x-access-token:ghs-token'
        )
    })

    it('uses the stored Gitea login (or its oauth2 fallback) as the Basic username', () => {
        const env = gitCredentialEnv({
            kind: 'token',
            token: 'gitea-token',
            username: 'acme',
        })
        expect(basic(env.GIT_CONFIG_VALUE_0 ?? '')).toBe('acme:gitea-token')
        expect(env.GIT_CONFIG_KEY_0).toBe('http.extraHeader')
        expect(env.GIT_CONFIG_COUNT).toBe('1')
    })

    it('redacts both the raw token and the encoded header from an error text', () => {
        const credential = {
            kind: 'token' as const,
            token: 'gitea-token',
            username: 'acme',
        }
        const header = gitCredentialEnv(credential).GIT_CONFIG_VALUE_0 ?? ''
        const text = `failed with ${credential.token} / ${header}`
        const redacted = redactCredential(text, credential)
        expect(redacted).not.toContain(credential.token)
        expect(redacted).not.toContain(header)
        expect(redacted).toContain('[REDACTED]')
    })
})
