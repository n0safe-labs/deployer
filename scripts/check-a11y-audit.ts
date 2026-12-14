#!/usr/bin/env bun
/**
 * Fail on NEW accessibility violations in built HTML or, when no build is
 * present, in dashboard/setup TSX sources.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * `tooling/config-eslint-org/src/nextjs.ts` enforces the jsx-a11y rule set at
 * `error` where it is clean and keeps known debt in a warn-only backlog whose
 * ceiling is `JSX_A11Y_BACKLOG_FROZEN`. That ratchet is per lint *rule*, not
 * per site: it cannot see a missing `<main>` landmark in built pages, a
 * heading outline that skips a level, a duplicate `id` in rendered HTML, or a
 * native control whose label wiring exists only in a branch the linter did
 * not analyse. This script is the site-level companion: an exact, counted
 * backlog of the violations present today, where any new site fails and the
 * backlog may only shrink. The review bar itself is
 * `docs/design/accessibility.md`; this script does not replace it.
 *
 * ── MODES ───────────────────────────────────────────────────────────────────
 * - Built HTML (exact-ish): when a directory of `.html` files is found
 *   (`--html-dir`, `$A11Y_AUDIT_HTML_DIR`, or the first candidate below that
 *   contains HTML), each page is scanned directly. Per page this proves:
 *   `<html lang>`, a `<main>` landmark, exactly one `<h1>`, no skipped
 *   heading levels, no empty headings, image `alt`, labelled form controls,
 *   named buttons/links, titled iframes, unique ids, no positive
 *   `tabindex`, no `autofocus`, and no inline `onkeydown` that blocks Tab.
 *   Scanning is regex/DOM-free, so it is exact about the attributes it can
 *   see in static markup and blind to anything client JS injects later.
 * - Source fallback (heuristic): with no built HTML (the CI `checks` job and
 *   a fresh worktree), `apps/dashboard/src` and `apps/setup/src` `.tsx` files
 *   are scanned for the same rules where they are source-detectable. It is
 *   honest about its limits, documented per rule below: component-wrapped
 *   controls (`<Input>`, `Field`, …) are out of scope for the form-control
 *   rule, per-file `<h1>` counts are not flagged (conditional branches render
 *   one at a time), and the `<main>` check is set-level only — it proves a
 *   landmark exists somewhere in the shell sources, never that every route
 *   renders one. Only built HTML proves that.
 * - Contrast tokens are DELEGATED, not duplicated: raw hex, colour functions,
 *   palette classes and arbitrary px are `scripts/check-design-tokens.ts`
 *   (`hex` / `color-function` / `palette` / `arbitrary-px`). This script emits
 *   no contrast findings of its own.
 *
 * ── THE BACKLOG IS A RATCHET ────────────────────────────────────────────────
 * `scripts/a11y-audit-backlog.json` records, per file and rule, the exact
 * snippet-key (the normalised opening-tag snippet, or a rule-specific key)
 * and how many sites carry it — the same shape as the design-token baseline.
 * Moving a line is not drift; swapping one snippet for another is.
 * - Default: compare with the backlog. A new finding prints `file:line  rule
 *   match` and exits 1. Equal or fewer exits 0; fewer prints a shrink notice
 *   telling you to run `--update`.
 * - `--report`: print every finding and per-rule counts, exit 0 (inventory).
 * - `--update`: rewrite the backlog to the current findings, but REFUSE
 *   (exit 1) when that would grow the backlog — a new snippet-key site that
 *   is not in the old backlog. Growing it requires `--accept-growth`, the
 *   deliberate human-ceiling edit that mirrors `JSX_A11Y_BACKLOG_FROZEN`:
 *   review every new line, then accept it on purpose, never by accident.
 *
 * Usage: `bun scripts/check-a11y-audit.ts [--report | --update [--accept-growth]] [--source | --html-dir <path>]`
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { blankComments } from './check-design-tokens'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const BASELINE = 'scripts/a11y-audit-backlog.json'
const FALLBACK_BASELINE = join(ROOT, BASELINE)
const SOURCE_ROOTS = ['apps/dashboard/src', 'apps/setup/src'] as const
const HTML_CANDIDATES = [
    'apps/dashboard/.next/server/app',
    'apps/dashboard/.next/exported',
    'apps/dashboard/out',
] as const
const SOURCE_FILE = /\.tsx$/
const HTML_FILE = /\.html?$/
const SKIP_DIRS = new Set([
    'node_modules',
    'dist',
    '.next',
    '.turbo',
    'coverage',
    'generated',
    '__generated__',
    'vendor',
])
const TEST_FILE =
    /(?:^|\/)(?:__tests__|__fixtures__|test|e2e)\/|\.(?:spec|test)\.[^./]+$/

export type A11yAuditMode = 'html' | 'source'

export type A11yRule =
    | 'html-lang-missing'
    | 'main-landmark-missing'
    | 'missing-h1'
    | 'multiple-h1'
    | 'heading-level-skipped'
    | 'heading-empty'
    | 'img-missing-alt'
    | 'form-control-missing-name'
    | 'button-missing-name'
    | 'anchor-missing-name'
    | 'iframe-missing-title'
    | 'duplicate-id'
    | 'positive-tabindex'
    | 'autofocus'
    | 'keyboard-tab-blocked'

const ALL_RULES: readonly A11yRule[] = [
    'html-lang-missing',
    'main-landmark-missing',
    'missing-h1',
    'multiple-h1',
    'heading-level-skipped',
    'heading-empty',
    'img-missing-alt',
    'form-control-missing-name',
    'button-missing-name',
    'anchor-missing-name',
    'iframe-missing-title',
    'duplicate-id',
    'positive-tabindex',
    'autofocus',
    'keyboard-tab-blocked',
]

export interface A11ySource {
    /** Repo-relative path for sources; page path for HTML. */
    readonly file: string
    readonly content: string
}

export interface A11yFinding {
    readonly file: string
    readonly line: number
    readonly column: number
    readonly rule: A11yRule
    readonly match: string
    readonly mode: A11yAuditMode
}

export interface A11yBaseline {
    readonly version: 1
    /** file → rule → snippet-key → allowed site count. */
    readonly counts: Readonly<
        Record<
            string,
            Readonly<
                Partial<Record<A11yRule, Readonly<Record<string, number>>>>
            >
        >
    >
}

export interface A11yShrink {
    readonly file: string
    readonly rule: A11yRule
    readonly match: string
    readonly allowed: number
    readonly actual: number
}

export interface A11yDrift {
    readonly added: readonly A11yFinding[]
    /** Backlog entries whose site count dropped (stale entries included). */
    readonly shrunk: readonly A11yShrink[]
}

export interface A11yUpdatePlan {
    readonly action: 'write' | 'refuse'
    readonly baseline: A11yBaseline
    readonly added: readonly A11yFinding[]
    readonly shrunk: readonly A11yShrink[]
    readonly reason: string
}

function normalizePath(file: string): string {
    return file.replace(/\\/g, '/').replace(/^\.\//, '')
}

function compareText(a: string, b: string): number {
    if (a < b) return -1
    if (a > b) return 1
    return 0
}

function collapse(value: string): string {
    return value.replace(/\s+/g, ' ').trim()
}

function snippetOf(rawName: string, attrs: string): string {
    const joined = collapse(`<${rawName}${attrs === '' ? '' : ` ${attrs}`}>`)
    return joined.length > 160 ? `${joined.slice(0, 157)}...` : joined
}

// ── Tiny opening-tag scanner (DOM-free, dependency-free) ────────────────────
// Walks `<name attr…>` spans honouring quotes and `{…}` nesting, so an arrow
// function's `=>` or a `>` inside an expression never ends a tag early. It
// does not parse JS: a `<` comparison that is not followed by a tag name is
// skipped, and attribute *values* are read with small targeted helpers. Every
// consumer of this scanner is therefore a heuristic over static markup — the
// one place it is exact is built HTML, where the markup is the product.

interface OpeningTag {
    readonly rawName: string
    readonly name: string
    readonly attrs: string
    readonly start: number
    readonly end: number
    readonly selfClosing: boolean
}

function scanOpeningTags(code: string): readonly OpeningTag[] {
    const tags: OpeningTag[] = []
    let i = 0
    while (i < code.length) {
        const lt = code.indexOf('<', i)
        if (lt === -1) break
        const nameMatch = /^[A-Za-z][A-Za-z0-9.-]*/.exec(code.slice(lt + 1))
        if (nameMatch === null) {
            i = lt + 1
            continue
        }
        const rawName = nameMatch[0]
        let j = lt + 1 + rawName.length
        let depth = 0
        let quote: string | null = null
        let end = -1
        while (j < code.length) {
            const char = code[j] ?? ''
            if (quote !== null) {
                if (char === '\\') j += 1
                else if (char === quote) quote = null
            } else if (char === '"' || char === "'" || char === '`') {
                quote = char
            } else if (char === '{') {
                depth += 1
            } else if (char === '}') {
                depth = Math.max(0, depth - 1)
            } else if (char === '>' && depth === 0) {
                end = j
                break
            }
            j += 1
        }
        if (end === -1) break
        const inner = code.slice(lt + 1 + rawName.length, end)
        const selfClosing = /\/\s*$/.test(inner)
        tags.push({
            rawName,
            name: rawName.toLowerCase(),
            attrs: (selfClosing ? inner.replace(/\/\s*$/, '') : inner).trim(),
            start: lt,
            end: end + 1,
            selfClosing,
        })
        i = end + 1
    }
    return tags
}

function hasAttr(attrs: string, name: string): boolean {
    return new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(attrs)
}

function hasSpread(attrs: string): boolean {
    return attrs.includes('{...')
}

function rawAttrToken(attrs: string, name: string): string | undefined {
    const pattern = new RegExp(
        `(?<![\\w-])${name}\\s*=\\s*(\"(?:[^\"\\\\]|\\\\.)*\"|'(?:[^'\\\\]|\\\\.)*'|\\{(?:[^{}]|\\{[^{}]*\\})*\\})`
    )
    return pattern.exec(attrs)?.[1]
}

/** Raw attribute value: quoted text without quotes, `{expr}` trimmed, else undefined. */
function attrValue(attrs: string, name: string): string | undefined {
    const raw = rawAttrToken(attrs, name)
    if (raw === undefined) return undefined
    if (raw.startsWith('{')) return raw.slice(1, -1).trim()
    return raw.slice(1, -1)
}

/** Static string value of an attribute, when it is one (`"x"`, `'x'`, `{'x'}`). */
function staticAttrValue(attrs: string, name: string): string | undefined {
    const raw = rawAttrToken(attrs, name)
    if (raw === undefined) return undefined
    if (raw.startsWith('{')) {
        const inner = raw.slice(1, -1).trim()
        const quoted =
            /^'([\s\S]*)'$/.exec(inner) ?? /^"([\s\S]*)"$/.exec(inner)
        return quoted?.[1]
    }
    return raw.slice(1, -1)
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

function columnAt(
    starts: readonly number[],
    line: number,
    index: number
): number {
    return index - (starts[line - 1] ?? 0) + 1
}

function blankHtmlComments(source: string): string {
    return source.replace(/<!--[\s\S]*?-->/g, (comment) =>
        comment.replace(/[^\n]/g, ' ')
    )
}

/** Body of the first `</tag>` after `from` (nested same-tags are invalid HTML here). */
function bodyUntilClose(code: string, from: number, tag: string): string {
    const close = code.indexOf(`</${tag}>`, from)
    return close === -1 ? code.slice(from) : code.slice(from, close)
}

/**
 * Does an element body carry an accessible name? Text counts; a `{label}` /
 * `{t('…')}` expression counts; an icon-only body (`<Icon aria-hidden />`)
 * does not. An `<img alt="…">` inside counts. Deliberately conservative: any
 * expression that is not a bare icon reference is treated as content, which
 * keeps false positives near zero at the cost of missing exotic icon vars.
 */
function hasAccessibleContent(body: string): boolean {
    for (const img of scanOpeningTags(body)) {
        if (img.name === 'img') {
            const alt = staticAttrValue(img.attrs, 'alt')
            if (alt !== undefined && alt.trim() !== '') return true
            if (
                hasAttr(img.attrs, 'alt') &&
                attrValue(img.attrs, 'alt') !== undefined
            )
                return true
        }
    }
    const expressions: string[] = []
    const withoutExpressions = body.replace(/\{[^{}]*\}/g, (expr) => {
        expressions.push(expr.slice(1, -1))
        return ' '
    })
    const text = withoutExpressions.replace(/<[^>]*>/g, ' ')
    if (/[A-Za-z0-9]/.test(text)) return true
    for (const expr of expressions) {
        const inner = expr.replace(/<[^>]*>/g, ' ').trim()
        if (inner === '') continue
        if (/['"`][^'"`]*[A-Za-z0-9][^'"`]*['"`]/.test(inner)) return true
        const identifier = /^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)/.exec(
            inner
        )
        if (identifier !== null) {
            const leaf = (identifier[1] ?? '').split('.').pop() ?? ''
            if (!/icon/i.test(leaf) && leaf !== '') return true
        }
    }
    return false
}

function hasAriaName(attrs: string): boolean {
    return hasAttr(attrs, 'aria-label') || hasAttr(attrs, 'aria-labelledby')
}

/**
 * Source-only: an immediately-wrapping component that carries the name, as
 * in `<IconButton aria-label="…" asChild><a …><Icon/></a></IconButton>` where
 * the primitive forwards its props onto the child. Only the direct parent —
 * an opening tag followed by nothing but whitespace before this tag — counts.
 */
function parentHasAriaName(code: string, tag: OpeningTag): boolean {
    const from = Math.max(0, tag.start - 4000)
    const before = code.slice(from, tag.start)
    const parents = scanOpeningTags(before)
    const parent = parents[parents.length - 1]
    if (parent === undefined) return false
    if (before.slice(parent.end).trim() !== '') return false
    return hasAriaName(parent.attrs)
}

interface LabelInfo {
    readonly staticFors: ReadonlySet<string>
    readonly exprFors: ReadonlySet<string>
    readonly spans: readonly { readonly start: number; readonly end: number }[]
}

function collectLabels(
    tags: readonly OpeningTag[],
    code: string,
    mode: A11yAuditMode
): LabelInfo {
    const staticFors = new Set<string>()
    const exprFors = new Set<string>()
    const spans: { start: number; end: number }[] = []
    const forAttr = mode === 'source' ? 'htmlFor' : 'for'
    for (const tag of tags) {
        if (tag.name !== 'label') continue
        const value = attrValue(tag.attrs, forAttr)
        if (value !== undefined) {
            const staticValue = staticAttrValue(tag.attrs, forAttr)
            if (staticValue !== undefined) staticFors.add(staticValue)
            else exprFors.add(collapse(value))
        }
        if (!tag.selfClosing) {
            const close = code.indexOf('</label>', tag.end)
            spans.push({
                start: tag.end,
                end: close === -1 ? code.length : close,
            })
        }
    }
    return { staticFors, exprFors, spans }
}

function controlHasName(
    tag: OpeningTag,
    labels: LabelInfo,
    mode: A11yAuditMode
): boolean {
    const attrs = tag.attrs
    if (hasAriaName(attrs)) return true
    const idAttr = 'id'
    const staticId = staticAttrValue(attrs, idAttr)
    if (staticId !== undefined && labels.staticFors.has(staticId)) return true
    const exprId = attrValue(attrs, idAttr)
    if (exprId !== undefined && labels.exprFors.has(collapse(exprId)))
        return true
    if (
        labels.spans.some(
            (span) => tag.start >= span.start && tag.start < span.end
        )
    )
        return true
    if (tag.name === 'input') {
        const type = (staticAttrValue(attrs, 'type') ?? '').toLowerCase()
        if (type === 'hidden') return true
        if (
            (type === 'submit' || type === 'button' || type === 'reset') &&
            hasAttr(attrs, 'value')
        )
            return true
    }
    void mode
    return false
}

function staticTabIndex(
    attrs: string,
    mode: A11yAuditMode
): number | undefined {
    const names =
        mode === 'source' ? ['tabIndex', 'tabindex'] : ['tabindex', 'tabIndex']
    for (const name of names) {
        if (!hasAttr(attrs, name)) continue
        const value = attrValue(attrs, name)
        if (value === undefined) return undefined
        const trimmed = value.trim()
        if (/^-?\d+$/.test(trimmed)) return Number.parseInt(trimmed, 10)
        const quoted = staticAttrValue(attrs, name)
        if (quoted !== undefined && /^-?\d+$/.test(quoted.trim()))
            return Number.parseInt(quoted.trim(), 10)
        return undefined
    }
    return undefined
}

function blocksTab(attrs: string, mode: A11yAuditMode): string | undefined {
    const names =
        mode === 'source'
            ? ['onKeyDown', 'onKeyUp']
            : ['onkeydown', 'onkeyup', 'onKeyDown', 'onKeyUp']
    for (const name of names) {
        if (!hasAttr(attrs, name)) continue
        const value = attrValue(attrs, name) ?? attrs
        const mentionsTab = /['"`]Tab['"`]/.test(value)
        const prevents = value.includes('preventDefault')
        if (mentionsTab && prevents) return name
    }
    return undefined
}

const HEADING = /^h([1-6])$/

function auditContent(
    source: A11ySource,
    mode: A11yAuditMode,
    includePageRules: boolean
): A11yFinding[] {
    const file = normalizePath(source.file)
    const code =
        mode === 'source'
            ? blankComments(source.content, false)
            : blankHtmlComments(source.content)
    const starts = lineStartsOf(code)
    const tags = scanOpeningTags(code)
    const labels = collectLabels(tags, code, mode)
    const findings: A11yFinding[] = []
    const push = (
        tag: OpeningTag | undefined,
        rule: A11yRule,
        match: string,
        index?: number
    ): void => {
        const at = index ?? tag?.start ?? 0
        const line = lineAt(starts, at)
        findings.push({
            file,
            line,
            column: columnAt(starts, line, at),
            rule,
            match,
            mode,
        })
    }

    let previousHeading: number | undefined
    let h1Count = 0
    let seenMain = false
    const staticIds = new Map<string, number>()

    for (const tag of tags) {
        const snippet = snippetOf(tag.rawName, tag.attrs)
        // In sources only a lowercase raw name is a native element; a
        // capitalised `<Select>`/`<Input>` is a component whose internal
        // labelling this scanner cannot see (and must not guess at).
        const isNative = mode === 'html' || tag.rawName === tag.name

        if (isNative && tag.name === 'html' && !hasAttr(tag.attrs, 'lang')) {
            push(tag, 'html-lang-missing', snippet)
        }
        if (
            (isNative && tag.name === 'main') ||
            staticAttrValue(tag.attrs, 'role')?.toLowerCase() === 'main'
        ) {
            seenMain = true
        }

        const heading = isNative ? HEADING.exec(tag.name) : null
        if (heading !== null) {
            const level = Number.parseInt(heading[1] ?? '0', 10)
            if (level === 1) {
                h1Count += 1
                if (includePageRules && h1Count > 1) {
                    push(tag, 'multiple-h1', snippet)
                }
            }
            if (previousHeading !== undefined && level > previousHeading + 1) {
                push(
                    tag,
                    'heading-level-skipped',
                    `h${String(previousHeading)}->h${String(level)}`
                )
            }
            previousHeading = level
            if (
                !tag.selfClosing &&
                !hasAccessibleContent(bodyUntilClose(code, tag.end, tag.name))
            ) {
                push(tag, 'heading-empty', snippet)
            }
        }

        if (
            (isNative && tag.name === 'img') ||
            (mode === 'source' && tag.rawName === 'Image')
        ) {
            if (!hasAttr(tag.attrs, 'alt'))
                push(tag, 'img-missing-alt', snippet)
        }

        if (isNative && tag.name === 'iframe') {
            const title = attrValue(tag.attrs, 'title')
            if (title === undefined || title.trim() === '') {
                push(tag, 'iframe-missing-title', snippet)
            }
        }

        if (
            isNative &&
            (tag.name === 'input' ||
                tag.name === 'select' ||
                tag.name === 'textarea')
        ) {
            // A spread may carry the label wiring from elsewhere; the source
            // heuristic cannot prove either way, so it stays silent.
            if (!hasSpread(tag.attrs) && !controlHasName(tag, labels, mode)) {
                push(tag, 'form-control-missing-name', snippet)
            }
        }

        if (isNative && tag.name === 'button' && !hasSpread(tag.attrs)) {
            const body = tag.selfClosing
                ? ''
                : bodyUntilClose(code, tag.end, 'button')
            if (
                !hasAriaName(tag.attrs) &&
                !(mode === 'source' && parentHasAriaName(code, tag)) &&
                !hasAccessibleContent(body)
            ) {
                push(tag, 'button-missing-name', snippet)
            }
        }

        if (
            isNative &&
            tag.name === 'a' &&
            !hasSpread(tag.attrs) &&
            hasAttr(tag.attrs, 'href')
        ) {
            const body = tag.selfClosing
                ? ''
                : bodyUntilClose(code, tag.end, 'a')
            if (
                !hasAriaName(tag.attrs) &&
                !(mode === 'source' && parentHasAriaName(code, tag)) &&
                !hasAccessibleContent(body)
            ) {
                push(tag, 'anchor-missing-name', snippet)
            }
        }

        const staticId = staticAttrValue(tag.attrs, 'id')
        if (staticId !== undefined && staticId !== '') {
            const count = staticIds.get(staticId) ?? 0
            if (count >= 1) push(tag, 'duplicate-id', staticId)
            staticIds.set(staticId, count + 1)
        }

        const tabIndex = staticTabIndex(tag.attrs, mode)
        if (tabIndex !== undefined && tabIndex > 0) {
            push(tag, 'positive-tabindex', snippet)
        }

        const autofocusAttr = mode === 'source' ? 'autoFocus' : 'autofocus'
        if (
            hasAttr(tag.attrs, autofocusAttr) ||
            (mode === 'html' && hasAttr(tag.attrs, 'autoFocus'))
        ) {
            push(tag, 'autofocus', 'autoFocus')
        }

        const tabBlocker = blocksTab(tag.attrs, mode)
        if (tabBlocker !== undefined) {
            push(tag, 'keyboard-tab-blocked', `${tabBlocker}:Tab`)
        }
    }

    if (includePageRules) {
        if (h1Count === 0) push(undefined, 'missing-h1', 'no <h1>', 0)
        if (!seenMain) push(undefined, 'main-landmark-missing', 'no <main>', 0)
    }

    return findings
}

function sortFindings(
    findings: readonly A11yFinding[]
): readonly A11yFinding[] {
    return [...findings].sort(
        (a, b) =>
            compareText(a.file, b.file) ||
            a.line - b.line ||
            a.column - b.column ||
            compareText(a.rule, b.rule) ||
            compareText(a.match, b.match)
    )
}

/** Exact-ish audit of built pages. Pure: tests pass fixtures. */
export function auditHtmlSources(
    sources: readonly A11ySource[]
): readonly A11yFinding[] {
    const findings: A11yFinding[] = []
    for (const source of sources) {
        findings.push(...auditContent(source, 'html', true))
    }
    return sortFindings(findings)
}

/**
 * Heuristic audit of TSX sources. Pure: tests pass fixtures, the CLI passes
 * the real dashboard + setup trees. Per-page rules (`missing-h1`,
 * `multiple-h1`, per-page `<main>`) are deliberately not emitted here; the
 * `<main>` check below is set-level only (see the header).
 */
export function auditSourceSources(
    sources: readonly A11ySource[]
): readonly A11yFinding[] {
    const findings: A11yFinding[] = []
    let anyMain = false
    for (const source of sources) {
        findings.push(...auditContent(source, 'source', false))
        const code = blankComments(source.content, false)
        if (
            /<main[\s>]/.test(code) ||
            /\brole=(?:"main"|\{\s*['"]main['"]\s*\})/.test(code)
        ) {
            anyMain = true
        }
    }
    if (!anyMain && sources.length > 0) {
        const sorted = [...sources].sort((a, b) => compareText(a.file, b.file))
        const layout =
            sorted.find((source) =>
                normalizePath(source.file).endsWith('/app/layout.tsx')
            ) ?? sorted[0]
        if (layout !== undefined) {
            const code = blankComments(layout.content, false)
            const htmlIndex = code.indexOf('<html')
            const before = htmlIndex === -1 ? '' : code.slice(0, htmlIndex)
            const line = before.split('\n').length
            findings.push({
                file: normalizePath(layout.file),
                line,
                column: 1,
                rule: 'main-landmark-missing',
                match: 'no <main> in sources',
                mode: 'source',
            })
        }
    }
    return sortFindings(findings)
}

function walk(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (SKIP_DIRS.has(entry.name)) continue
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path, out)
        else out.push(path)
    }
    return out
}

function countHtmlFiles(dir: string): number {
    if (!existsSync(dir)) return 0
    return walk(dir).filter((path) => HTML_FILE.test(path)).length
}

/**
 * Built-HTML directory for auto mode: first candidate holding at least one
 * HTML file. `undefined` means "no build present" — the source fallback.
 */
export function findBuiltHtmlDir(
    root: string = ROOT
): { readonly dir: string; readonly relativeDir: string } | undefined {
    for (const candidate of HTML_CANDIDATES) {
        const dir = join(root, candidate)
        if (countHtmlFiles(dir) > 0) return { dir, relativeDir: candidate }
    }
    return undefined
}

export function readSourceSources(root: string = ROOT): readonly A11ySource[] {
    const files: string[] = []
    for (const dir of SOURCE_ROOTS) {
        const base = join(root, dir)
        if (existsSync(base)) files.push(...walk(base))
    }
    return files
        .filter(
            (path) =>
                SOURCE_FILE.test(path) &&
                !TEST_FILE.test(normalizePath(relative(root, path)))
        )
        .sort()
        .map((path) => ({
            file: normalizePath(relative(root, path)),
            content: readFileSync(path, 'utf8'),
        }))
}

export function readHtmlSources(
    dir: string,
    root: string = ROOT
): readonly A11ySource[] {
    return walk(dir)
        .filter((path) => HTML_FILE.test(path))
        .sort()
        .map((path) => {
            const rel = relative(root, path)
            return {
                file: normalizePath(rel.startsWith('..') ? path : rel),
                content: readFileSync(path, 'utf8'),
            }
        })
}

function sortedCounts(
    counts: Record<string, Partial<Record<A11yRule, Record<string, number>>>>
): Record<string, Partial<Record<A11yRule, Record<string, number>>>> {
    const result: Record<
        string,
        Partial<Record<A11yRule, Record<string, number>>>
    > = {}
    for (const file of Object.keys(counts).sort(compareText)) {
        const rules = counts[file] ?? {}
        const sortedRules: Partial<Record<A11yRule, Record<string, number>>> =
            {}
        for (const rule of ALL_RULES) {
            const values = rules[rule]
            if (values === undefined) continue
            const sortedValues: Record<string, number> = {}
            for (const value of Object.keys(values).sort(compareText)) {
                sortedValues[value] = values[value] ?? 0
            }
            sortedRules[rule] = sortedValues
        }
        result[file] = sortedRules
    }
    return result
}

/** The backlog the current findings would produce. `--update` writes this. */
export function baselineFromFindings(
    findings: readonly A11yFinding[]
): A11yBaseline {
    const counts: Record<
        string,
        Partial<Record<A11yRule, Record<string, number>>>
    > = {}
    for (const finding of findings) {
        const rules = (counts[finding.file] ??= {})
        const values = (rules[finding.rule] ??= {})
        values[finding.match] = (values[finding.match] ?? 0) + 1
    }
    return { version: 1, counts: sortedCounts(counts) }
}

function isCount(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

/** Parse and validate a backlog document. Throws on a malformed file. */
export function parseBaseline(text: string, source = BASELINE): A11yBaseline {
    const parsed: unknown = JSON.parse(text)
    if (
        typeof parsed !== 'object' ||
        parsed === null ||
        (parsed as { version?: unknown }).version !== 1
    ) {
        throw new Error(`${source}: expected a version-1 backlog`)
    }
    const raw = (parsed as { counts?: unknown }).counts
    if (typeof raw !== 'object' || raw === null) {
        throw new Error(`${source}: expected a "counts" object`)
    }
    const counts: Record<
        string,
        Partial<Record<A11yRule, Record<string, number>>>
    > = {}
    for (const [file, rules] of Object.entries(
        raw as Record<string, unknown>
    )) {
        if (typeof rules !== 'object' || rules === null) {
            throw new Error(`${source}: counts for ${file} must be an object`)
        }
        const parsedRules: Partial<Record<A11yRule, Record<string, number>>> =
            {}
        for (const [rule, values] of Object.entries(
            rules as Record<string, unknown>
        )) {
            if (!ALL_RULES.includes(rule as A11yRule)) {
                throw new Error(`${source}: unknown rule ${rule} in ${file}`)
            }
            if (typeof values !== 'object' || values === null) {
                throw new Error(`${source}: ${file}/${rule} must be an object`)
            }
            const parsedValues: Record<string, number> = {}
            for (const [value, count] of Object.entries(
                values as Record<string, unknown>
            )) {
                if (!isCount(count)) {
                    throw new Error(
                        `${source}: ${file}/${rule}/${value} must be a non-negative integer`
                    )
                }
                parsedValues[value] = count
            }
            parsedRules[rule as A11yRule] = parsedValues
        }
        counts[file] = parsedRules
    }
    return { version: 1, counts: sortedCounts(counts) }
}

function allowedCount(baseline: A11yBaseline, finding: A11yFinding): number {
    return baseline.counts[finding.file]?.[finding.rule]?.[finding.match] ?? 0
}

/**
 * Compare findings with the backlog. Counts keyed by file/rule/snippet-key,
 * not line: moving a line is not drift, swapping a snippet is. `added` is
 * what fails the gate (growth); `shrunk` — including fully stale entries
 * whose sites are gone — is informational and asks for `--update`.
 */
export function compareFindings(
    findings: readonly A11yFinding[],
    baseline: A11yBaseline
): A11yDrift {
    const groups = new Map<
        string,
        { finding: A11yFinding; entries: A11yFinding[] }
    >()
    for (const finding of findings) {
        const key = `${finding.file}\u0000${finding.rule}\u0000${finding.match}`
        const group = groups.get(key)
        if (group === undefined)
            groups.set(key, { finding, entries: [finding] })
        else group.entries.push(finding)
    }

    const added: A11yFinding[] = []
    for (const { finding, entries } of groups.values()) {
        const allowance = allowedCount(baseline, finding)
        if (entries.length > allowance) added.push(...entries.slice(allowance))
    }

    const shrunk: A11yShrink[] = []
    for (const [file, rules] of Object.entries(baseline.counts)) {
        for (const rule of ALL_RULES) {
            const values = rules[rule]
            if (values === undefined) continue
            for (const [match, allowance] of Object.entries(values)) {
                const actual =
                    groups.get(`${file}\u0000${rule}\u0000${match}`)?.entries
                        .length ?? 0
                if (actual < allowance) {
                    shrunk.push({
                        file,
                        rule,
                        match,
                        allowed: allowance,
                        actual,
                    })
                }
            }
        }
    }

    added.sort(
        (a, b) =>
            compareText(a.file, b.file) ||
            a.line - b.line ||
            a.column - b.column ||
            compareText(a.rule, b.rule) ||
            compareText(a.match, b.match)
    )
    shrunk.sort(
        (a, b) =>
            compareText(a.file, b.file) ||
            compareText(a.rule, b.rule) ||
            compareText(a.match, b.match)
    )
    return { added, shrunk }
}

/**
 * Decide a `--update`. Strict by design: writing a backlog that contains any
 * site the old backlog did not is growth and is refused, unless the caller
 * passes `acceptGrowth` — the human-ceiling edit, mirroring
 * `JSX_A11Y_BACKLOG_FROZEN`. A missing backlog counts as empty, so creating
 * one also needs `--accept-growth` and a review of every line.
 */
export function planBaselineUpdate(
    findings: readonly A11yFinding[],
    existing: A11yBaseline | undefined,
    acceptGrowth: boolean
): A11yUpdatePlan {
    const baseline = baselineFromFindings(findings)
    const drift = compareFindings(
        findings,
        existing ?? { version: 1, counts: {} }
    )
    if (drift.added.length > 0 && !acceptGrowth) {
        return {
            action: 'refuse',
            baseline,
            added: drift.added,
            shrunk: drift.shrunk,
            reason:
                existing === undefined
                    ? `no ${BASELINE} exists yet; creating one with ${String(findings.length)} entr${findings.length === 1 ? 'y' : 'ies'} is growth from empty`
                    : `--update would grow the backlog by ${String(drift.added.length)} new site(s) not in the current backlog`,
        }
    }
    return {
        action: 'write',
        baseline,
        added: drift.added,
        shrunk: drift.shrunk,
        reason:
            drift.added.length > 0
                ? `accept-growth: writing ${String(drift.added.length)} new site(s) into the ceiling`
                : 'shrink or equal: safe to write',
    }
}

function formatFinding(finding: A11yFinding): string {
    return `${finding.file}:${String(finding.line)}:${String(finding.column)}  ${finding.rule}  ${finding.match}`
}

function readBaseline(path: string): A11yBaseline | undefined {
    if (!existsSync(path)) return undefined
    return parseBaseline(readFileSync(path, 'utf8'), BASELINE)
}

function countByRule(
    findings: readonly A11yFinding[]
): Readonly<Record<string, number>> {
    const counts: Record<string, number> = {}
    for (const finding of findings)
        counts[finding.rule] = (counts[finding.rule] ?? 0) + 1
    return counts
}

interface CliOptions {
    readonly update: boolean
    readonly report: boolean
    readonly acceptGrowth: boolean
    readonly source: boolean
    readonly htmlDir: string | undefined
}

function parseArgs(argv: readonly string[]): CliOptions | undefined {
    let update = false
    let report = false
    let acceptGrowth = false
    let source = false
    let htmlDir: string | undefined
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i] ?? ''
        if (arg === '--update') update = true
        else if (arg === '--report') report = true
        else if (arg === '--accept-growth') acceptGrowth = true
        else if (arg === '--source') source = true
        else if (arg === '--html-dir') {
            const value = argv[i + 1]
            if (value === undefined || value.startsWith('--')) {
                console.error('Usage: --html-dir needs a directory path.')
                return undefined
            }
            htmlDir = value
            i += 1
        } else if (arg.startsWith('--html-dir=')) {
            htmlDir = arg.slice('--html-dir='.length)
            if (htmlDir === '') {
                console.error('Usage: --html-dir needs a directory path.')
                return undefined
            }
        } else {
            console.error(
                `Usage: bun scripts/check-a11y-audit.ts [--report | --update [--accept-growth]] [--source | --html-dir <path>]\nUnknown: ${arg}`
            )
            return undefined
        }
    }
    if (update && report) {
        console.error('Choose one of --update or --report, not both.')
        return undefined
    }
    if (acceptGrowth && !update) {
        console.error('--accept-growth only makes sense with --update.')
        return undefined
    }
    if (source && htmlDir !== undefined) {
        console.error('Choose one of --source or --html-dir, not both.')
        return undefined
    }
    return { update, report, acceptGrowth, source, htmlDir }
}

function resolveHtmlDir(
    options: CliOptions
): { readonly dir: string; readonly label: string } | undefined | 'missing' {
    const explicit = options.htmlDir ?? process.env.A11Y_AUDIT_HTML_DIR
    if (explicit !== undefined && explicit !== '') {
        const dir = isAbsolute(explicit) ? explicit : resolve(ROOT, explicit)
        if (countHtmlFiles(dir) === 0) return 'missing'
        return { dir, label: normalizePath(explicit) }
    }
    if (options.source) return undefined
    const found = findBuiltHtmlDir()
    return found === undefined
        ? undefined
        : { dir: found.dir, label: found.relativeDir }
}

function main(argv: readonly string[] = process.argv.slice(2)): number {
    const options = parseArgs(argv)
    if (options === undefined) return 2

    const resolved = resolveHtmlDir(options)
    if (resolved === 'missing') {
        const wanted = options.htmlDir ?? process.env.A11Y_AUDIT_HTML_DIR ?? ''
        console.error(
            `FAIL: no .html files found in ${wanted}. Point --html-dir (or $A11Y_AUDIT_HTML_DIR) at a built/exported HTML directory, or drop it to use the source fallback.`
        )
        return 1
    }

    const findings =
        resolved === undefined
            ? auditSourceSources(readSourceSources())
            : auditHtmlSources(readHtmlSources(resolved.dir))
    const baselinePath = process.env.A11Y_AUDIT_BASELINE ?? FALLBACK_BASELINE

    if (resolved !== undefined) {
        console.log(`a11y-audit mode: html (${resolved.label})`)
    } else {
        console.log(
            'a11y-audit mode: source fallback (no built HTML found; component-wrapped controls and per-route landmarks are not proven — see header)'
        )
    }

    if (options.report) {
        const counts = countByRule(findings)
        if (findings.length === 0) {
            console.log('PASS: no accessibility-audit findings.')
        } else {
            console.log(
                `${String(findings.length)} accessibility-audit finding(s):`
            )
            for (const finding of findings)
                console.log(`  ${formatFinding(finding)}`)
            console.log('Per-rule counts:')
            for (const rule of ALL_RULES) {
                const count = counts[rule] ?? 0
                if (count > 0) console.log(`  ${rule}: ${String(count)}`)
            }
        }
        console.log(
            'Contrast tokens (hex / palette / arbitrary px) are delegated to scripts/check-design-tokens.ts, not duplicated here.'
        )
        return 0
    }

    if (options.update) {
        const existing = readBaseline(baselinePath)
        const plan = planBaselineUpdate(
            findings,
            existing,
            options.acceptGrowth
        )
        if (plan.action === 'refuse') {
            console.error(`FAIL: ${plan.reason}.`)
            for (const finding of plan.added) {
                console.error(`  ${formatFinding(finding)}`)
            }
            console.error(
                '\nThe backlog is a ratchet. Fix the site instead of recording it. Growing the ceiling\nis a deliberate human edit (mirrors JSX_A11Y_BACKLOG_FROZEN): rerun with --accept-growth\nonly after reviewing every new line above.'
            )
            return 1
        }
        writeFileSync(
            baselinePath,
            `${JSON.stringify(
                {
                    $comment:
                        'A11y-audit ratchet. Accessibility violations already in the tree, counted per file/rule/snippet-key. Regenerate with `bun scripts/check-a11y-audit.ts --update` ONLY after shrinking. Growth is refused unless --accept-growth is passed as a deliberate human-ceiling edit (mirrors JSX_A11Y_BACKLOG_FROZEN in tooling/config-eslint-org/src/nextjs.ts).',
                    ...plan.baseline,
                },
                null,
                4
            )}\n`
        )
        const files = Object.keys(plan.baseline.counts).length
        console.log(
            `WROTE ${BASELINE}: ${String(findings.length)} finding(s) in ${String(files)} file(s). (${plan.reason})`
        )
        return 0
    }

    const baseline = readBaseline(baselinePath)
    if (baseline === undefined) {
        console.error(
            `FAIL: ${BASELINE} is missing. Run \`bun scripts/check-a11y-audit.ts --update --accept-growth\` once and review every line.`
        )
        return 1
    }

    const drift = compareFindings(findings, baseline)
    if (drift.added.length > 0) {
        console.error(
            `FAIL: ${String(drift.added.length)} new accessibility-audit finding(s):\n`
        )
        for (const finding of drift.added)
            console.error(`  ${formatFinding(finding)}`)
        console.error(
            '\nThe review bar is docs/design/accessibility.md. Fix the site; the backlog in\nscripts/a11y-audit-backlog.json is a ratchet and may only shrink. Accepting growth\nis a deliberate human-ceiling edit: `bun scripts/check-a11y-audit.ts --update --accept-growth`.'
        )
        return 1
    }

    if (drift.shrunk.length > 0) {
        const fewer = drift.shrunk.reduce(
            (sum, item) => sum + (item.allowed - item.actual),
            0
        )
        console.log(
            `PASS: no new accessibility-audit findings — ${String(findings.length)} recorded, ${String(fewer)} fewer than the backlog.`
        )
        for (const item of drift.shrunk) {
            console.log(
                `  shrank: ${item.file}  ${item.rule}  ${item.match}  ${String(item.allowed)} → ${String(item.actual)}`
            )
        }
        console.log(
            'Run `bun scripts/check-a11y-audit.ts --update` to record the shrink.'
        )
    } else {
        console.log(
            `PASS: no new accessibility-audit findings — ${String(findings.length)} recorded site(s).`
        )
    }
    return 0
}

if (import.meta.main) process.exit(main())
