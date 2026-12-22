import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
    checkProtocolCoverage,
    type CoverageIssueCode,
} from '../../../../scripts/g05/protocol-coverage'

import { generateArtifacts } from './artifacts'
import { REQUIRED_VECTOR_CATEGORIES, RUNTIME_ERROR_CODES } from './constants'
import { loadVectors } from './runner'

export type DriftIssue = {
    readonly code:
        | 'missing-artifact'
        | 'artifact-drift'
        | 'unexpected-artifact'
        | 'invalid-openapi-path'
        | 'invalid-vector-schema'
        | 'missing-vector-category'
        | 'missing-error-code'
        | CoverageIssueCode
    readonly file?: string
    readonly message: string
}

export type DriftResult = {
    readonly ok: boolean
    readonly issues: readonly DriftIssue[]
}

export const DEFAULT_REPO_ROOT = fileURLToPath(
    new URL('../../../../', import.meta.url)
)

function firstDifference(
    expected: string,
    actual: string
): { line: number; expectedLine: string; actualLine: string } {
    const expectedLines = expected.split('\n')
    const actualLines = actual.split('\n')
    const max = Math.max(expectedLines.length, actualLines.length)
    for (let index = 0; index < max; index += 1) {
        const expectedLine = expectedLines[index]
        const actualLine = actualLines[index]
        if (expectedLine !== actualLine) {
            return {
                line: index + 1,
                expectedLine: expectedLine ?? '<missing>',
                actualLine: actualLine ?? '<missing>',
            }
        }
    }
    return { line: max, expectedLine: '', actualLine: '' }
}

function collectErrorCodes(value: unknown, found: Set<string>): void {
    if (Array.isArray(value)) {
        for (const item of value) collectErrorCodes(item, found)
        return
    }
    if (typeof value !== 'object' || value === null) return
    for (const [key, child] of Object.entries(
        value as Record<string, unknown>
    )) {
        if (
            key === 'code' &&
            typeof child === 'string' &&
            (RUNTIME_ERROR_CODES as string[]).includes(child)
        ) {
            found.add(child)
        } else {
            collectErrorCodes(child, found)
        }
    }
}

/** Verify checked-in protocol artifacts and vector coverage against source. */
export async function checkDrift(
    rootDir: string = DEFAULT_REPO_ROOT
): Promise<DriftResult> {
    const issues: DriftIssue[] = []
    const { files } = await generateArtifacts()

    for (const [relativePath, expected] of [...files.entries()].sort(
        ([a], [b]) => a.localeCompare(b)
    )) {
        let actual: string
        try {
            actual = readFileSync(join(rootDir, relativePath), 'utf8')
        } catch {
            issues.push({
                code: 'missing-artifact',
                file: relativePath,
                message: `${relativePath} is missing; run scripts/generate.ts`,
            })
            continue
        }
        if (actual !== expected) {
            const difference = firstDifference(expected, actual)
            issues.push({
                code: 'artifact-drift',
                file: relativePath,
                message: `${relativePath} differs at line ${String(difference.line)}: expected ${JSON.stringify(difference.expectedLine)}, got ${JSON.stringify(difference.actualLine)}`,
            })
        }
    }

    const schemaDir = join(rootDir, 'protocol/schema')
    try {
        const expectedSchemaFiles = new Set(
            [...files.keys()]
                .filter((path) => path.startsWith('protocol/schema/'))
                .map((path) => path.slice('protocol/schema/'.length))
        )
        for (const entry of readdirSync(schemaDir)) {
            if (!entry.endsWith('.json')) continue
            if (!expectedSchemaFiles.has(entry)) {
                issues.push({
                    code: 'unexpected-artifact',
                    file: `protocol/schema/${entry}`,
                    message: `protocol/schema/${entry} is not generated; remove it or update the generator`,
                })
            }
        }
    } catch {
        // Missing schema directory is already reported as missing artifacts.
    }

    const openapiText = files.get('protocol/openapi.json')
    if (openapiText !== undefined) {
        try {
            const openapi = JSON.parse(openapiText) as {
                paths?: Record<string, unknown>
            }
            for (const path of Object.keys(openapi.paths ?? {})) {
                if (!path.startsWith('/api/v1/')) {
                    issues.push({
                        code: 'invalid-openapi-path',
                        file: 'protocol/openapi.json',
                        message: `OpenAPI path ${path} does not start with /api/v1/`,
                    })
                }
            }
        } catch {
            issues.push({
                code: 'invalid-openapi-path',
                file: 'protocol/openapi.json',
                message: 'Generated OpenAPI document is not valid JSON',
            })
        }
    }

    const vectorsDir = join(rootDir, 'protocol/vectors')
    const loaded = loadVectors(vectorsDir)
    if (!loaded.ok) {
        issues.push({
            code: 'invalid-vector-schema',
            message: loaded.reason.message,
        })
        for (const category of REQUIRED_VECTOR_CATEGORIES) {
            issues.push({
                code: 'missing-vector-category',
                message: `No conformance vector covers required category ${category}`,
            })
        }
        for (const code of RUNTIME_ERROR_CODES) {
            issues.push({
                code: 'missing-error-code',
                message: `No conformance vector expects taxonomy code ${code}`,
            })
        }
    } else {
        const categories = new Set(
            loaded.vectors.map((entry) => entry.vector.category)
        )
        for (const category of REQUIRED_VECTOR_CATEGORIES) {
            if (!categories.has(category)) {
                issues.push({
                    code: 'missing-vector-category',
                    message: `No conformance vector covers required category ${category}`,
                })
            }
        }
        const codes = new Set<string>()
        for (const entry of loaded.vectors) {
            collectErrorCodes(entry.vector.expect, codes)
        }
        for (const code of RUNTIME_ERROR_CODES) {
            if (!codes.has(code)) {
                issues.push({
                    code: 'missing-error-code',
                    message: `No conformance vector expects taxonomy code ${code}`,
                })
            }
        }
    }

    const coverage = await checkProtocolCoverage({ rootDir })
    for (const issue of coverage.issues) {
        issues.push({
            code: issue.code,
            message: issue.message,
        })
    }

    return { ok: issues.length === 0, issues }
}

export function formatDriftIssues(issues: readonly DriftIssue[]): string {
    return issues.map((issue) => `- ${issue.code}: ${issue.message}`).join('\n')
}
