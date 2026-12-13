import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The literal-copy scan behind the i18n coverage gate (`messages/coverage.spec.ts`).
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * The catalogs (`messages/en.ts`, `messages/de.ts`) only translate what reaches
 * them through `t(...)`. A component that renders `>Ship it.<`, `label="Name"` or
 * `aria-label="Close"` ships English copy that no locale reaches, and nothing in
 * the type system complains: the strings are perfectly good strings. This scan
 * makes that visible. It is the copy twin of `scripts/check-design-tokens.ts`:
 * same shape (pure findings over supplied sources, comments blanked, a shrink-only
 * exact allowlist), different literals.
 *
 * ── WHAT COUNTS AS A FINDING ────────────────────────────────────────────────
 * Only copy in a JSX position, where a reader of the rendered page can see or
 * hear it:
 * - `jsx-text` — text between tags with a letter in it (`>Refreshing…<`). Chunks
 *   are split at `{expressions}` and whitespace-collapsed. Punctuation-, symbol-
 *   or entity-only chunks (`·`, `→`, `&amp;`) are not copy.
 * - `jsx-attr` — a string literal (direct or in a result position of an
 *   expression: a ternary/logical branch) assigned to a user-visible attribute:
 *   `aria-label`, `aria-description`, `title`, `placeholder`, `alt`, and the
 *   copy-bearing props of the `@deployer/ui/dashboard` primitives (`label`,
 *   `description`, `hint`, `caption`, `error`, `what`, `tooltip`).
 * - `jsx-expr` — a string-literal result in a child expression
 *   (`{busy ? 'Signing in…' : 'Sign in'}`).
 *
 * ── WHAT IT CANNOT SEE (named, not hidden) ──────────────────────────────────
 * Copy built outside JSX positions: strings returned from model/hook `.ts`
 * modules and rendered from variables (`{model.title}`), toast/notify arguments,
 * object-prop values (`action={{ label: 'Go to the Board' }}`), prop defaults,
 * metadata objects, and template substitutions interpolated into a variable.
 * Those paths stay English until their module takes a translator; this scan
 * covers the JSX surface only, which is where a component author writes copy
 * directly into the page. Scanning every string in every module would flag
 * class names, route segments, enum values and header names by the thousand —
 * a noisy regex over all strings — so the boundary is deliberate.
 *
 * ── SCOPE ───────────────────────────────────────────────────────────────────
 * Dashboard `.tsx` screens under `src/{app,components,domains,lib}` plus setup
 * `.tsx` under `apps/setup/src`. Excluded: tests/specs/fixtures (they assert
 * copy, they do not ship it), the i18n tree itself (the catalogs are the
 * translations; `locale-switcher` already renders through `t()`), and non-UI
 * `.ts` modules (no JSX positions exist in them).
 */

export interface LiteralSource {
    /** Repo-relative path (`apps/dashboard/src/...`). */
    readonly file: string
    readonly content: string
}

export type LiteralKind = 'jsx-text' | 'jsx-attr' | 'jsx-expr'

export interface LiteralFinding {
    readonly file: string
    readonly line: number
    readonly kind: LiteralKind
    /** Whitespace-collapsed literal text, exactly as the scan reports it. */
    readonly literal: string
    /** The attribute name for `jsx-attr` findings. */
    readonly attribute?: string
}

/**
 * Attributes whose string value a page reader sees or a screen reader speaks:
 * the HTML ones, plus the copy props the dashboard primitives render as text.
 */
export const USER_VISIBLE_ATTRIBUTES: ReadonlySet<string> = new Set([
    'alt',
    'aria-description',
    'aria-label',
    'caption',
    'description',
    'error',
    'hint',
    'label',
    'placeholder',
    'title',
    'tooltip',
    'what',
])

const DASHBOARD_SRC = 'apps/dashboard/src'
const SETUP_SRC = 'apps/setup/src'
const SKIP_DIRS = new Set([
    'node_modules',
    'dist',
    '.next',
    '.turbo',
    'coverage',
])
const TEST_FILE =
    /(?:^|\/)(?:__tests__|__fixtures__)\/|\.(?:spec|test)\.[^./]+$/

function normalizePath(file: string): string {
    return file.replace(/\\/g, '/').replace(/^\.\//, '')
}

function isTestFile(file: string): boolean {
    return TEST_FILE.test(file) || file.includes('/test/')
}

/** Comments blanked out, offsets and newlines preserved (same trick as the design-token guard). */
export function blankComments(source: string): string {
    let out = ''
    let quote: string | null = null
    for (let i = 0; i < source.length; i += 1) {
        const char = source[i] ?? ''
        const next = source[i + 1] ?? ''
        if (quote !== null) {
            out += char
            if (char === '\\') {
                out += next
                i += 1
            } else if (char === quote) quote = null
            continue
        }
        if (char === '"' || char === "'" || char === '`') {
            quote = char
            out += char
            continue
        }
        if (char === '/' && next === '/') {
            while (i < source.length && source[i] !== '\n') {
                out += ' '
                i += 1
            }
            out += '\n'
            continue
        }
        if (char === '/' && next === '*') {
            while (
                i < source.length &&
                !(source[i] === '*' && source[i + 1] === '/')
            ) {
                out += source[i] === '\n' ? '\n' : ' '
                i += 1
            }
            out += '  '
            i += 1
            continue
        }
        out += char
    }
    return out
}

function collapse(text: string): string {
    return text.replace(/\s+/g, ' ').trim()
}

/** Copy has a letter. Separators, scores and entities alone are not translated. */
function hasCopyLetter(text: string): boolean {
    return /\p{L}/u.test(
        text.replace(/&(?:[a-zA-Z][a-zA-Z0-9]+|#\d+|#x[0-9a-fA-F]+);/g, ' ')
    )
}

function unescapeStringLiteral(raw: string): string {
    return raw.replace(/\\(['"`\\])/g, '$1')
}

function lineStartsOf(source: string): readonly number[] {
    const starts = [0]
    for (let i = 0; i < source.length; i += 1) {
        if (source[i] === '\n') starts.push(i + 1)
    }
    return starts
}

function lineAt(starts: readonly number[], index: number): number {
    let low = 0
    let high = starts.length - 1
    while (low < high) {
        const mid = Math.ceil((low + high) / 2)
        if ((starts[mid] ?? 0) <= index) low = mid
        else high = mid - 1
    }
    return low + 1
}

/**
 * String/template literals in *result position* of an expression slice: the
 * whole expression, a parenthesised expression, either branch of a ternary, or
 * either operand of `&&`/`||`/`??`. Strings nested in calls or object literals
 * are arguments, not rendered copy, and are not returned.
 */
function resultLiterals(slice: string): readonly string[] {
    const expr = slice.trim()
    if (expr === '') return []
    if (expr.startsWith('(')) {
        const close = matchingParen(expr, 0)
        if (close === expr.length - 1) return resultLiterals(expr.slice(1, -1))
    }
    const ternary = splitTopLevel(expr, '?')
    if (ternary !== null) {
        // `??` and `?.` are not ternaries; a real `?` has a matching top-level `:`.
        const [condition, rest] = ternary
        if (!condition.endsWith('?') && !expr.includes('?.')) {
            const colon = indexTopLevel(rest, ':')
            if (colon >= 0) {
                return [
                    ...resultLiterals(rest.slice(0, colon)),
                    ...resultLiterals(rest.slice(colon + 1)),
                ]
            }
        }
    }
    for (const operator of ['&&', '||', '??']) {
        const parts = splitTopLevelOperator(expr, operator)
        if (parts !== null) {
            return parts.flatMap((part) => resultLiterals(part))
        }
    }
    if (isSingleStringLiteral(expr)) {
        const quote = expr[0] ?? ''
        return [collapse(unescapeStringLiteral(expr.slice(1, -1)))].filter(
            (value) => value !== '' && quote !== '`'
        )
    }
    if (expr.startsWith('`') && expr.endsWith('`')) {
        // A template in result position renders its static segments as copy,
        // with substitutions kept verbatim so an allowlist entry matches exactly.
        return [collapse(expr.slice(1, -1))].filter(
            (value) =>
                value !== '' &&
                hasCopyLetter(value.replace(/\$\{[^}]*\}/g, ' '))
        )
    }
    return []
}

function isSingleStringLiteral(expr: string): boolean {
    const quote = expr[0]
    if (quote !== "'" && quote !== '"') return false
    for (let i = 1; i < expr.length; i += 1) {
        const char = expr[i] ?? ''
        if (char === '\\') {
            i += 1
        } else if (char === quote) {
            return i === expr.length - 1
        }
    }
    return false
}

function matchingParen(text: string, open: number): number {
    let depth = 0
    for (let i = open; i < text.length; i += 1) {
        const char = text[i] ?? ''
        if (char === "'" || char === '"' || char === '`') {
            i = skipQuoted(text, i)
        } else if (char === '(') {
            depth += 1
        } else if (char === ')') {
            depth -= 1
            if (depth === 0) return i
        }
    }
    return -1
}

function skipQuoted(text: string, start: number): number {
    const quote = text[start] ?? ''
    for (let i = start + 1; i < text.length; i += 1) {
        const char = text[i] ?? ''
        if (char === '\\') {
            i += 1
        } else if (char === quote) {
            return i
        }
    }
    return text.length - 1
}

/** Index just past a template literal starting at `start` (a backtick). */
function skipTemplate(text: string, start: number): number {
    let i = start + 1
    while (i < text.length) {
        const char = text[i] ?? ''
        if (char === '\\') {
            i += 2
        } else if (char === '`') {
            return i + 1
        } else if (char === '$' && text[i + 1] === '{') {
            i = skipBraced(text, i + 1)
        } else {
            i += 1
        }
    }
    return i
}

/** Index just past the `}` matching the `{` at `start`, strings/templates skipped, no JSX visit. */
function skipBraced(text: string, start: number): number {
    let depth = 0
    let i = start
    while (i < text.length) {
        const char = text[i] ?? ''
        if (char === "'" || char === '"') {
            i = skipQuoted(text, i) + 1
        } else if (char === '`') {
            i = skipTemplate(text, i)
        } else if (char === '{') {
            depth += 1
            i += 1
        } else if (char === '}') {
            depth -= 1
            i += 1
            if (depth === 0) return i
        } else {
            i += 1
        }
    }
    return i
}

function indexTopLevel(text: string, needle: string): number {
    let depth = 0
    for (let i = 0; i < text.length; i += 1) {
        const char = text[i] ?? ''
        if (char === "'" || char === '"') {
            i = skipQuoted(text, i)
        } else if (char === '`') {
            i = skipTemplate(text, i) - 1
        } else if ('([{'.includes(char)) {
            depth += 1
        } else if (')]}'.includes(char)) {
            depth -= 1
        } else if (depth === 0 && char === needle) {
            return i
        }
    }
    return -1
}

function splitTopLevel(
    text: string,
    needle: string
): readonly [string, string] | null {
    const index = indexTopLevel(text, needle)
    if (index < 0) return null
    return [text.slice(0, index), text.slice(index + 1)]
}

function splitTopLevelOperator(
    text: string,
    operator: string
): readonly string[] | null {
    const parts: string[] = []
    let depth = 0
    let start = 0
    for (let i = 0; i < text.length; i += 1) {
        const char = text[i] ?? ''
        if (char === "'" || char === '"') {
            i = skipQuoted(text, i)
        } else if (char === '`') {
            i = skipTemplate(text, i) - 1
        } else if ('([{'.includes(char)) {
            depth += 1
        } else if (')]}'.includes(char)) {
            depth -= 1
        } else if (
            depth === 0 &&
            text.startsWith(operator, i) &&
            // `?.`/`?` (ternary) is not `??`; `a ? b : c` must not split here.
            !(operator === '??' && text[i + 2] === '?')
        ) {
            parts.push(text.slice(start, i))
            start = i + operator.length
            i += operator.length - 1
        }
    }
    if (parts.length === 0) return null
    parts.push(text.slice(start))
    return parts
}

interface ScanState {
    readonly file: string
    readonly text: string
    readonly starts: readonly number[]
    readonly findings: LiteralFinding[]
}

function pushFinding(
    state: ScanState,
    index: number,
    kind: LiteralKind,
    literal: string,
    attribute?: string
): void {
    const value = collapse(literal)
    if (value === '' || !hasCopyLetter(value)) return
    state.findings.push({
        file: state.file,
        line: lineAt(state.starts, index),
        kind,
        literal: value,
        ...(attribute === undefined ? {} : { attribute }),
    })
}

/**
 * Whether the `<` at `index` opens JSX rather than a comparison or a generic:
 * the previous significant character must be one that can precede an element
 * (`(`, `=`, `?`, `:`, `&&`, `=>`, `return`, …), never an identifier or a
 * literal. `useState<string>(...)` and `a < b` therefore never open an element.
 */
function isJsxStart(text: string, index: number): boolean {
    const next = text[index + 1] ?? ''
    if (!/[A-Za-z>]/.test(next)) return false
    let i = index - 1
    while (i >= 0 && /\s/.test(text[i] ?? '')) i -= 1
    if (i < 0) return true
    const prev = text[i] ?? ''
    if ('(,=:[!&|?{};'.includes(prev)) return true
    if (prev === '>') return text[i - 1] === '='
    if (/[\w$]/.test(prev)) {
        let word = ''
        while (i >= 0 && /[\w$]/.test(text[i] ?? '')) {
            word = `${text[i] ?? ''}${word}`
            i -= 1
        }
        return word === 'return' || word === 'case' || word === 'typeof'
    }
    return false
}

/**
 * The `}` matching the `{` at `start`. JSX elements inside the expression are
 * parsed (their copy is a finding); strings and templates are skipped whole.
 * Returns the index of the matching `}`.
 */
function matchingBrace(state: ScanState, start: number): number {
    const { text } = state
    let depth = 0
    let i = start
    while (i < text.length) {
        const char = text[i] ?? ''
        if (char === "'" || char === '"') {
            i = skipQuoted(text, i) + 1
        } else if (char === '`') {
            i = skipTemplate(text, i)
        } else if (char === '<' && isJsxStart(text, i)) {
            i = parseElement(state, i)
        } else if (char === '{') {
            depth += 1
            i += 1
        } else if (char === '}') {
            depth -= 1
            if (depth === 0) return i
            i += 1
        } else {
            i += 1
        }
    }
    return text.length - 1
}

const TAG_NAME = /^[A-Za-z][\w.:-]*/

/** Parses one tag at `start` (`<`), emits attribute findings, returns the index past `>`. */
function parseTag(
    state: ScanState,
    start: number
): {
    readonly end: number
    readonly name: string
    readonly selfClosing: boolean
    readonly closing: boolean
} {
    const { text } = state
    if (text.startsWith('</>', start)) {
        return { end: start + 3, name: '', selfClosing: false, closing: true }
    }
    if (text.startsWith('<>', start)) {
        return { end: start + 2, name: '', selfClosing: false, closing: false }
    }
    let i = start + 1
    let closing = false
    if (text[i] === '/') {
        closing = true
        i += 1
    }
    const nameMatch = TAG_NAME.exec(text.slice(i))
    const name = nameMatch?.[0] ?? ''
    i += name.length
    if (closing) {
        const end = text.indexOf('>', i)
        return {
            end: end < 0 ? text.length : end + 1,
            name,
            selfClosing: false,
            closing,
        }
    }
    while (i < text.length) {
        while (i < text.length && /\s/.test(text[i] ?? '')) i += 1
        const char = text[i] ?? ''
        if (char === '>') {
            return { end: i + 1, name, selfClosing: false, closing }
        }
        if (char === '/' && text[i + 1] === '>') {
            return { end: i + 2, name, selfClosing: true, closing }
        }
        if (char === '{') {
            i = matchingBrace(state, i) + 1
            continue
        }
        const attrMatch = /^[\w-]+/.exec(text.slice(i))
        if (attrMatch === null) {
            i += 1
            continue
        }
        const attribute = attrMatch[0]
        i += attribute.length
        while (i < text.length && /\s/.test(text[i] ?? '')) i += 1
        if (text[i] !== '=') continue
        i += 1
        while (i < text.length && /\s/.test(text[i] ?? '')) i += 1
        const opener = text[i] ?? ''
        if (opener === '"' || opener === "'") {
            const close = skipQuoted(text, i)
            if (USER_VISIBLE_ATTRIBUTES.has(attribute)) {
                pushFinding(
                    state,
                    i,
                    'jsx-attr',
                    text.slice(i + 1, close),
                    attribute
                )
            }
            i = close + 1
        } else if (opener === '{') {
            const close = matchingBrace(state, i)
            if (USER_VISIBLE_ATTRIBUTES.has(attribute)) {
                for (const literal of resultLiterals(
                    text.slice(i + 1, close)
                )) {
                    pushFinding(state, i, 'jsx-attr', literal, attribute)
                }
            }
            i = close + 1
        } else {
            i += 1
        }
    }
    return { end: text.length, name, selfClosing: true, closing }
}

/** Parses the element at `start`, including children; returns the index past it. */
function parseElement(state: ScanState, start: number): number {
    const { text } = state
    const open = parseTag(state, start)
    if (open.closing || open.selfClosing) return open.end
    let i = open.end
    let textStart = i
    const emitText = (from: number, to: number): void => {
        if (to > from)
            pushFinding(state, from, 'jsx-text', text.slice(from, to))
    }
    while (i < text.length) {
        const char = text[i] ?? ''
        if (char === '{') {
            emitText(textStart, i)
            const close = matchingBrace(state, i)
            for (const literal of resultLiterals(text.slice(i + 1, close))) {
                pushFinding(state, i, 'jsx-expr', literal)
            }
            i = close + 1
            textStart = i
        } else if (char === '<') {
            const next = text[i + 1] ?? ''
            if (next === '/') {
                emitText(textStart, i)
                return parseTag(state, i).end
            }
            if (/[A-Za-z>]/.test(next)) {
                emitText(textStart, i)
                i = parseElement(state, i)
                textStart = i
            } else {
                i += 1
            }
        } else {
            i += 1
        }
    }
    emitText(textStart, i)
    return i
}

function scanSource(source: LiteralSource): readonly LiteralFinding[] {
    const text = blankComments(source.content)
    const state: ScanState = {
        file: normalizePath(source.file),
        text,
        starts: lineStartsOf(text),
        findings: [],
    }
    let i = 0
    while (i < text.length) {
        const char = text[i] ?? ''
        if (char === "'" || char === '"') {
            i = skipQuoted(text, i) + 1
        } else if (char === '`') {
            i = skipTemplate(text, i)
        } else if (char === '<' && isJsxStart(text, i)) {
            i = parseElement(state, i)
        } else {
            i += 1
        }
    }
    return state.findings
}

function compareText(a: string, b: string): number {
    if (a < b) return -1
    if (a > b) return 1
    return 0
}

/** Every literal-copy finding in the supplied sources, deterministic order. Pure. */
export function scanLiterals(
    sources: readonly LiteralSource[]
): readonly LiteralFinding[] {
    const findings: LiteralFinding[] = []
    for (const source of sources) {
        const file = normalizePath(source.file)
        if (isTestFile(file)) continue
        findings.push(...scanSource({ file, content: source.content }))
    }
    return findings.sort(
        (a, b) =>
            compareText(a.file, b.file) ||
            a.line - b.line ||
            compareText(a.kind, b.kind) ||
            compareText(a.literal, b.literal)
    )
}

function walk(dir: string, out: string[] = []): string[] {
    if (!existsSync(dir)) return out
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (SKIP_DIRS.has(entry.name)) continue
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path, out)
        else out.push(path)
    }
    return out
}

/** The repo root, resolved from this module (`apps/dashboard/src/i18n/`). */
export function repoRoot(): string {
    return resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../..')
}

function readFiles(
    root: string,
    files: readonly string[],
    keep: (file: string) => boolean
): readonly LiteralSource[] {
    return files
        .filter(keep)
        .sort()
        .map((path) => ({
            file: normalizePath(relative(root, path)),
            content: readFileSync(path, 'utf8'),
        }))
}

/**
 * Every `.tsx` screen the literal scan covers: dashboard `app/components/
 * domains/lib` plus the setup app, minus tests and the i18n tree itself.
 */
export function readLiteralScanSources(
    root: string = repoRoot()
): readonly LiteralSource[] {
    const dashboard = ['app', 'components', 'domains', 'lib'].flatMap((dir) =>
        walk(join(root, DASHBOARD_SRC, dir))
    )
    const setup = walk(join(root, SETUP_SRC))
    return readFiles(root, [...dashboard, ...setup], (path) => {
        const file = normalizePath(relative(root, path))
        return (
            path.endsWith('.tsx') &&
            !isTestFile(file) &&
            !file.startsWith('apps/dashboard/src/i18n/')
        )
    })
}

/**
 * Every source a catalogue key may be used from: dashboard and setup `.ts`/`.tsx`
 * minus tests and minus the catalogs themselves (a key cannot count its own
 * definition as a use) and minus this module and its allowlist/spec (gate
 * machinery, not product code).
 */
export function readUsageSources(
    root: string = repoRoot()
): readonly LiteralSource[] {
    const files = [
        ...walk(join(root, DASHBOARD_SRC)),
        ...walk(join(root, SETUP_SRC)),
    ]
    const excluded = new Set([
        'apps/dashboard/src/i18n/messages/en.ts',
        'apps/dashboard/src/i18n/messages/de.ts',
        'apps/dashboard/src/i18n/messages/literal-allowlist.ts',
        'apps/dashboard/src/i18n/literal-scan.ts',
    ])
    return readFiles(root, files, (path) => {
        const file = normalizePath(relative(root, path))
        return (
            /\.(?:ts|tsx)$/.test(path) &&
            !isTestFile(file) &&
            !excluded.has(file)
        )
    })
}

/**
 * The catalogue keys the supplied sources use: a quoted mention of the key
 * (`t('nav.board')`, a `labelKey: 'nav.board'` in nav data, …), or a key under a
 * dynamic prefix a template builds at runtime (`t(\`locale.${option}\`` covers
 * `locale.en`/`locale.de`). Comments are blanked first, so a key named only in
 * prose does not count as used.
 */
export function findUsedMessageKeys(
    sources: readonly LiteralSource[],
    keys: readonly string[]
): ReadonlySet<string> {
    const mentioned = new Set<string>()
    const prefixes = new Set<string>()
    for (const source of sources) {
        const text = blankComments(source.content)
        for (const match of text.matchAll(/'([^'\n]*)'|"([^"\n]*)"/g)) {
            mentioned.add(match[1] ?? match[2] ?? '')
        }
        for (const match of text.matchAll(/`([A-Za-z0-9_.]+)\$\{/g)) {
            if ((match[1] ?? '').includes('.')) prefixes.add(match[1] ?? '')
        }
    }
    const used = new Set<string>()
    for (const key of keys) {
        if (mentioned.has(key)) {
            used.add(key)
        } else if ([...prefixes].some((prefix) => key.startsWith(prefix))) {
            used.add(key)
        }
    }
    return used
}
