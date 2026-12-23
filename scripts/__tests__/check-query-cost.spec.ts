import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import {
    evaluateQueryCost,
    KNOWN_UNBOUNDED_LIMITS,
    MAX_QUERY_PAGE_LIMIT,
    parseInlineLimitFields,
    parsePaginationConfigs,
    type ContractFile,
    type QueryCostViolation,
    type RepositorySource,
} from '../check-query-cost'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const TEST_FILE =
    /(?:^|\/)(?:__tests__|__fixtures__)\/|\.(?:spec|test)\.[^./]+$/

const VALID_BUILDER = `export const PAGINATION_MAX_LIMIT = 100

function validateLimit(value: number, field = 'limit'): number {
    if (!Number.isSafeInteger(value) || value < 1) {
        throw new Error(\`Invalid pagination \${field}\`)
    }
    return Math.min(value, PAGINATION_MAX_LIMIT)
}
`

const MANAGED_DATABASE_REPO = {
    file: 'apps/api/tier/runtime/src/modules/database/repositories/managed-database.repository.ts',
    content:
        'list(input) { return builder.pagination({ limit: input.limit }) }',
}

const DEPLOYMENT_REPO = {
    file: 'apps/api/tier/runtime/src/modules/deployment/repositories/deployment.repository.ts',
    content:
        'async findStreamMany(input) { return builder.pagination({ limit: input?.limit ?? 20 }) }',
}

const VALID_REPOS: readonly RepositorySource[] = [
    MANAGED_DATABASE_REPO,
    DEPLOYMENT_REPO,
]

const file = (path: string, content: string): ContractFile => ({
    file: path,
    content,
})

function evaluateFiles(
    files: readonly ContractFile[],
    overrides: {
        builderSource?: string
        repoSources?: readonly RepositorySource[]
    } = {}
): readonly QueryCostViolation[] {
    return evaluateQueryCost({
        files,
        builderSource: overrides.builderSource ?? VALID_BUILDER,
        repoSources: overrides.repoSources ?? VALID_REPOS,
    })
}

const codes = (violations: readonly QueryCostViolation[]): readonly string[] =>
    violations.map((violation) => violation.code)

describe('parsePaginationConfigs', () => {
    it('extracts numeric defaultLimit, maxLimit, and minLimit', () => {
        const configs = parsePaginationConfigs(`
export const contract = ops
    .list()
    .withPagination({
        defaultLimit: 20,
        maxLimit: 100,
        minLimit: 1,
        includeOffset: true,
    } as const)
`)

        expect(configs).toHaveLength(1)
        expect(configs[0]).toMatchObject({
            defaultLimit: 20,
            maxLimit: 100,
            minLimit: 1,
            present: ['defaultLimit', 'maxLimit', 'minLimit'],
        })
    })
})

describe('parseInlineLimitFields', () => {
    it('extracts single-line and multiline zod limit expressions', () => {
        const fields = parseInlineLimitFields(`
export const schema = z.object({
    limit: z.number().int().min(1).max(100).default(20),
    other: z.object({
        limit: z
            .coerce
            .number()
            .int()
            .max(500)
            .default(100),
    }),
    fallback: z.object({}).default({ limit: 20 }),
})
`)

        expect(fields).toHaveLength(2)
        expect(fields[0]?.expression).toContain('.max(100)')
        expect(fields[1]?.expression).toContain('.max(500)')
    })
})

describe('evaluateQueryCost pagination configs', () => {
    it('accepts a valid pagination config', () => {
        const violations = evaluateFiles([
            file(
                'packages/contracts/runtime/modules/deployment/list.ts',
                `.withPagination({ defaultLimit: 20, maxLimit: 100, minLimit: 1 })`
            ),
        ])

        expect(violations).toEqual([])
    })

    it('flags a missing maxLimit', () => {
        const violations = evaluateFiles([
            file(
                'packages/contracts/runtime/modules/deployment/list.ts',
                `.withPagination({ defaultLimit: 20 })`
            ),
        ])

        expect(codes(violations)).toContain('PAGINATION_MAX_LIMIT_MISSING')
    })

    it('flags maxLimit above the guard ceiling', () => {
        const violations = evaluateFiles([
            file(
                'packages/contracts/runtime/modules/database/index.ts',
                `.withPagination({ defaultLimit: 20, maxLimit: 501 })`
            ),
        ])

        expect(codes(violations)).toContain('PAGINATION_MAX_LIMIT_INVALID')
        expect(MAX_QUERY_PAGE_LIMIT).toBe(500)
    })

    it('flags defaultLimit greater than maxLimit', () => {
        const violations = evaluateFiles([
            file(
                'packages/contracts/runtime/modules/database/index.ts',
                `.withPagination({ defaultLimit: 200, maxLimit: 100 })`
            ),
        ])

        expect(codes(violations)).toContain('PAGINATION_DEFAULT_LIMIT_INVALID')
    })

    it('flags minLimit greater than maxLimit', () => {
        const violations = evaluateFiles([
            file(
                'packages/contracts/runtime/modules/database/index.ts',
                `.withPagination({ defaultLimit: 20, maxLimit: 100, minLimit: 101 })`
            ),
        ])

        expect(codes(violations)).toContain('PAGINATION_MIN_LIMIT_INVALID')
    })
})

describe('evaluateQueryCost inline limits', () => {
    it('accepts a bounded single-line inline limit', () => {
        const violations = evaluateFiles([
            file(
                'packages/contracts/runtime/modules/database/index.ts',
                `const query = z.object({ limit: z.number().int().min(1).max(100).default(20) })`
            ),
        ])

        expect(violations).toEqual([])
    })

    it('accepts a bounded multiline inline limit', () => {
        const violations = evaluateFiles([
            file(
                'packages/contracts/runtime/modules/deployment/crud.ts',
                `const query = z.object({
                    limit: z
                        .coerce
                        .number()
                        .int()
                        .min(1)
                        .max(500)
                        .default(100),
                    offset: z.coerce.number().int().min(0).default(0),
                })`
            ),
        ])

        expect(violations).toEqual([])
    })

    it('flags an unbounded inline limit', () => {
        const violations = evaluateFiles([
            file(
                'packages/contracts/runtime/modules/deployment/crud.ts',
                `const query = z.object({ limit: z.number().int().positive() })`
            ),
        ])

        expect(codes(violations)).toContain('INLINE_LIMIT_MAX_MISSING')
    })

    it('flags an inline max above the ceiling and a default above max', () => {
        const violations = evaluateFiles([
            file(
                'packages/contracts/runtime/modules/database/index.ts',
                `const query = z.object({ limit: z.number().int().max(1000).default(1200) })`
            ),
        ])

        expect(codes(violations)).toContain('INLINE_LIMIT_MAX_INVALID')
        expect(codes(violations)).toContain('INLINE_LIMIT_DEFAULT_INVALID')
    })

    it('passes the allowlisted legacy queue response field only at its known path', () => {
        const queueFile = file(
            'packages/contracts/runtime/modules/deployment/queue.ts',
            `const queue = z.object({ projects: z.array(z.object({ limit: z.number().int().positive() })) })`
        )
        const sameContentElsewhere = file(
            'packages/contracts/runtime/modules/deployment/other.ts',
            `const queue = z.object({ projects: z.array(z.object({ limit: z.number().int().positive() })) })`
        )

        expect(evaluateFiles([queueFile])).toEqual([])
        expect(Object.keys(KNOWN_UNBOUNDED_LIMITS)).toContain(
            'packages/contracts/runtime/modules/deployment/queue.ts#limit'
        )
        expect(codes(evaluateFiles([sameContentElsewhere]))).toContain(
            'INLINE_LIMIT_MAX_MISSING'
        )
    })
})

describe('evaluateQueryCost shared builder and repositories', () => {
    it('fails when the builder clamp is missing', () => {
        const violations = evaluateFiles(
            [
                file(
                    'packages/contracts/runtime/modules/deployment/list.ts',
                    `.withPagination({ defaultLimit: 20, maxLimit: 100 })`
                ),
            ],
            {
                builderSource: VALID_BUILDER.replace(
                    'return Math.min(value, PAGINATION_MAX_LIMIT)',
                    'return value'
                ),
            }
        )

        expect(codes(violations)).toContain('BUILDER_CLAMP_MISSING')
    })

    it('treats missing sources as violations, never healthy', () => {
        const violations = evaluateQueryCost({
            files: [],
            builderSource: null,
            repoSources: [],
        })

        expect(codes(violations)).toContain('CONTRACT_FILES_MISSING')
        expect(codes(violations)).toContain('BUILDER_SOURCE_MISSING')
        expect(codes(violations)).toContain('REPOSITORY_SOURCE_MISSING')
    })

    it('fails when a paginated repository stops calling .pagination(', () => {
        const violations = evaluateFiles(
            [
                file(
                    'packages/contracts/runtime/modules/deployment/list.ts',
                    `.withPagination({ defaultLimit: 20, maxLimit: 100 })`
                ),
            ],
            {
                repoSources: [
                    MANAGED_DATABASE_REPO,
                    {
                        file: DEPLOYMENT_REPO.file,
                        content:
                            'async findStreamMany(input) { return db.select().from(streams) }',
                    },
                ],
            }
        )

        expect(codes(violations)).toContain('REPOSITORY_PAGINATION_MISSING')
    })

    it('passes against the real contract, builder, and repository files', () => {
        const contractDirs = [
            'packages/contracts/runtime/modules/database',
            'packages/contracts/runtime/modules/deployment',
        ]
        const files: ContractFile[] = []
        const walk = (dir: string): void => {
            for (const entry of readdirSync(dir, { withFileTypes: true })) {
                const path = join(dir, entry.name)
                if (entry.isDirectory()) walk(path)
                else if (path.endsWith('.ts') && !TEST_FILE.test(path)) {
                    files.push({
                        file: relative(ROOT, path).split(sep).join('/'),
                        content: readFileSync(path, 'utf8'),
                    })
                }
            }
        }
        for (const dir of contractDirs) walk(join(ROOT, dir))

        const builderPath = join(
            ROOT,
            'apps/api/shared/src/core/utils/drizzle-filter/drizzle-filter.utils.ts'
        )
        const repoSources = [
            'apps/api/tier/runtime/src/modules/database/repositories/managed-database.repository.ts',
            'apps/api/tier/runtime/src/modules/deployment/repositories/deployment.repository.ts',
        ].map((repoFile) => ({
            file: repoFile,
            content: readFileSync(join(ROOT, repoFile), 'utf8'),
        }))

        expect(files.length).toBeGreaterThan(0)
        expect(statSync(builderPath).isFile()).toBe(true)
        expect(
            evaluateQueryCost({
                files,
                builderSource: readFileSync(builderPath, 'utf8'),
                repoSources,
            })
        ).toEqual([])
    })
})
