import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import {
    domainError,
    isDomainError,
    type ErrorKind,
} from '@n0safe-labs/effect-core'

import { mapDomainError } from '@deployer/effect-orpc'

/**
 * The contract side of the mapping (`STANDARD_DOMAIN_ORPC_CODE` in `@deployer/orpc-utils`), pinned here on purpose:
 * a test that imported the same table the mapper uses would agree with any drift. Every contract declares these
 * with `standardDomainErrorContracts`.
 */
const CONTRACT: Record<ErrorKind, { code: string; status: number }> = {
    not_found: { code: 'NOT_FOUND', status: 404 },
    validation: { code: 'BAD_REQUEST', status: 400 },
    conflict: { code: 'CONFLICT', status: 409 },
    unauthorized: { code: 'UNAUTHORIZED', status: 401 },
    forbidden: { code: 'FORBIDDEN', status: 403 },
    dependency_missing: { code: 'FAILED_DEPENDENCY', status: 424 },
    bad_gateway: { code: 'BAD_GATEWAY', status: 502 },
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const SKIP = new Set([
    'node_modules',
    'dist',
    '.turbo',
    'coverage',
    '.git',
    '.next',
    'vendor',
])

/** Production sources that can declare a domain error; spec fixtures are not shipped tags. */
function sources(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (
            SKIP.has(entry.name) ||
            entry.name.startsWith('dist.') ||
            entry.name.startsWith('.dist')
        )
            continue
        const path = join(dir, entry.name)
        if (entry.isDirectory()) sources(path, out)
        else if (
            entry.name.endsWith('.ts') &&
            !entry.name.includes('.spec.') &&
            !entry.name.includes('.test.')
        )
            out.push(path)
    }
    return out
}

/** `domainError('Tag', 'kind')`, including the multi-line form. */
const DECLARATION = /domainError\(\s*'([^']+)'\s*,\s*'([^']+)'\s*\)/g

type Declaration = {
    readonly file: string
    readonly tag: string
    readonly kind: string
}

const declarations: Declaration[] = []
const unparseable: string[] = []

for (const file of [
    ...sources(join(ROOT, 'apps')),
    ...sources(join(ROOT, 'packages')),
]) {
    const text = readFileSync(file, 'utf8')
    const calls = text.match(/domainError\s*\(/g)?.length ?? 0
    if (calls === 0) continue

    const found = [...text.matchAll(DECLARATION)].map((match) => ({
        file: relative(ROOT, file),
        tag: match[1]!,
        kind: match[2]!,
    }))
    declarations.push(...found)
    // A tag the scan cannot read is a tag the mapper cannot be proved against: fail rather than skip it.
    if (found.length !== calls) unparseable.push(relative(ROOT, file))
}

describe('domain error mapping', () => {
    it('reads every domainError declaration literally', () => {
        expect(unparseable).toEqual([])
        expect(declarations.length).toBeGreaterThan(0)
    })

    it('maps every domain _tag to a declared contract error', () => {
        const failures = declarations.flatMap(({ file, tag, kind }) => {
            if (!Object.hasOwn(CONTRACT, kind))
                return [`${file}: ${tag} declares unknown kind '${kind}'`]

            const expected = CONTRACT[kind as ErrorKind]
            const ErrorClass = domainError(tag, kind as ErrorKind)()
            const error = new ErrorClass({})

            // The mapper keys on `kind`; a shape it does not recognise is answered as a 500 defect.
            if (!isDomainError(error))
                return [`${file}: ${tag} is not a domain error`]

            const mapped = mapDomainError(error)
            const data = mapped.data as {
                readonly statusCode?: number
                readonly orpcCode?: string
            }
            const problems: string[] = []
            if (mapped.code !== expected.code)
                problems.push(
                    `${tag}: code ${mapped.code}, contract declares ${expected.code}`
                )
            if (data.orpcCode !== expected.code)
                problems.push(
                    `${tag}: payload orpcCode ${String(data.orpcCode)}`
                )
            if (data.statusCode !== expected.status)
                problems.push(
                    `${tag}: payload statusCode ${String(data.statusCode)}`
                )
            return problems.map((problem) => `${file}: ${problem}`)
        })

        expect(failures).toEqual([])
    })

    it('covers every kind, so a new kind cannot arrive without a contract error', () => {
        // `CONTRACT` is a `Record<ErrorKind, …>`: a missing kind is already a type error. This asserts the runtime
        // side of the same table, one row per kind.
        expect(Object.keys(CONTRACT).sort()).toEqual(
            [
                'bad_gateway',
                'conflict',
                'dependency_missing',
                'forbidden',
                'not_found',
                'unauthorized',
                'validation',
            ].sort()
        )
    })
})
