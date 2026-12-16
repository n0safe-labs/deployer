import { ScimInvalid } from './scim.errors'

/**
 * SCIM 2.0 filter parser (RFC 7644 §3.4.2.2), bounded and dependency-free.
 *
 * Supports attribute paths (including `emails[type eq "work"].value` value
 * paths), `eq`/`ne`/`co`/`sw`/`ew`/`pr`, boolean/number/null literals, quoted
 * strings with `\"`/`\\` escapes, `and`/`or` with `and` binding tighter, and
 * parentheses. Strings compare case-insensitively (SCIM string caseExact=false
 * default) and `ne` means no candidate value matched.
 *
 * Limits: 1024 chars, 8 nesting depth, 64 tokens, 64 AST nodes. Anything over a
 * limit or malformed is a typed `ScimInvalid` with `scimType: invalidFilter`.
 */

export const SCIM_FILTER_MAX_LENGTH = 1024
export const SCIM_FILTER_MAX_DEPTH = 8
export const SCIM_FILTER_MAX_TOKENS = 64
export const SCIM_FILTER_MAX_NODES = 64

export type ScimFilterOperator = 'eq' | 'ne' | 'co' | 'sw' | 'ew' | 'pr'
export type ScimFilterValue = string | number | boolean | null

export type ScimFilterAttributePath = {
    /** Attribute path before a value filter, e.g. `name.givenName` or `emails`. */
    readonly attribute: string
    readonly valueFilter?: ScimFilterNode
    /** Trailing attribute after a value filter, e.g. `value` in `emails[type eq "work"].value`. */
    readonly subAttribute?: string
}

export type ScimFilterNode =
    | {
          readonly type: 'compare'
          readonly path: ScimFilterAttributePath
          readonly operator: ScimFilterOperator
          readonly value?: ScimFilterValue
      }
    | {
          readonly type: 'and' | 'or'
          readonly left: ScimFilterNode
          readonly right: ScimFilterNode
      }

export type ScimFilterParseOptions = {
    /** Override the top-level attribute allowlist (defaults to the supported SCIM attrs). */
    readonly attributes?: readonly string[]
}

export type ScimFilterResource = 'User' | 'Group'

const OPERATORS: ReadonlySet<string> = new Set([
    'eq',
    'ne',
    'co',
    'sw',
    'ew',
    'pr',
])

const DEFAULT_SIMPLE_ATTRIBUTES: ReadonlySet<string> = new Set([
    'id',
    'username',
    'externalid',
    'displayname',
    'active',
    'role',
    'name.formatted',
    'name.givenname',
    'name.familyname',
    'emails.value',
    'roles.value',
    'groups.value',
    'members.value',
])

const VALUE_FILTER_BASES: ReadonlySet<string> = new Set([
    'emails',
    'roles',
    'groups',
    'members',
])

const VALUE_FILTER_INNER_ATTRIBUTES: ReadonlySet<string> = new Set([
    'type',
    'value',
    'primary',
    'display',
    '$ref',
])

type ResourceFilterSpec = {
    readonly simple: ReadonlySet<string>
    readonly complex: Readonly<Record<string, ReadonlySet<string>>>
    readonly inner: ReadonlySet<string>
}

const RESOURCE_FILTERS: Record<ScimFilterResource, ResourceFilterSpec> = {
    User: {
        simple: new Set([
            'id',
            'username',
            'externalid',
            'displayname',
            'active',
            'name.formatted',
            'name.givenname',
            'name.familyname',
            'emails.value',
            'roles.value',
            'groups.value',
        ]),
        complex: {
            emails: new Set(['value']),
            roles: new Set(['value']),
            groups: new Set(['value']),
        },
        inner: new Set(['type', 'value', 'primary']),
    },
    Group: {
        simple: new Set(['id', 'displayname', 'externalid', 'role']),
        complex: {
            members: new Set(['value']),
        },
        inner: new Set(['type', 'value', 'primary', 'display']),
    },
}

function invalidFilter(reason: string): ScimInvalid {
    return new ScimInvalid({ reason, scimType: 'invalidFilter' })
}

type Token =
    | { readonly kind: 'ident'; readonly value: string }
    | { readonly kind: 'string'; readonly value: string }
    | { readonly kind: 'number'; readonly value: number }
    | {
          readonly kind: 'lparen' | 'rparen' | 'lbracket' | 'rbracket' | 'dot'
      }

function tokenize(input: string): Token[] {
    if (input.length > SCIM_FILTER_MAX_LENGTH) {
        throw invalidFilter(
            `SCIM filter exceeds ${String(SCIM_FILTER_MAX_LENGTH)} characters`
        )
    }
    const tokens: Token[] = []
    let index = 0
    const push = (token: Token): void => {
        tokens.push(token)
        if (tokens.length > SCIM_FILTER_MAX_TOKENS) {
            throw invalidFilter(
                `SCIM filter exceeds ${String(SCIM_FILTER_MAX_TOKENS)} tokens`
            )
        }
    }
    const isIdentStart = (char: string): boolean => /[A-Za-z_$]/.test(char)
    const isIdentPart = (char: string): boolean => /[A-Za-z0-9_$-]/.test(char)
    while (index < input.length) {
        const char = input.charAt(index)
        if (/\s/.test(char)) {
            index += 1
            continue
        }
        if (char === '(') {
            push({ kind: 'lparen' })
            index += 1
            continue
        }
        if (char === ')') {
            push({ kind: 'rparen' })
            index += 1
            continue
        }
        if (char === '[') {
            push({ kind: 'lbracket' })
            index += 1
            continue
        }
        if (char === ']') {
            push({ kind: 'rbracket' })
            index += 1
            continue
        }
        if (char === '.') {
            push({ kind: 'dot' })
            index += 1
            continue
        }
        if (char === '"') {
            index += 1
            let value = ''
            let closed = false
            while (index < input.length) {
                const current = input.charAt(index)
                if (current === '"') {
                    index += 1
                    closed = true
                    break
                }
                if (current === '\\') {
                    index += 1
                    if (index >= input.length) {
                        throw invalidFilter(
                            'SCIM filter string ends in an escape'
                        )
                    }
                    const escaped = input.charAt(index)
                    index += 1
                    switch (escaped) {
                        case '"':
                            value += '"'
                            break
                        case '\\':
                            value += '\\'
                            break
                        case '/':
                            value += '/'
                            break
                        case 'b':
                            value += '\b'
                            break
                        case 'f':
                            value += '\f'
                            break
                        case 'n':
                            value += '\n'
                            break
                        case 'r':
                            value += '\r'
                            break
                        case 't':
                            value += '\t'
                            break
                        case 'u': {
                            const hex = input.slice(index, index + 4)
                            if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
                                throw invalidFilter(
                                    'SCIM filter string has an invalid unicode escape'
                                )
                            }
                            value += String.fromCharCode(parseInt(hex, 16))
                            index += 4
                            break
                        }
                        default:
                            throw invalidFilter(
                                `SCIM filter string has an unknown escape \\${escaped}`
                            )
                    }
                    continue
                }
                value += current
                index += 1
            }
            if (!closed) {
                throw invalidFilter('SCIM filter string is unterminated')
            }
            push({ kind: 'string', value })
            continue
        }
        if (char === '-' || /[0-9]/.test(char)) {
            const rest = input.slice(index)
            const match =
                /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(
                    rest
                )
            if (match === null) {
                throw invalidFilter(`unexpected character "${char}"`)
            }
            const value = Number(match[0])
            if (!Number.isFinite(value)) {
                throw invalidFilter('SCIM filter number is not finite')
            }
            push({ kind: 'number', value })
            index += match[0].length
            continue
        }
        if (isIdentStart(char)) {
            let end = index + 1
            while (end < input.length && isIdentPart(input.charAt(end)))
                end += 1
            push({ kind: 'ident', value: input.slice(index, end) })
            index = end
            continue
        }
        throw invalidFilter(`unexpected character "${char}" in SCIM filter`)
    }
    return tokens
}

class FilterParser {
    private index = 0
    private depth = 0
    private nodes = 0

    constructor(
        private readonly tokens: readonly Token[],
        private readonly topAttributes: ReadonlySet<string>
    ) {}

    parse(): ScimFilterNode {
        if (this.tokens.length === 0) {
            throw invalidFilter('SCIM filter is empty')
        }
        const node = this.parseOr(this.topAttributes)
        if (this.peek() !== undefined) {
            throw invalidFilter('SCIM filter has trailing tokens')
        }
        return node
    }

    private peek(): Token | undefined {
        return this.tokens[this.index]
    }

    private take(): Token {
        const token = this.tokens[this.index]
        if (token === undefined) {
            throw invalidFilter('SCIM filter ended unexpectedly')
        }
        this.index += 1
        return token
    }

    private node<T extends ScimFilterNode>(node: T): T {
        this.nodes += 1
        if (this.nodes > SCIM_FILTER_MAX_NODES) {
            throw invalidFilter(
                `SCIM filter exceeds ${String(SCIM_FILTER_MAX_NODES)} nodes`
            )
        }
        return node
    }

    private enter(): void {
        this.depth += 1
        if (this.depth > SCIM_FILTER_MAX_DEPTH) {
            throw invalidFilter(
                `SCIM filter exceeds ${String(SCIM_FILTER_MAX_DEPTH)} nesting levels`
            )
        }
    }

    private leave(): void {
        this.depth -= 1
    }

    private parseOr(allowed: ReadonlySet<string>): ScimFilterNode {
        let left = this.parseAnd(allowed)
        for (;;) {
            const token = this.peek()
            if (token?.kind !== 'ident' || token.value.toLowerCase() !== 'or') {
                return left
            }
            this.take()
            const right = this.parseAnd(allowed)
            left = this.node({ type: 'or', left, right })
        }
    }

    private parseAnd(allowed: ReadonlySet<string>): ScimFilterNode {
        let left = this.parsePrimary(allowed)
        for (;;) {
            const token = this.peek()
            if (
                token?.kind !== 'ident' ||
                token.value.toLowerCase() !== 'and'
            ) {
                return left
            }
            this.take()
            const right = this.parsePrimary(allowed)
            left = this.node({ type: 'and', left, right })
        }
    }

    private parsePrimary(allowed: ReadonlySet<string>): ScimFilterNode {
        const token = this.peek()
        if (token?.kind === 'lparen') {
            this.take()
            this.enter()
            const inner = this.parseOr(allowed)
            this.leave()
            const close = this.take()
            if (close.kind !== 'rparen') {
                throw invalidFilter('SCIM filter is missing a closing )')
            }
            return inner
        }
        return this.parseCompare(allowed)
    }

    private parseCompare(allowed: ReadonlySet<string>): ScimFilterNode {
        const path = this.parseAttributePath(allowed)
        const opToken = this.take()
        if (
            opToken.kind !== 'ident' ||
            !OPERATORS.has(opToken.value.toLowerCase())
        ) {
            throw invalidFilter('SCIM filter has an unknown operator')
        }
        const operator = opToken.value.toLowerCase() as ScimFilterOperator
        if (operator === 'pr') {
            return this.node({ type: 'compare', path, operator })
        }
        const valueToken = this.take()
        let value: ScimFilterValue
        if (valueToken.kind === 'string' || valueToken.kind === 'number') {
            value = valueToken.value
        } else if (valueToken.kind === 'ident') {
            const lower = valueToken.value.toLowerCase()
            if (lower === 'true') value = true
            else if (lower === 'false') value = false
            else if (lower === 'null') value = null
            else {
                throw invalidFilter(
                    'SCIM filter values must be quoted strings, booleans, numbers or null'
                )
            }
        } else {
            throw invalidFilter('SCIM filter comparison is missing a value')
        }
        if (
            (operator === 'co' || operator === 'sw' || operator === 'ew') &&
            typeof value !== 'string'
        ) {
            throw invalidFilter(
                `SCIM filter operator ${operator} requires a string value`
            )
        }
        return this.node({ type: 'compare', path, operator, value })
    }

    private parseAttributePath(
        allowed: ReadonlySet<string>
    ): ScimFilterAttributePath {
        const segments: string[] = []
        const first = this.take()
        if (first.kind !== 'ident') {
            throw invalidFilter('SCIM filter attribute is missing')
        }
        segments.push(first.value)
        while (this.peek()?.kind === 'dot') {
            this.take()
            const next = this.take()
            if (next.kind !== 'ident') {
                throw invalidFilter('SCIM filter attribute path is malformed')
            }
            segments.push(next.value)
        }
        const base = segments.join('.')
        if (this.peek()?.kind === 'lbracket') {
            this.take()
            const baseLower = base.toLowerCase()
            if (!VALUE_FILTER_BASES.has(baseLower)) {
                throw invalidFilter(
                    `SCIM filter attribute "${base}" does not support a value filter`
                )
            }
            this.enter()
            const valueFilter = this.parseOr(VALUE_FILTER_INNER_ATTRIBUTES)
            this.leave()
            const close = this.take()
            if (close.kind !== 'rbracket') {
                throw invalidFilter(
                    'SCIM filter value filter is missing a closing ]'
                )
            }
            let subAttribute: string | undefined
            if (this.peek()?.kind === 'dot') {
                this.take()
                const subParts: string[] = []
                const sub = this.take()
                if (sub.kind !== 'ident') {
                    throw invalidFilter(
                        'SCIM filter attribute path is malformed after value filter'
                    )
                }
                subParts.push(sub.value)
                while (this.peek()?.kind === 'dot') {
                    this.take()
                    const more = this.take()
                    if (more.kind !== 'ident') {
                        throw invalidFilter(
                            'SCIM filter attribute path is malformed after value filter'
                        )
                    }
                    subParts.push(more.value)
                }
                subAttribute = subParts.join('.')
            }
            if (subAttribute !== undefined) {
                const full = `${baseLower}.${subAttribute.toLowerCase()}`
                if (!allowed.has(full)) {
                    throw invalidFilter(
                        `SCIM filter attribute "${base}.${subAttribute}" is not supported`
                    )
                }
            }
            return {
                attribute: base,
                valueFilter,
                ...(subAttribute === undefined ? {} : { subAttribute }),
            }
        }
        const full = base.toLowerCase()
        if (!allowed.has(full)) {
            throw invalidFilter(
                `SCIM filter attribute "${base}" is not supported`
            )
        }
        return { attribute: base }
    }
}

/**
 * Parse a SCIM filter into an AST. An empty/undefined filter returns undefined.
 * Throws `ScimInvalid` (scimType `invalidFilter`) on any malformed or over-limit input.
 */
export function parseScimFilterAst(
    filter: string | undefined,
    options?: ScimFilterParseOptions
): ScimFilterNode | undefined {
    if (filter === undefined || filter.trim() === '') return undefined
    const tokens = tokenize(filter)
    const topAttributes =
        options?.attributes === undefined
            ? DEFAULT_SIMPLE_ATTRIBUTES
            : new Set(
                  options.attributes.map((attribute) => attribute.toLowerCase())
              )
    return new FilterParser(tokens, topAttributes).parse()
}

/** Alias kept for callers that import the parser from the filter module. */
export const parseScimFilter = parseScimFilterAst

/** Validate that every attribute in the AST is filterable on the resource. */
export function assertScimFilterForResource(
    node: ScimFilterNode,
    resource: ScimFilterResource
): void {
    const spec = RESOURCE_FILTERS[resource]
    const visitInner = (inner: ScimFilterNode): void => {
        switch (inner.type) {
            case 'and':
            case 'or':
                visitInner(inner.left)
                visitInner(inner.right)
                return
            case 'compare': {
                if (inner.path.valueFilter !== undefined) {
                    throw invalidFilter(
                        `SCIM ${resource} filter does not support nested value filters`
                    )
                }
                const attribute = inner.path.attribute.toLowerCase()
                if (!spec.inner.has(attribute)) {
                    throw invalidFilter(
                        `SCIM filter attribute "${inner.path.attribute}" is not supported on ${resource}`
                    )
                }
                return
            }
        }
    }
    const visit = (current: ScimFilterNode): void => {
        if (current.type !== 'compare') {
            visit(current.left)
            visit(current.right)
            return
        }
        const path = current.path
        const base = path.attribute.toLowerCase()
        if (path.valueFilter !== undefined) {
            const complexSub = spec.complex[base]
            if (complexSub === undefined) {
                throw invalidFilter(
                    `SCIM filter attribute "${path.attribute}" is not filterable on ${resource}`
                )
            }
            if (path.subAttribute !== undefined) {
                const sub = path.subAttribute.toLowerCase()
                if (!complexSub.has(sub)) {
                    throw invalidFilter(
                        `SCIM filter attribute "${path.attribute}.${path.subAttribute}" is not filterable on ${resource}`
                    )
                }
            }
            visitInner(path.valueFilter)
            return
        }
        const full = path.subAttribute
            ? `${base}.${path.subAttribute.toLowerCase()}`
            : base
        if (!spec.simple.has(full)) {
            throw invalidFilter(
                `SCIM filter attribute "${path.attribute}" is not filterable on ${resource}`
            )
        }
    }
    visit(node)
}

/** Flatten evaluator attributes: records, arrays of records or scalars. */
export type ScimFilterAttributes = Readonly<Record<string, unknown>>

function property(attributes: ScimFilterAttributes, name: string): unknown {
    if (Object.prototype.hasOwnProperty.call(attributes, name)) {
        return attributes[name]
    }
    const lower = name.toLowerCase()
    for (const key of Object.keys(attributes)) {
        if (key.toLowerCase() === lower) return attributes[key]
    }
    return undefined
}

function step(value: unknown, segment: string): unknown[] {
    if (Array.isArray(value)) {
        return value.flatMap((item) => step(item, segment))
    }
    if (typeof value === 'object' && value !== null) {
        const found = property(value as ScimFilterAttributes, segment)
        return found === undefined ? [] : [found]
    }
    return []
}

function resolvePath(
    path: ScimFilterAttributePath,
    attributes: ScimFilterAttributes
): unknown[] {
    let values: unknown[] = [attributes]
    for (const segment of path.attribute.split('.')) {
        values = values.flatMap((value) => step(value, segment))
    }
    if (path.valueFilter !== undefined) {
        const entries = values.flatMap((value) =>
            Array.isArray(value) ? (value as unknown[]) : [value]
        )
        const filter = path.valueFilter
        const matched = entries.filter((entry) =>
            evaluateScimFilter(
                filter,
                typeof entry === 'object' && entry !== null
                    ? (entry as ScimFilterAttributes)
                    : { value: entry }
            )
        )
        if (path.subAttribute === undefined) return matched
        const subSegments = path.subAttribute.split('.')
        return matched.flatMap((entry) => {
            let subValues: unknown[] = [entry]
            for (const segment of subSegments) {
                subValues = subValues.flatMap((value) => step(value, segment))
            }
            return subValues
        })
    }
    return values.flatMap((value) =>
        Array.isArray(value) ? (value as unknown[]) : [value]
    )
}

function flattenCandidates(values: readonly unknown[]): unknown[] {
    const result: unknown[] = []
    for (const value of values) {
        if (value === undefined) continue
        if (Array.isArray(value)) {
            result.push(...flattenCandidates(value))
        } else {
            result.push(value)
        }
    }
    return result
}

function matchesEqual(candidate: unknown, target: ScimFilterValue): boolean {
    if (target === null) return candidate === null
    if (typeof target === 'boolean') return candidate === target
    if (typeof target === 'number') {
        if (typeof candidate === 'number') return candidate === target
        if (typeof candidate === 'string' && candidate.trim() !== '') {
            return Number(candidate) === target
        }
        return false
    }
    return (
        typeof candidate === 'string' &&
        candidate.toLowerCase() === target.toLowerCase()
    )
}

function comparePath(
    path: ScimFilterAttributePath,
    operator: ScimFilterOperator,
    target: ScimFilterValue | undefined,
    attributes: ScimFilterAttributes
): boolean {
    const candidates = flattenCandidates(resolvePath(path, attributes))
    if (operator === 'pr') {
        return candidates.some(
            (value) =>
                value !== null &&
                value !== undefined &&
                value !== '' &&
                !(Array.isArray(value) && value.length === 0)
        )
    }
    if (target === undefined) return false
    switch (operator) {
        case 'eq':
            return candidates.some((candidate) =>
                matchesEqual(candidate, target)
            )
        case 'ne':
            return !candidates.some((candidate) =>
                matchesEqual(candidate, target)
            )
        case 'co':
        case 'sw':
        case 'ew': {
            if (typeof target !== 'string') return false
            const needle = target.toLowerCase()
            return candidates.some((candidate) => {
                if (typeof candidate !== 'string') return false
                const value = candidate.toLowerCase()
                if (operator === 'co') return value.includes(needle)
                if (operator === 'sw') return value.startsWith(needle)
                return value.endsWith(needle)
            })
        }
    }
    return false
}

/** Evaluate a parsed filter against a resource's attribute map (case-insensitive attr names). */
export function evaluateScimFilter(
    node: ScimFilterNode,
    attributes: ScimFilterAttributes
): boolean {
    switch (node.type) {
        case 'and':
            return (
                evaluateScimFilter(node.left, attributes) &&
                evaluateScimFilter(node.right, attributes)
            )
        case 'or':
            return (
                evaluateScimFilter(node.left, attributes) ||
                evaluateScimFilter(node.right, attributes)
            )
        case 'compare':
            return comparePath(node.path, node.operator, node.value, attributes)
    }
}

/** Compile a parsed filter once into a reusable JS predicate. */
export function compileScimFilter(
    node: ScimFilterNode
): (attributes: ScimFilterAttributes) => boolean {
    switch (node.type) {
        case 'and': {
            const left = compileScimFilter(node.left)
            const right = compileScimFilter(node.right)
            return (attributes) => left(attributes) && right(attributes)
        }
        case 'or': {
            const left = compileScimFilter(node.left)
            const right = compileScimFilter(node.right)
            return (attributes) => left(attributes) || right(attributes)
        }
        case 'compare':
            return (attributes) =>
                comparePath(node.path, node.operator, node.value, attributes)
    }
}
