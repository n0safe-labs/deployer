import { describe, expect, it } from 'vitest'

import { manualRunnerConfigSchema } from '@/entities/service.schema'

/**
 * PROJ-046 / DEPLOY-054: the release command is persisted and executed verbatim,
 * so the write boundary is the only place to refuse one that cannot be a command.
 */
const accepts = (preDeployCommand: string): boolean =>
    manualRunnerConfigSchema.safeParse({
        strategy: 'recreate',
        networkMode: 'bridge',
        gracefulShutdownSeconds: 30,
        preDeployCommand,
    }).success

describe('release command safety', () => {
    it('accepts a real migration command, including a chain', () => {
        expect(accepts('bun run migrate')).toBe(true)
        expect(accepts('bun run migrate && bun run seed')).toBe(true)
    })

    it('refuses a blank command', () => {
        expect(accepts('')).toBe(false)
        expect(accepts('   ')).toBe(false)
    })

    it('refuses control characters that would corrupt the argv or a log line', () => {
        expect(accepts('bun\u0000run')).toBe(false)
        expect(accepts('bun\u001b[2J')).toBe(false)
    })

    it('refuses a command long enough to be a script', () => {
        expect(accepts('x'.repeat(4097))).toBe(false)
    })
})
