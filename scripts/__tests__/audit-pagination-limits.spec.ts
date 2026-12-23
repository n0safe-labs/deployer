import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import {
    auditPaginationLimits,
    extractFieldExpression,
    KNOWN_UNBOUNDED,
    type PaginationAuditFile,
} from '../audit-pagination-limits'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const TEST_FILE =
    /(?:^|\/)(?:__tests__|__fixtures__)\/|\.(?:spec|test)\.[^./]+$/

const file = (path: string, content: string): PaginationAuditFile => ({
    file: path,
    content,
})

describe('extractFieldExpression', () => {
    it('stops at a top-level comma while keeping nested commas', () => {
        const source = `cursor: z.record(z.string(), z.unknown()).nullable().optional(),\nnext: z.string(),`
        const expression = extractFieldExpression(
            source,
            source.indexOf(':') + 1
        )

        expect(expression).toBe(
            'z.record(z.string(), z.unknown()).nullable().optional()'
        )
    })

    it('supports multiline chains until the closing brace', () => {
        const source = `cursor: z
            .string()
            .min(1)
            .max(100)
            .optional()
        }`
        const expression = extractFieldExpression(
            source,
            source.indexOf(':') + 1
        )

        expect(expression).toContain('.max(100)')
        expect(expression).not.toContain('}')
    })
})

describe('auditPaginationLimits', () => {
    it('counts bounded cursor and batchSize fields without findings', () => {
        const result = auditPaginationLimits(
            [
                file(
                    'packages/contracts/runtime/modules/example.ts',
                    `export const query = z.object({
                        cursor: z.string().min(1).max(200).optional(),
                        batchSize: z.number().int().min(1).max(100).default(20),
                    })`
                ),
            ],
            {}
        )

        expect(result.findings).toEqual([])
        expect(result.unexpected).toEqual([])
        expect(result.stale).toEqual([])
        expect(result.summary).toEqual({
            scannedFiles: 1,
            boundedFields: 2,
            unboundedFields: 0,
        })
    })

    it('records unbounded single-line and multiline fields as findings', () => {
        const result = auditPaginationLimits(
            [
                file(
                    'packages/contracts/runtime/modules/example.ts',
                    `export const query = z.object({
                        cursor: z.string().optional(),
                        batchSize: z
                            .number()
                            .int()
                            .optional(),
                    })`
                ),
            ],
            {}
        )

        expect(result.findings).toEqual([
            {
                file: 'packages/contracts/runtime/modules/example.ts',
                field: 'cursor',
                line: 2,
            },
            {
                file: 'packages/contracts/runtime/modules/example.ts',
                field: 'batchSize',
                line: 3,
            },
        ])
        expect(result.unexpected).toEqual(result.findings)
        expect(result.summary).toEqual({
            scannedFiles: 1,
            boundedFields: 0,
            unboundedFields: 2,
        })
    })

    it('ignores comments, declarations, and fields not named cursor or batchSize', () => {
        const result = auditPaginationLimits(
            [
                file(
                    'packages/contracts/runtime/modules/example.ts',
                    `// cursor: z.string().optional()
                    /* batchSize: z.number() */
                    const doc = 'cursor: z.string()'
                    let cursor: string | null = null
                    export const query = z.object({
                        nextCursor: z.string().optional(),
                        limit: z.number().max(10),
                    })`
                ),
            ],
            {}
        )

        expect(result.findings).toEqual([])
        expect(result.summary.unboundedFields).toBe(0)
    })

    it('detects generated shape.cursor assignments in the pagination builder', () => {
        const result = auditPaginationLimits(
            [
                file(
                    'packages/transport/orpc/src/operations/zod/utils/pagination.ts',
                    `const shape: Record<string, z.ZodType> = {}
                    if (config.includeCursor) {
                        shape.cursor = z.string().optional()
                    }`
                ),
            ],
            {}
        )

        expect(result.findings).toEqual([
            {
                file: 'packages/transport/orpc/src/operations/zod/utils/pagination.ts',
                field: 'cursor',
                line: 3,
            },
        ])
    })

    it('suppresses baseline entries and reports stale ones without failing', () => {
        const files = [
            file(
                'packages/contracts/runtime/modules/example.ts',
                `export const query = z.object({ cursor: z.string().optional() })`
            ),
        ]
        const baseline = {
            'packages/contracts/runtime/modules/example.ts#cursor':
                'known legacy cursor',
            'packages/contracts/runtime/modules/removed.ts#batchSize':
                'field was removed',
        }
        const result = auditPaginationLimits(files, baseline)

        expect(result.findings).toHaveLength(1)
        expect(result.unexpected).toEqual([])
        expect(result.stale).toEqual([
            'packages/contracts/runtime/modules/removed.ts#batchSize',
        ])
    })

    it('reports an unbounded field outside the baseline as unexpected', () => {
        const result = auditPaginationLimits(
            [
                file(
                    'packages/contracts/runtime/modules/example.ts',
                    `export const query = z.object({ batchSize: z.number().int() })`
                ),
            ],
            {
                'packages/contracts/runtime/modules/other.ts#cursor':
                    'different legacy field',
            }
        )

        expect(result.unexpected).toEqual([
            {
                file: 'packages/contracts/runtime/modules/example.ts',
                field: 'batchSize',
                line: 1,
            },
        ])
        expect(result.stale).toEqual([
            'packages/contracts/runtime/modules/other.ts#cursor',
        ])
    })

    it('passes the real repository with no unexpected findings or stale baseline entries', () => {
        const contractsDir = join(ROOT, 'packages/contracts')
        const files: PaginationAuditFile[] = []
        const walk = (dir: string): void => {
            for (const entry of readdirSync(dir, { withFileTypes: true })) {
                const path = join(dir, entry.name)
                if (entry.isDirectory()) walk(path)
                else if (
                    path.endsWith('.ts') &&
                    !path.endsWith('.d.ts') &&
                    !TEST_FILE.test(path)
                ) {
                    files.push({
                        file: relative(ROOT, path).split(sep).join('/'),
                        content: readFileSync(path, 'utf8'),
                    })
                }
            }
        }

        for (const entry of readdirSync(contractsDir, {
            withFileTypes: true,
        })) {
            if (!entry.isDirectory()) continue
            const modulesDir = join(contractsDir, entry.name, 'modules')
            try {
                if (statSync(modulesDir).isDirectory()) walk(modulesDir)
            } catch {
                // packages without a modules directory are out of scope
            }
        }

        const builderFile =
            'packages/transport/orpc/src/operations/zod/utils/pagination.ts'
        files.push({
            file: builderFile,
            content: readFileSync(join(ROOT, builderFile), 'utf8'),
        })

        const result = auditPaginationLimits(files, KNOWN_UNBOUNDED)
        const observed = new Set(
            result.findings.map((finding) => `${finding.file}#${finding.field}`)
        )

        expect(result.summary.scannedFiles).toBeGreaterThan(0)
        expect(result.findings.length).toBeGreaterThan(0)
        expect(result.unexpected).toEqual([])
        expect(result.stale).toEqual([])
        expect(
            Object.keys(KNOWN_UNBOUNDED).every((key) => observed.has(key))
        ).toBe(true)
    })
})
