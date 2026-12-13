import { describe, expect, it, vi } from 'vitest'

import {
    createBuildOutputLogSink,
    redactSecrets,
    scanBuildInputs,
} from './build-output.log'

// Built from parts so this file never contains a literal provider token.
const GITHUB = ['ghp_0123456789', 'abcdefghijklmnopqrstuvwxyz'].join('')
const AWS_ID = ['AKIAIOSFODNN7', 'EXAMPLE'].join('')

describe('build output log sink (DEPLOY-044)', () => {
    it('redacts known secret values but keeps short ones and ANSI codes', () => {
        expect(redactSecrets('token=super-secret', ['super-secret'])).toBe(
            'token=***'
        )
        expect(redactSecrets('\u001b[31mred\u001b[0m', ['red'])).toBe(
            '\u001b[31mred\u001b[0m'
        )
    })

    it('batches lines and flushes the remainder on demand', async () => {
        const write = vi.fn().mockResolvedValue(undefined)
        const sink = createBuildOutputLogSink({
            write,
            maxLines: 2,
            maxIntervalMs: 60_000,
        })

        sink.push('first')
        sink.push('second')
        sink.push('third')

        await sink.flush()

        expect(write).toHaveBeenCalledTimes(2)
        expect(write).toHaveBeenNthCalledWith(1, 'first\nsecond', 2)
        expect(write).toHaveBeenNthCalledWith(2, 'third', 1)
    })

    it('never rejects when the writer fails', async () => {
        const sink = createBuildOutputLogSink({
            write: vi.fn().mockRejectedValue(new Error('database down')),
            maxLines: 1,
        })

        sink.push('boom')

        await expect(sink.flush()).resolves.toBeUndefined()
    })

    it('caps the captured bytes and marks the truncation once (DEPLOY-055)', async () => {
        const write = vi.fn().mockResolvedValue(undefined)
        const sink = createBuildOutputLogSink({
            write,
            maxLines: 1,
            maxBytes: 100,
        })

        sink.push('a'.repeat(20))
        sink.push('b'.repeat(200))
        sink.push('never written')
        await sink.flush()

        const written = write.mock.calls.map(([message]) => message as string)
        expect(written).toHaveLength(2)
        expect(written[0]).toBe('a'.repeat(20))
        expect(written[1]).toContain('truncated')
    })

    it('stops writing after the cap instead of growing the table', async () => {
        const write = vi.fn().mockResolvedValue(undefined)
        const sink = createBuildOutputLogSink({
            write,
            maxLines: 1,
            maxBytes: 4,
        })

        sink.push('abcdef')
        sink.push('ghijkl')
        sink.push('mnopqr')
        await sink.flush()

        // 4 bytes cannot fit the marker either: the log ends where the budget ended.
        expect(write).not.toHaveBeenCalled()
    })

    it('redacts a credential SHAPE the caller did not know about', async () => {
        const write = vi.fn().mockResolvedValue(undefined)
        const sink = createBuildOutputLogSink({ write, maxLines: 1 })

        sink.push(`GITHUB_TOKEN=${GITHUB}`)
        await sink.flush()

        expect(write).toHaveBeenCalledWith(
            'GITHUB_TOKEN=[REDACTED:github-token]',
            1
        )
    })

    it('reports findings without the value, once per batch', async () => {
        const write = vi.fn().mockResolvedValue(undefined)
        const onSecretFindings = vi.fn()
        const sink = createBuildOutputLogSink({
            write,
            maxLines: 2,
            onSecretFindings,
        })

        sink.push(`first ${GITHUB}`)
        sink.push(`second ${GITHUB}`)
        await sink.flush()

        expect(onSecretFindings).toHaveBeenCalledTimes(1)
        const report = onSecretFindings.mock.calls[0]?.[0]
        expect(report?.redactedLines).toBe(2)
        expect(report?.findings).toHaveLength(1)
        expect(report?.findings[0]).toMatchObject({
            provider: 'github-token',
            preview: expect.any(String),
            fingerprint: expect.any(String),
        })
        expect(JSON.stringify(report)).not.toContain(GITHUB)
    })

    it('scans build args, custom commands and compose content', () => {
        const scan = scanBuildInputs({
            buildArgs: { GITHUB_TOKEN: GITHUB },
            customCommands: {
                buildCommand: `echo ${AWS_ID}`,
            },
            composeContent: `services:\n  api:\n    environment:\n      TOKEN: ${GITHUB}\n`,
        })

        expect(scan.redactedKeys).toContain('buildArg:GITHUB_TOKEN')
        expect(scan.redactedKeys).toContain('buildCommand')
        expect(scan.composeFileHit).toBe(true)
        expect(scan.findings.map((finding) => finding.provider)).toEqual(
            expect.arrayContaining(['github-token', 'aws-access-key-id'])
        )
    })
})
