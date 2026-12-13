import { Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    GitProviderSignatureService,
    verifyProviderSignature,
} from './git-provider-signature.service'

/**
 * Known vectors: `HMAC-SHA256('{"action":"opened","number":7}', 's3cret')`.
 * The same body is signed for GitHub/Bitbucket/Gitea so a mistake in one
 * scheme cannot hide behind another.
 */
const BODY = '{"action":"opened","number":7}'
const SECRET = 's3cret'
const DIGEST =
    '0ad8f87e301138e7bd6edde7f884c145bf25290b6c7bf8aca0b09878feea5923'

describe('verifyProviderSignature', () => {
    it('verifies a GitHub delivery signed over the raw body', () => {
        expect(
            verifyProviderSignature({
                provider: 'github',
                headers: { 'x-hub-signature-256': `sha256=${DIGEST}` },
                rawBody: BODY,
                secret: SECRET,
            })
        ).toBe(true)
    })

    it('refuses a GitHub delivery signed with another secret', () => {
        expect(
            verifyProviderSignature({
                provider: 'github',
                headers: { 'x-hub-signature-256': `sha256=${DIGEST}` },
                rawBody: BODY,
                secret: 'not-the-secret',
            })
        ).toBe(false)
    })

    it('refuses a GitHub delivery with no signature header', () => {
        expect(
            verifyProviderSignature({
                provider: 'github',
                headers: {},
                rawBody: BODY,
                secret: SECRET,
            })
        ).toBe(false)
    })

    it('refuses when the raw body is unavailable', () => {
        expect(
            verifyProviderSignature({
                provider: 'github',
                headers: { 'x-hub-signature-256': `sha256=${DIGEST}` },
                rawBody: undefined,
                secret: SECRET,
            })
        ).toBe(false)
    })

    it('verifies a GitLab delivery with its token header', () => {
        expect(
            verifyProviderSignature({
                provider: 'gitlab',
                headers: { 'x-gitlab-token': SECRET },
                rawBody: BODY,
                secret: SECRET,
            })
        ).toBe(true)
        expect(
            verifyProviderSignature({
                provider: 'gitlab',
                headers: { 'x-gitlab-token': 'wrong' },
                rawBody: BODY,
                secret: SECRET,
            })
        ).toBe(false)
    })

    it('verifies a Bitbucket delivery with x-hub-signature', () => {
        expect(
            verifyProviderSignature({
                provider: 'bitbucket',
                headers: { 'x-hub-signature': `sha256=${DIGEST}` },
                rawBody: BODY,
                secret: SECRET,
            })
        ).toBe(true)
        expect(
            verifyProviderSignature({
                provider: 'bitbucket',
                headers: { 'x-hub-signature': `sha256=${DIGEST}` },
                rawBody: BODY,
                secret: 'wrong',
            })
        ).toBe(false)
    })

    it('verifies Gitea with a bare hex digest or a prefixed one', () => {
        expect(
            verifyProviderSignature({
                provider: 'gitea',
                headers: { 'x-gitea-signature': DIGEST },
                rawBody: BODY,
                secret: SECRET,
            })
        ).toBe(true)
        expect(
            verifyProviderSignature({
                provider: 'gitea',
                headers: { 'x-hub-signature-256': `sha256=${DIGEST}` },
                rawBody: BODY,
                secret: SECRET,
            })
        ).toBe(true)
        expect(
            verifyProviderSignature({
                provider: 'gitea',
                headers: { 'x-gitea-signature': DIGEST },
                rawBody: BODY,
                secret: 'wrong',
            })
        ).toBe(false)
    })

    it('fails closed for an unknown provider or an empty secret', () => {
        expect(
            verifyProviderSignature({
                provider: 'sourcehut',
                headers: { 'x-hub-signature-256': `sha256=${DIGEST}` },
                rawBody: BODY,
                secret: SECRET,
            })
        ).toBe(false)
        expect(
            verifyProviderSignature({
                provider: 'github',
                headers: { 'x-hub-signature-256': `sha256=${DIGEST}` },
                rawBody: BODY,
                secret: '',
            })
        ).toBe(false)
    })
})

describe('GitProviderSignatureService', () => {
    const candidates = [
        {
            id: 'c1',
            name: 'wrong',
            provider: 'github',
            baseUrl: 'https://api.github.com',
            accountLogin: 'acme',
            webhookSecret: 'wrong',
        },
        {
            id: 'c2',
            name: 'right',
            provider: 'github',
            baseUrl: 'https://api.github.com',
            accountLogin: 'acme',
            webhookSecret: SECRET,
        },
    ]

    it('answers the candidate whose secret verifies', async () => {
        const service = new GitProviderSignatureService.live()
        const matched = await Effect.runPromise(
            service.verify({
                provider: 'github',
                headers: { 'x-hub-signature-256': `sha256=${DIGEST}` },
                rawBody: BODY,
                candidates,
            })
        )
        expect(matched.id).toBe('c2')
    })

    it('fails closed when no candidate verifies', async () => {
        const service = new GitProviderSignatureService.live()
        const exit = await Effect.runPromiseExit(
            service.verify({
                provider: 'github',
                headers: { 'x-hub-signature-256': 'sha256=deadbeef' },
                rawBody: BODY,
                candidates,
            })
        )
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            const failure = exit.cause
            expect(JSON.stringify(failure).includes('FleetUnauthorized')).toBe(
                true
            )
            expect(failure.toString()).not.toContain('s3cret')
        }
    })

    it('skips candidates without a secret', async () => {
        const service = new GitProviderSignatureService.live()
        const exit = await Effect.runPromiseExit(
            service.verify({
                provider: 'github',
                headers: { 'x-hub-signature-256': `sha256=${DIGEST}` },
                rawBody: BODY,
                candidates: [
                    {
                        id: 'c2',
                        name: 'right',
                        provider: 'github',
                        baseUrl: 'https://api.github.com',
                        accountLogin: 'acme',
                        webhookSecret: null,
                    },
                ],
            })
        )
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            expect(JSON.stringify(exit.cause)).not.toContain(SECRET)
        }
    })
})
