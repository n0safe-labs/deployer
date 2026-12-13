/**
 * Static analysis of controller SOURCES for access declarations.
 *
 * The runtime audit (`audit.ts`) reads a mounted procedure's middleware chain, so it needs a constructed controller, a
 * Nest module and a live oRPC procedure builder. That is fine at boot and in a spec, and it is useless in CI for a
 * service that is hard to construct (a controller that needs a database, a queue, a mesh client). This module answers the
 * same question from the file: which `@Implement(...)` methods serve a procedure, and what did each one declare?
 *
 * It never imports, evaluates or constructs the controller. Two passes over a comment- and string-blanked copy of the
 * text:
 *
 * 1. every `@Implement(...)` is followed to its method name and balanced body;
 * 2. the body is scanned for `accessRequired` / `accessPublic` / `accessDelegated` / `accessSelf` / `accessDeferred` /
 *    `anyOf` calls, plus `.use(<a const that holds one of those>)` for a guard reused across methods.
 *
 * The repository has no usable TypeScript compiler API (`typescript@7` is the native port: `ts.createSourceFile` is not
 * exported), so this is a dependency-free lexer over balanced delimiters rather than an AST walk. Known limits, all
 * documented rather than guessed at:
 *
 * - a guard IMPORTED from another module is not resolved (declare it in the controller, or call it);
 * - a regex literal that begins after a `return` is not recognised as one; a `}` or `)` inside it would derail the body;
 * - a method whose return type is an object literal (`(): { ok: boolean }`) would have that type read as its body, and the
 *   member would then look like it serves no procedure (a missed finding, never an invented one);
 * - a template literal nested inside a template literal ends the outer one early, which can make a word in a string look
 *   like code. Neither shape appears in a controller today.
 */

export type ControllerSourceFile = {
    /** Repo-relative path, used verbatim in a finding. */
    readonly path: string
    readonly text: string
}

/** A method that serves a procedure, and what it declared. */
export type ControllerFinding = {
    readonly file: string
    readonly method: string
    /** The argument of `@Implement(...)`, e.g. `userContract.list`. */
    readonly contract: string
    /** 1-based line of the `@Implement(` that bound the method. */
    readonly line: number
    /** The access calls found, in source order. `anyOf` counts once per call. */
    readonly declarations: readonly string[]
    readonly status: 'declared' | 'missing' | 'ambiguous'
}

export type ControllerAudit = {
    readonly findings: readonly ControllerFinding[]
    readonly declared: readonly ControllerFinding[]
    readonly missing: readonly ControllerFinding[]
    readonly ambiguous: readonly ControllerFinding[]
}

/** The middlewares a controller may use to declare its access. `anyOf` is one declaration, however many alternatives. */
export const ACCESS_CALLS = [
    'accessRequired',
    'accessPublic',
    'accessDelegated',
    'accessSelf',
    'accessDeferred',
    'anyOf',
] as const

const TEST_FILE = /\.(?:spec|test)\.[^./]+$/

const ACCESS_CALL =
    /\b(accessRequired|accessPublic|accessDelegated|accessSelf|accessDeferred|anyOf)\s*\(/g
const IMPLEMENT = /@Implement\s*\(/g
const USE_REFERENCE =
    /\buse\s*\(\s*(?:[A-Za-z_$][\w$]*\s*\.\s*)?([A-Za-z_$][\w$]*)\s*\)/g
const GUARD_CONST =
    /\b(?:const|readonly|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;\n]+)?=/g
const MODIFIERS = new Set([
    'static',
    'async',
    'get',
    'set',
    'public',
    'private',
    'protected',
    'override',
    'readonly',
])

/**
 * Comments and the CONTENT of strings blanked out, offsets and newlines preserved.
 *
 * Balanced-delimiter matching is the whole parser, so a `(` inside a comment or a `}` inside a reason string must not
 * count. Blanking keeps every offset, which is what lets the method body still be sliced out of the original text.
 */
export function blankNonCode(source: string): string {
    const out = source.split('')
    const blank = (from: number, to: number): void => {
        for (let index = from; index < to; index += 1) {
            if (out[index] !== '\n') out[index] = ' '
        }
    }
    let index = 0
    while (index < source.length) {
        const char = source[index] ?? ''
        const next = source[index + 1] ?? ''
        if (char === '/' && next === '/') {
            const start = index
            while (index < source.length && source[index] !== '\n') index += 1
            blank(start, index)
            continue
        }
        if (char === '/' && next === '*') {
            const start = index
            index += 2
            while (
                index < source.length &&
                !(source[index] === '*' && source[index + 1] === '/')
            ) {
                index += 1
            }
            index = Math.min(index + 2, source.length)
            blank(start, index)
            continue
        }
        if (char === '"' || char === "'" || char === '`') {
            const start = index
            index += 1
            while (index < source.length) {
                if (source[index] === '\\') {
                    index += 2
                    continue
                }
                if (source[index] === char) {
                    index += 1
                    break
                }
                index += 1
            }
            blank(start, index)
            continue
        }
        if (char === '/' && startsRegex(source, index)) {
            const start = index
            index += 1
            while (index < source.length) {
                if (source[index] === '\\') {
                    index += 2
                    continue
                }
                if (source[index] === '/') {
                    index += 1
                    break
                }
                if (source[index] === '\n') break
                index += 1
            }
            blank(start, index)
            continue
        }
        index += 1
    }
    return out.join('')
}

/** A `/` that starts a regex literal: at the start, or after a token that cannot end an operand. */
function startsRegex(source: string, index: number): boolean {
    let cursor = index - 1
    while (cursor >= 0 && /\s/.test(source[cursor] ?? '')) cursor -= 1
    if (cursor < 0) return true
    const previous = source[cursor] ?? ''
    return '(,=:[!&|?{};~+-*%<>'.includes(previous)
}

/** The index of the delimiter that closes the one at `open`, or -1. Strings are already blanked. */
function closeOf(
    source: string,
    open: number,
    opener: string,
    closer: string
): number {
    let depth = 0
    for (let index = open; index < source.length; index += 1) {
        const char = source[index]
        if (char === opener) depth += 1
        else if (char === closer) {
            depth -= 1
            if (depth === 0) return index
        }
    }
    return -1
}

function skipSpace(source: string, from: number): number {
    let index = from
    while (index < source.length && /\s/.test(source[index] ?? '')) index += 1
    return index
}

function lineOf(source: string, index: number): number {
    let line = 1
    for (let cursor = 0; cursor < index; cursor += 1) {
        if (source[cursor] === '\n') line += 1
    }
    return line
}

/** One line, for a report: whitespace collapsed. */
function collapse(text: string): string {
    return text.trim().replace(/\s+/g, ' ')
}

type Guard = { readonly names: readonly string[]; readonly index: number }

/**
 * Module-level (or static) constants whose initializer declares access, by name.
 *
 * This is what recognises the shared-guard shape:
 *
 * ```ts
 * const viewerRead = accessRequired(User.can('read'))
 * ...
 * .use(viewerRead)
 * ```
 *
 * Only a constant of THIS file is resolved, and only when it is declared outside the method that uses it (a local
 * `const` is already counted where it is declared).
 */
function guardConstants(source: string): Map<string, Guard> {
    const guards = new Map<string, Guard>()
    for (const match of source.matchAll(GUARD_CONST)) {
        const name = match[1] ?? ''
        const start = match.index + match[0].length
        const end = statementEnd(source, start)
        const names = namesIn(source.slice(start, end))
        if (names.length > 0) {
            guards.set(name, { names, index: match.index })
        }
    }
    return guards
}

/** The end of the expression that starts at `start`: a `;` at depth 0, or a newline that does not continue it. */
function statementEnd(source: string, start: number): number {
    const continues = '.?([,&|+=:<>'
    let depth = 0
    for (let index = start; index < source.length; index += 1) {
        const char = source[index] ?? ''
        if ('([{'.includes(char)) depth += 1
        else if (')]}'.includes(char)) {
            depth -= 1
            if (depth < 0) return index
        } else if (depth === 0 && char === ';') return index
        else if (depth === 0 && char === '\n') {
            const next = skipSpace(source, index + 1)
            const previous = source.slice(start, index).trimEnd().slice(-1)
            if (
                !continues.includes(source[next] ?? '') &&
                !continues.includes(previous)
            ) {
                return index
            }
        }
    }
    return source.length
}

/** The access calls in `text`, in source order. */
function namesIn(text: string): string[] {
    const found: { index: number; name: string }[] = []
    for (const match of text.matchAll(ACCESS_CALL)) {
        found.push({ index: match.index, name: match[1] ?? '' })
    }
    return found
        .sort((left, right) => left.index - right.index)
        .map((entry) => entry.name)
}

/** Where the method body starts, or -1 when the member has no body (`;` first). */
function bodyOpenOf(source: string, from: number): number {
    let depth = 0
    for (let index = from; index < source.length; index += 1) {
        const char = source[index] ?? ''
        if (char === '(' || char === '[') depth += 1
        else if (char === ')' || char === ']') depth -= 1
        else if (depth === 0 && char === '{') return index
        else if (depth === 0 && char === ';') return -1
    }
    return -1
}

/** Skip the decorators that follow `@Implement(...)` (`@ApiTags`, …) and the member modifiers before the name. */
function nameFrom(
    source: string,
    from: number
): { name: string; at: number } | null {
    let cursor = skipSpace(source, from)
    while (source[cursor] === '@') {
        cursor += 1
        const identifier = /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*/.exec(
            source.slice(cursor)
        )
        if (identifier === null) return null
        cursor = skipSpace(source, cursor + identifier[0].length)
        if (source[cursor] === '(') {
            const close = closeOf(source, cursor, '(', ')')
            if (close === -1) return null
            cursor = skipSpace(source, close + 1)
        }
    }
    for (;;) {
        const word = /^[A-Za-z_$][\w$]*/.exec(source.slice(cursor))
        const token = word?.[0]
        if (token === undefined || !MODIFIERS.has(token)) break
        // `static list(` / `async list(`: a modifier is only a modifier when a NAME follows it. A method that happens to
        // be called `get` or `set` (`get() { … }`) is the name, and must not be skipped.
        const after = skipSpace(source, cursor + token.length)
        if (!/^[A-Za-z_$]/.test(source[after] ?? '')) break
        cursor = after
    }
    const name = /^[A-Za-z_$][\w$]*/.exec(source.slice(cursor))?.[0]
    return name === undefined ? null : { name, at: cursor }
}

/** Every `@Implement(...)` member of one file, with its body range (or `null` when the member has no body). */
function membersOf(source: string): {
    contract: string
    method: string
    line: number
    body: { start: number; end: number } | null
}[] {
    const members: {
        contract: string
        method: string
        line: number
        body: { start: number; end: number } | null
    }[] = []
    for (const match of source.matchAll(IMPLEMENT)) {
        const open = match.index + match[0].length - 1
        const close = closeOf(source, open, '(', ')')
        if (close === -1) continue
        const contract = collapse(source.slice(open + 1, close))
        const named = nameFrom(source, close + 1)
        if (named === null) continue
        let cursor = skipSpace(source, named.at + named.name.length)
        if (source[cursor] === '<') {
            let depth = 0
            for (; cursor < source.length; cursor += 1) {
                if (source[cursor] === '<') depth += 1
                else if (source[cursor] === '>') {
                    depth -= 1
                    if (depth === 0) break
                }
            }
            cursor = skipSpace(source, cursor + 1)
        }
        if (source[cursor] !== '(') continue
        const paramsClose = closeOf(source, cursor, '(', ')')
        if (paramsClose === -1) continue
        const bodyOpen = bodyOpenOf(source, paramsClose + 1)
        const body =
            bodyOpen === -1
                ? null
                : { start: bodyOpen, end: closeOf(source, bodyOpen, '{', '}') }
        members.push({
            contract,
            method: named.name,
            line: lineOf(source, match.index),
            body: body === null || body.end === -1 ? null : body,
        })
    }
    return members
}

/**
 * The findings of one file.
 *
 * A member is a finding only when it serves a procedure (`procedure(...)` in its body). A controller method that returns
 * something else — a router contract, a plain value — is not a route and is ignored, which is what keeps the check about
 * access rather than about decorators.
 */
export function inspectControllerSource(
    file: ControllerSourceFile
): readonly ControllerFinding[] {
    if (TEST_FILE.test(file.path)) return []
    const cleaned = blankNonCode(file.text)
    const guards = guardConstants(cleaned)
    const findings: ControllerFinding[] = []
    for (const member of membersOf(cleaned)) {
        if (member.body === null) continue
        const text = cleaned.slice(member.body.start + 1, member.body.end)
        if (!/\bprocedure\s*\(/.test(text)) continue
        const called: { index: number; name: string }[] = []
        for (const match of text.matchAll(ACCESS_CALL)) {
            called.push({ index: match.index, name: match[1] ?? '' })
        }
        for (const reference of text.matchAll(USE_REFERENCE)) {
            const guard = guards.get(reference[1] ?? '')
            if (guard === undefined) continue
            // A `const` declared inside this same body is already counted where it is declared; counting the reference too
            // would invent an ambiguity that the controller does not have.
            if (
                guard.index > member.body.start &&
                guard.index < member.body.end
            ) {
                continue
            }
            for (const name of guard.names) {
                called.push({ index: reference.index, name })
            }
        }
        const declarations = called
            .sort((left, right) => left.index - right.index)
            .map((entry) => entry.name)
        findings.push({
            file: file.path,
            method: member.method,
            contract: member.contract,
            line: member.line,
            declarations,
            status:
                declarations.length === 0
                    ? 'missing'
                    : declarations.length === 1
                      ? 'declared'
                      : 'ambiguous',
        })
    }
    return findings
}

/** Every finding across the supplied sources, grouped by status. Deterministic order: file, then line. */
export function inspectControllerSources(
    files: readonly ControllerSourceFile[]
): ControllerAudit {
    const findings = files
        .flatMap((file) => inspectControllerSource(file))
        .sort(
            (left, right) =>
                left.file.localeCompare(right.file) || left.line - right.line
        )
    return {
        findings,
        declared: findings.filter((finding) => finding.status === 'declared'),
        missing: findings.filter((finding) => finding.status === 'missing'),
        ambiguous: findings.filter((finding) => finding.status === 'ambiguous'),
    }
}
