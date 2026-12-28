import { describe, expect, it } from 'vitest'

import {
    BUILD_OUTPUT_TAIL_LIMIT,
    BuildFailedError,
    PublicationError,
    boundedTail,
    failedTaskFromOutput,
    formatFatalError,
} from './errors'

describe('failedTaskFromOutput', () => {
    it('parses a Turbo ERROR line', () => {
        const output = [
            '@deployer/bff-contracts#build:types: src/x.ts(1,2): error TS1',
            ' ERROR  @deployer/bff-contracts#build:types: command exited (1)',
        ].join('\n')

        expect(failedTaskFromOutput(output)).toBe(
            '@deployer/bff-contracts#build:types'
        )
    })

    it('parses a Turbo Failed: summary line', () => {
        const output = [
            'Tasks:    1 successful, 2 total',
            'Failed:    @deployer/project-contracts#build:types',
        ].join('\n')

        expect(failedTaskFromOutput(output)).toBe(
            '@deployer/project-contracts#build:types'
        )
    })

    it('strips ANSI colour codes before matching', () => {
        const output =
            '\u001b[31mERROR\u001b[0m  \u001b[1m@deployer/a#build:types\u001b[0m: failed'

        expect(failedTaskFromOutput(output)).toBe('@deployer/a#build:types')
    })

    it('returns undefined when no failed task is present', () => {
        expect(failedTaskFromOutput('all good\n0 failures')).toBeUndefined()
    })
})

describe('boundedTail', () => {
    it('keeps the last characters and respects the limit', () => {
        expect(boundedTail('0123456789', 4)).toBe('6789')
        expect(boundedTail('short', 10)).toBe('short')
        expect(boundedTail('short', 0)).toBe('')
    })
})

describe('BuildFailedError', () => {
    it('is backward compatible without details', () => {
        const error = new BuildFailedError(['turbo', 'run', 'build'], 2)

        expect(error).toBeInstanceOf(Error)
        expect(error.name).toBe('BuildFailedError')
        expect(error.exitCode).toBe(2)
        expect(error.task).toBeUndefined()
        expect(error.stderrTail).toBeUndefined()
        expect(error.message).toContain(
            'Command failed with exit code 2: turbo run build'
        )
        expect(error.message).not.toContain('Failed task')
        expect(error.message).not.toContain('Output tail')
    })

    it('summarizes task, exit code, command and stderr tail', () => {
        const error = new BuildFailedError(
            ['run', 'build', '--filter=!./apps/**'],
            1,
            {
                task: '@deployer/bff-contracts#build:types',
                stderrTail:
                    'src/x.ts: error TS2307: Cannot find module\nFailed: @deployer/bff-contracts#build:types\n',
            }
        )

        expect(error.task).toBe('@deployer/bff-contracts#build:types')
        expect(error.message).toContain(
            'Command failed with exit code 1: run build --filter=!./apps/**'
        )
        expect(error.message).toContain(
            'Failed task: @deployer/bff-contracts#build:types'
        )
        expect(error.message).toContain('Output tail:\n')
        expect(error.message).toContain('error TS2307')
    })

    it('bounds a long stderr tail in both property and message', () => {
        const longTail = `START${'x'.repeat(BUILD_OUTPUT_TAIL_LIMIT * 2)}END`
        const error = new BuildFailedError(['run', 'build'], 1, {
            stderrTail: longTail,
        })

        expect(error.stderrTail).toBeDefined()
        expect(error.stderrTail?.length).toBeLessThanOrEqual(
            BUILD_OUTPUT_TAIL_LIMIT
        )
        expect(error.stderrTail?.startsWith('START')).toBe(false)
        expect(error.stderrTail?.endsWith('END')).toBe(true)
        expect(error.message).toContain('END')
        expect(error.message.length).toBeLessThan(BUILD_OUTPUT_TAIL_LIMIT + 500)
    })

    it('omits an empty/whitespace stderr tail', () => {
        const error = new BuildFailedError(['run', 'build'], 1, {
            task: '  ',
            stderrTail: '   \n',
        })

        expect(error.task).toBeUndefined()
        expect(error.stderrTail).toBeUndefined()
        expect(error.message).not.toContain('Output tail')
    })
})

describe('formatFatalError', () => {
    it('preserves a multi-line message/stack and ends with exactly one newline', () => {
        const error = new Error('first line\nsecond line')
        error.stack = 'Error: first line\nsecond line\n    at foo (bar.ts:1:1)\n\n'

        const formatted = formatFatalError(error)

        expect(formatted).toContain('first line\nsecond line')
        expect(formatted).toContain('at foo (bar.ts:1:1)')
        expect(formatted.endsWith('\n')).toBe(true)
        expect(formatted.endsWith('\n\n')).toBe(false)
        expect(formatted).toBe(
            'Error: first line\nsecond line\n    at foo (bar.ts:1:1)\n'
        )
    })

    it('includes BuildFailedError task and tail even when stack lacks them', () => {
        const error = new BuildFailedError(['run', 'build'], 3, {
            task: '@deployer/a#build:types',
            stderrTail: 'compiler error line\n',
        })
        error.stack = 'BuildFailedError: short stack'

        const formatted = formatFatalError(error)

        expect(formatted).toContain('@deployer/a#build:types')
        expect(formatted).toContain('compiler error line')
        expect(formatted.endsWith('\n')).toBe(true)
        expect(formatted.endsWith('\n\n')).toBe(false)
    })

    it('handles strings, objects and null without concatenation', () => {
        expect(formatFatalError('string failure')).toBe('string failure\n')
        expect(formatFatalError('string failure\n\n')).toBe('string failure\n')
        expect(formatFatalError({ reason: 'nope' })).toBe(
            '{"reason":"nope"}\n'
        )
        expect(formatFatalError(null)).toBe('null\n')
    })

    it('formats PublicationError cleanly', () => {
        const formatted = formatFatalError(
            new PublicationError(['@deployer/a', '@deployer/b'])
        )

        expect(formatted).toContain('Published output is incomplete')
        expect(formatted).toContain('@deployer/a, @deployer/b')
        expect(formatted.endsWith('\n')).toBe(true)
        expect(formatted.endsWith('\n\n')).toBe(false)
    })
})
