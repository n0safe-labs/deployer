import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * The generated delegation layer stays on the one handler form.
 *
 * `scripts/gen-bff-delegation.py` is the only writer of these files, and a template
 * regression is silent: `implement().handler()` compiles, boots, and simply stops the
 * requirement audit from seeing what a handler calls. This reads the output so the
 * mistake fails a test instead of an audit weeks later.
 */
const GENERATED = join(import.meta.dirname, 'generated')

const files = readdirSync(GENERATED).filter((name) =>
    name.endsWith('.delegation.ts')
)

describe('the generated delegation layer', () => {
    it('has every namespace', () => {
        expect(files.length).toBeGreaterThan(20)
    })

    it('uses `procedure().effect()` and yields the clients, never `implement().handler()`', () => {
        for (const file of files) {
            const source = readFileSync(join(GENERATED, file), 'utf8')
            expect(source, file).not.toContain('implement(')
            expect(source, file).not.toContain('.handler(')
            expect(source, file).toContain('procedure(')
            expect(source, file).toContain('yield* ServiceClients')
        }
    })

    it('still declares the whole surface', () => {
        const declared = files
            .map((file) => readFileSync(join(GENERATED, file), 'utf8'))
            .join('')
            .match(/@Implement\(/g)
        expect(declared?.length ?? 0).toBeGreaterThan(300)
    })
})
