import { EXTENSION_PROTOCOL } from './kinds'

import type { ExtensionManifest } from './manifest'

export { EXTENSION_PROTOCOL } from './kinds'

export type CompatibilityResult =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly reason: 'incompatible-platform' | 'incompatible-protocol'
      }

type ParsedSemver = {
    readonly major: number
    readonly minor: number
    readonly patch: number
    readonly prerelease: readonly (string | number)[]
}

const SEMVER_PATTERN =
    /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

function parseSemver(input: string): ParsedSemver | null {
    const match = SEMVER_PATTERN.exec(input.trim())
    if (match === null) return null
    const major = Number(match[1])
    const minor = Number(match[2])
    const patch = Number(match[3])
    if (
        !Number.isSafeInteger(major) ||
        !Number.isSafeInteger(minor) ||
        !Number.isSafeInteger(patch)
    ) {
        return null
    }
    const prerelease = (match[4] ?? '')
        .split('.')
        .filter((part) => part.length > 0)
        .map((part) => (/^\d+$/.test(part) ? Number(part) : part))
    return { major, minor, patch, prerelease }
}

function comparePrerelease(
    a: readonly (string | number)[],
    b: readonly (string | number)[]
): -1 | 0 | 1 {
    if (a.length === 0 && b.length === 0) return 0
    if (a.length === 0) return 1
    if (b.length === 0) return -1
    const length = Math.max(a.length, b.length)
    for (let index = 0; index < length; index++) {
        const left = a[index]
        const right = b[index]
        if (left === undefined && right === undefined) return 0
        if (left === undefined) return -1
        if (right === undefined) return 1
        if (left === right) continue
        if (typeof left === 'number' && typeof right === 'number') {
            return left < right ? -1 : 1
        }
        if (typeof left === 'number') return -1
        if (typeof right === 'number') return 1
        return left < right ? -1 : 1
    }
    return 0
}

function compareParsed(a: ParsedSemver, b: ParsedSemver): -1 | 0 | 1 {
    if (a.major !== b.major) return a.major < b.major ? -1 : 1
    if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1
    if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1
    return comparePrerelease(a.prerelease, b.prerelease)
}

/**
 * Semver precedence comparison. Invalid versions throw; `semverSatisfies` catches this and
 * returns false so compatibility gates fail closed.
 */
export function semverCompare(a: string, b: string): -1 | 0 | 1 {
    const left = parseSemver(a)
    const right = parseSemver(b)
    if (left === null || right === null) {
        throw new TypeError(`Invalid semver: ${left === null ? a : b}`)
    }
    return compareParsed(left, right)
}

type ComparatorOperator = '=' | '>' | '>=' | '<' | '<=' | '^' | '~'

type Comparator = {
    readonly operator: ComparatorOperator
    readonly version: ParsedSemver
    readonly rawVersion: string
}

const COMPARATOR_OPERATORS: readonly ComparatorOperator[] = [
    '>=',
    '<=',
    '>',
    '<',
    '=',
    '^',
    '~',
]

function isComparatorOperator(value: string): value is ComparatorOperator {
    return (COMPARATOR_OPERATORS as readonly string[]).includes(value)
}

function parseComparators(range: string): readonly Comparator[] | null {
    const normalized = range.replace(/,/g, ' ').trim()
    if (normalized.length === 0) return null
    const tokens = normalized.split(/\s+/)
    const comparators: Comparator[] = []
    let index = 0
    while (index < tokens.length) {
        let operator: ComparatorOperator
        let token = tokens[index] ?? ''
        index++
        if (isComparatorOperator(token) && index < tokens.length) {
            operator = token
            token = tokens[index] ?? ''
            index++
        } else {
            const match = /^(>=|<=|>|<|=|\^|~)?(.*)$/.exec(token)
            if (match === null) return null
            operator = isComparatorOperator(match[1] ?? '')
                ? (match[1] as ComparatorOperator)
                : '='
            token = match[2] ?? ''
        }
        const parsed = parseSemver(token)
        if (parsed === null) return null
        comparators.push({ operator, version: parsed, rawVersion: token })
    }
    return comparators.length > 0 ? comparators : null
}

function caretUpperBound(version: ParsedSemver): ParsedSemver {
    if (version.major > 0) {
        return { major: version.major + 1, minor: 0, patch: 0, prerelease: [] }
    }
    if (version.minor > 0) {
        return { major: 0, minor: version.minor + 1, patch: 0, prerelease: [] }
    }
    return { major: 0, minor: 0, patch: version.patch + 1, prerelease: [] }
}

function tildeUpperBound(version: ParsedSemver): ParsedSemver {
    return {
        major: version.major,
        minor: version.minor + 1,
        patch: 0,
        prerelease: [],
    }
}

function matchesComparator(
    version: ParsedSemver,
    comparator: Comparator
): boolean {
    const order = compareParsed(version, comparator.version)
    switch (comparator.operator) {
        case '=':
            return order === 0
        case '>':
            return order > 0
        case '>=':
            return order >= 0
        case '<':
            return order < 0
        case '<=':
            return order <= 0
        case '^':
            return (
                order >= 0 &&
                compareParsed(version, caretUpperBound(comparator.version)) < 0
            )
        case '~':
            return (
                order >= 0 &&
                compareParsed(version, tildeUpperBound(comparator.version)) < 0
            )
    }
}

function satisfiesComparatorSet(
    version: ParsedSemver,
    comparators: readonly Comparator[]
): boolean {
    if (!comparators.every((item) => matchesComparator(version, item))) {
        return false
    }
    if (version.prerelease.length === 0) return true
    return comparators.some(
        (item) =>
            item.version.prerelease.length > 0 &&
            item.version.major === version.major &&
            item.version.minor === version.minor &&
            item.version.patch === version.patch
    )
}

function satisfiesClause(version: ParsedSemver, clause: string): boolean {
    const trimmed = clause.trim()
    if (trimmed.length === 0) return false

    const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(trimmed)
    if (hyphen !== null) {
        const lower = parseSemver(hyphen[1] ?? '')
        const upper = parseSemver(hyphen[2] ?? '')
        if (lower === null || upper === null) return false
        if (
            compareParsed(version, lower) < 0 ||
            compareParsed(version, upper) > 0
        ) {
            return false
        }
        if (version.prerelease.length === 0) return true
        return [lower, upper].some(
            (bound) =>
                bound.prerelease.length > 0 &&
                bound.major === version.major &&
                bound.minor === version.minor &&
                bound.patch === version.patch
        )
    }

    const comparators = parseComparators(trimmed)
    if (comparators === null) return false
    return satisfiesComparatorSet(version, comparators)
}

/**
 * Pure semver range check. Supports `^X.Y.Z`, `~X.Y.Z`, `>=`, `>`, `<=`, `<`, exact versions,
 * `A - B` inclusive ranges, comma/space intersections and `||` unions. Invalid input is false.
 */
export function semverSatisfies(version: string, range: string): boolean {
    const parsed = parseSemver(version)
    if (parsed === null) return false
    const trimmed = range.trim()
    if (trimmed.length === 0) return false
    return trimmed.split('||').some((clause) => satisfiesClause(parsed, clause))
}

/**
 * Three independent gates: platform semver range, extension protocol major, and manifest
 * version (enforced by the schema). Platform is checked first per doc 23 §5.3.
 */
export function checkCompatible(
    manifest: Pick<ExtensionManifest, 'engines'>,
    platformVersion: string
): CompatibilityResult {
    if (!semverSatisfies(platformVersion, manifest.engines.platform)) {
        return { ok: false, reason: 'incompatible-platform' }
    }
    if (manifest.engines.protocol !== EXTENSION_PROTOCOL) {
        return { ok: false, reason: 'incompatible-protocol' }
    }
    return { ok: true }
}
