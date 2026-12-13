import { describe, expect, it } from 'vitest'
import z from 'zod/v4'

import {
    formatDeclarativeDiagnostic,
    fromConfigIssues,
    fromZodError,
} from './diagnostics'

describe('declarative diagnostics', () => {
    it('maps parser issues to config_invalid diagnostics', () => {
        expect(
            fromConfigIssues([
                {
                    path: 'projects[0].name',
                    message: 'Required',
                    line: 3,
                    column: 5,
                },
            ])
        ).toEqual([
            {
                path: 'projects[0].name',
                code: 'config_invalid',
                message: 'Required',
                severity: 'error',
            },
        ])
    })

    it('keeps the Zod issue code and formatted path', () => {
        const parsed = z
            .object({
                services: z.array(z.object({ name: z.string() }).strict()),
            })
            .safeParse({ services: [{ name: 1, typo: true }] })
        if (parsed.success) throw new Error('expected a validation error')

        const diagnostics = fromZodError(parsed.error)
        expect(diagnostics.map((diagnostic) => diagnostic.path)).toContain(
            'services[0].name'
        )
        expect(diagnostics.map((diagnostic) => diagnostic.code)).toContain(
            'invalid_type'
        )
        expect(diagnostics.map((diagnostic) => diagnostic.code)).toContain(
            'unrecognized_keys'
        )
        expect(
            diagnostics.every((diagnostic) => diagnostic.severity === 'error')
        ).toBe(true)
    })

    it('uses custom for a refine failure', () => {
        const parsed = z
            .object({
                name: z.string().refine(() => false, 'not allowed'),
            })
            .safeParse({ name: 'x' })
        if (parsed.success) throw new Error('expected a validation error')
        expect(fromZodError(parsed.error)[0]?.code).toBe('custom')
    })

    it('formats one line with path, message and code', () => {
        expect(
            formatDeclarativeDiagnostic({
                path: '$',
                code: 'yaml_syntax',
                message: 'unexpected end of the stream',
                severity: 'error',
            })
        ).toBe('$: unexpected end of the stream [yaml_syntax]')
    })
})
