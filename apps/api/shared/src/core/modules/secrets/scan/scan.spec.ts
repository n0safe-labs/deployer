import { describe, expect, it } from 'vitest'

import { buildLogSecretGuard } from './build-log-scan'
import {
    applySecretScanPolicy,
    containsSecret,
    redactSecrets,
    scanSecrets,
} from './scan'

// Built from parts on purpose: the test values are structurally valid but fake,
// and a scanner that sees a literal provider token in the repository would be
// right to flag this file. Concatenation keeps the fixtures out of that class
// without weakening what the patterns are asked to match.
const GITHUB = ['ghp_0123456789', 'abcdefghijklmnopqrstuvwxyz'].join('')
const AWS_ID = ['AKIAIOSFODNN7', 'EXAMPLE'].join('')
const SLACK = ['xoxb', '123456789012', 'abcdefghijklmnop'].join('-')
const STRIPE = ['sk', 'live', '0123456789abcdefghijklmnop'].join('_')
const GOOGLE = ['AIzaSyA1234567890', 'abcdefghijklmnopqrstuv'].join('')
const GITLAB = ['glpat', 'abcdefghij0123456789'].join('-')
const JWT = [
    'eyJhbGciOiJIUzI1NiJ9',
    'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
    'abcdefghijklmnopqrstuvwxyz',
].join('.')

describe('scanSecrets', () => {
    it('recognises provider credential prefixes', () => {
        expect(scanSecrets(GITHUB)[0]).toMatchObject({
            provider: 'github-token',
            confidence: 'high',
        })
        expect(scanSecrets(AWS_ID)[0]?.provider).toBe('aws-access-key-id')
        expect(scanSecrets(SLACK)[0]?.provider).toBe('slack-token')
        expect(scanSecrets(STRIPE)[0]?.provider).toBe('stripe-secret-key')
        expect(scanSecrets(GOOGLE)[0]?.provider).toBe('google-api-key')
        expect(scanSecrets(GITLAB)[0]?.provider).toBe('gitlab-token')
        expect(scanSecrets(JWT)[0]?.provider).toBe('jwt')
        expect(
            scanSecrets('-----BEGIN RSA PRIVATE KEY-----')[0]?.provider
        ).toBe('private-key')
    })

    it('finds a value inside an assignment and redacts only the value', () => {
        const line = `GITHUB_TOKEN=${GITHUB}`
        const findings = scanSecrets(line)
        expect(findings).toHaveLength(1)
        expect(findings[0]?.start).toBe(line.indexOf(GITHUB))
        const redacted = redactSecrets(line, findings)
        expect(redacted.text).toBe('GITHUB_TOKEN=[REDACTED:github-token]')
    })

    it('reports one finding when a token also matches the generic assignment rule', () => {
        const findings = scanSecrets(`API_TOKEN=${GITHUB}`)
        expect(findings).toHaveLength(1)
        expect(findings[0]?.provider).toBe('github-token')
    })

    it('does not flag placeholders, templates or benign configuration', () => {
        expect(containsSecret('GITHUB_TOKEN=your-token-here')).toBe(false)
        expect(containsSecret('API_KEY=${GITHUB_TOKEN}')).toBe(false)
        expect(containsSecret('PASSWORD=changeme')).toBe(false)
        expect(containsSecret('TOKEN=xxxxxxxxxxxxxxxxxxxxxxxx')).toBe(false)
        expect(containsSecret('NODE_ENV=production')).toBe(false)
        expect(containsSecret('PORT=3000')).toBe(false)
        expect(containsSecret('PUBLIC_URL=https://example.com/docs')).toBe(
            false
        )
        expect(containsSecret('LOG_LEVEL=debug')).toBe(false)
        // A secret-looking NAME with a low-entropy value is a label, not a credential.
        expect(containsSecret('API_TOKEN=abcdabcdabcdabcd')).toBe(false)
    })

    it('finds a contextual AWS secret and a generic high-entropy assignment', () => {
        expect(
            scanSecrets(
                'aws_secret_access_key=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'
            )[0]?.provider
        ).toBe('aws-secret-access-key')
        expect(
            scanSecrets(
                `CLIENT_SECRET=${['aB3dE7', 'gH1jK5mN9pQ2sT6v'].join('')}`
            )[0]?.provider
        ).toBe('generic-secret-assignment')
    })

    it('returns findings ordered by offset and never exposes the secret in preview', () => {
        const findings = scanSecrets(`${GITHUB} then ${SLACK}`)
        expect(findings.map((finding) => finding.provider)).toEqual([
            'github-token',
            'slack-token',
        ])
        for (const finding of findings) {
            expect(finding.preview.length).toBeLessThanOrEqual(6)
            expect(finding.preview).not.toContain('0123456789')
            expect(finding.fingerprint).toMatch(/^[0-9a-f]{16}$/u)
        }
    })
})

describe('applySecretScanPolicy', () => {
    it('blocks an unmarked credential under the block policy', () => {
        const outcome = applySecretScanPolicy(GITHUB, 'block')
        expect(outcome.blocked).toBe(true)
        expect(outcome.value).toBe(GITHUB)
        expect(outcome.findings).toHaveLength(1)
    })

    it('redacts under the redact policy', () => {
        const outcome = applySecretScanPolicy(`token ${GITHUB}`, 'redact')
        expect(outcome.blocked).toBe(false)
        expect(outcome.redacted).toBe(true)
        expect(outcome.value).toBe('token [REDACTED:github-token]')
    })

    it('leaves a clean value untouched', () => {
        const outcome = applySecretScanPolicy('postgres://db:5432/app', 'block')
        expect(outcome).toEqual({
            value: 'postgres://db:5432/app',
            findings: [],
            blocked: false,
            redacted: false,
        })
    })
})

describe('buildLogSecretGuard', () => {
    it('redacts a log line and its metadata strings', () => {
        const outcome = buildLogSecretGuard.scan({
            message: `pushing with ${GITHUB}`,
            metadata: {
                errorStack: `fatal: ${SLACK}`,
                exitCode: 1,
            },
        })
        expect(outcome.action).toBe('redact')
        expect(outcome.entry.message).toBe(
            'pushing with [REDACTED:github-token]'
        )
        expect(outcome.entry.metadata).toEqual({
            errorStack: 'fatal: [REDACTED:slack-token]',
            exitCode: 1,
        })
        expect(outcome.findings).toHaveLength(2)
    })

    it('reports block without leaving the secret in the returned entry', () => {
        const outcome = buildLogSecretGuard.scan(
            { message: `leaked ${STRIPE}` },
            'block'
        )
        expect(outcome.action).toBe('block')
        expect(outcome.entry.message).not.toContain(STRIPE)
    })

    it('allows a clean line and leaves the entry identity intact', () => {
        const entry = { message: 'Build finished in 12s', metadata: null }
        const outcome = buildLogSecretGuard.scan(entry)
        expect(outcome.action).toBe('allow')
        expect(outcome.entry).toBe(entry)
    })
})
