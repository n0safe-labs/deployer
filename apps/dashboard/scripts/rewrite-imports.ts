#!/usr/bin/env -S bun

/**
 * rewrite-imports.ts — manifest-driven import specifier rewriter.
 *
 * Zero dependencies (node:fs / node:path / node:url only). Used by the
 * dashboard reorganization clusters after physical `git mv` moves: the
 * files have moved, this rewrites the specifiers that pointed at them.
 *
 * Usage:
 *   bun apps/dashboard/scripts/rewrite-imports.ts --manifest <path.json> [--dry-run]
 *   bun apps/dashboard/scripts/rewrite-imports.ts <path.json> [--dry-run]
 *   bun apps/dashboard/scripts/rewrite-imports.ts --manifest <path.json> --root <dashboard-dir>
 *
 * The dashboard root defaults to the parent of this script's directory
 * (scripts/..), so the command works from the repo root or from the
 * dashboard directory. `--root <dir>` overrides it (test fixtures: a
 * directory containing `src/` and optionally `test/`). With no --root,
 * the manifest path is resolved against the caller's working directory.
 *
 * Scan roots: `<dashboard>/src` and `<dashboard>/test` (if present).
 * Extensions: .ts .tsx .js .jsx .mjs .cjs .mts .cts
 *
 * Manifest JSON format:
 *   {
 *     "moves": {
 *       "lib/query-client.ts": "lib/query/query-client.ts"
 *     },
 *     "retarget": {
 *       "lib/humanize.ts": "lib/format/humanize.ts",
 *       "lib/old-ui.ts": { "specifier": "@deployer/ui/dashboard" }
 *     }
 *   }
 *
 * Path normalization (keys and internal values): POSIX paths relative to
 * the dashboard `src/` root, e.g. "lib/query.ts". Also accepted: a leading
 * "src/" ("src/lib/query.ts" -> "lib/query.ts"), a leading "@/" (the
 * tsconfig alias for src/), and a leading "./". Backslashes are treated
 * as separators. Everything is normalized to a src-relative POSIX path.
 *
 * - "moves": old -> new for a physical `git mv` (the file now lives at
 *   new). Values must be src-relative path strings.
 * - "retarget": the old file was deleted or is now aliased elsewhere;
 *   importers must be pointed at the given target.
 *     * string value: a src-relative path (normalized as above), except
 *       a string starting with "@" but NOT "@/" (e.g. "@deployer/ui/x")
 *       is treated as a literal external specifier.
 *     * object value: { "specifier": "<literal>" } — always external.
 *   If the same old path appears in both "moves" and "retarget", the
 *   retarget entry wins.
 *
 * Anchored token scan: a quoted specifier is only eligible for rewriting
 * when it is immediately preceded (allowing whitespace/newlines) by one
 * of: `from`, `import(`, bare `import ` (side-effect import), `vi.mock(`,
 * `vi.doMock(`. The original quote character is preserved. Arbitrary
 * string literals, comments, and template literals are never rewritten.
 *
 * Resolution (against OLD locations, file-before-directory precedence):
 * The old-file set is built from the current files reverse-mapped
 * through "moves" (new -> old), plus every manifest key (moves and
 * retarget keys — this is what lets a deleted shim such as
 * lib/humanize.ts still resolve). For each importer, its OLD
 * src-relative path is the reverse-mapped current path (else itself),
 * and specifiers resolve against that old directory:
 *   "@/..."        -> candidate base is the specifier without "@/"
 *   "./..." "../"  -> resolved against the old importer directory
 *   anything else  -> skipped (bare/absolute/URL specifiers untouched)
 * Candidates are tried in this order and the first one present in the
 * old-file set wins: the base itself if it already carries a known
 * extension, then base + ".ts" | ".tsx" | ".d.ts" | ".js" | ".jsx" |
 * ".mjs" | ".cjs" | ".mts" | ".cts", then the bare base, then
 * base + "/index" + the same extensions, then base + "/index".
 * Because files are tried before directories, "@/lib/query" resolves
 * to lib/query.ts even while a lib/query/ directory also exists; after
 * a manifest move lib/query.ts -> lib/query/index.ts it renders back
 * to "@/lib/query" via index-stripping (intended).
 * If the resolved old target is not in the manifest, the specifier is
 * left unchanged.
 *
 * Rendering (preserving the specifier's kind):
 *   "@/..."  -> "@/" + new target stripped of its extension and any
 *               trailing "/index"
 *   relative -> POSIX relative path from the importer's NEW directory
 *               to the new target (extension and trailing "/index"
 *               stripped), prefixed with "./" unless it starts with
 *               "../"
 *   external retarget -> the literal specifier, verbatim
 * An importer that was itself moved is resolved from its OLD directory
 * but rendered from its NEW directory. Test files (outside src/) keep
 * their dashboard-relative position: "@/..." still resolves into src/,
 * and a relative specifier that crosses into src/ is recognized.
 *
 * Excluded from scanning/writing (matched by src-relative path):
 *   src/routes/index.ts, src/routes/openapi.ts, any file named route.info.ts
 * Excluded files still count as resolution targets.
 *
 * Output is deterministic (files sorted, rewrites in source order).
 * --dry-run prints the per-file rewrite list and totals and writes
 * nothing; without it, only changed files are written.
 */

import {
    existsSync,
    readFileSync,
    readdirSync,
    statSync,
    writeFileSync,
} from 'fs'
import { dirname, join, resolve } from 'path'
import { posix } from 'path'
import { fileURLToPath } from 'url'

const SCAN_EXTENSIONS = [
    '.ts',
    '.tsx',
    '.js',
    '.jsx',
    '.mjs',
    '.cjs',
    '.mts',
    '.cts',
] as const
// Resolution candidate order: files first (spec precedence), then index files.
const CANDIDATE_EXTENSIONS = [
    '.ts',
    '.tsx',
    '.d.ts',
    '.js',
    '.jsx',
    '.mjs',
    '.cjs',
    '.mts',
    '.cts',
] as const

const EXCLUDED_SRC_RELATIVE = new Set(['routes/index.ts', 'routes/openapi.ts'])

type Target =
    { kind: 'internal'; path: string } | { kind: 'external'; specifier: string }

interface Manifest {
    moves: Map<string, string>
    retarget: Map<string, Target>
}

interface FileEntry {
    /** Absolute path on disk. */
    absPath: string
    /** Dashboard-relative POSIX path, e.g. "src/lib/query.ts" or "test/components/a.spec.tsx". */
    dashRel: string
    /** Src-relative POSIX path for files under src/ ("lib/query.ts"); null for test/ files. */
    srcRel: string | null
}

// ---------------------------------------------------------------------------
// Path helpers (all manifest/internal paths are POSIX, src-relative)
// ---------------------------------------------------------------------------

function isKnownExtension(path: string): boolean {
    return (
        SCAN_EXTENSIONS.some((ext) => path.endsWith(ext)) ||
        path.endsWith('.d.ts')
    )
}

/** Strip a known extension (".d.ts" counts as one) from a POSIX path. */
function stripExtension(path: string): string {
    if (path.endsWith('.d.ts')) return path.slice(0, -'.d.ts'.length)
    for (const ext of SCAN_EXTENSIONS) {
        if (path.endsWith(ext)) return path.slice(0, -ext.length)
    }
    return path
}

function stripIndex(path: string): string {
    if (path === 'index') return ''
    if (path.endsWith('/index')) return path.slice(0, -'/index'.length)
    return path
}

function stripExtensionAndIndex(path: string): string {
    return stripIndex(stripExtension(path))
}

/**
 * Normalize a manifest path to a src-relative POSIX path.
 * Accepts an optional leading "@/" (alias), "./", "/" or "src/" prefix.
 */
function normalizeSrcRelative(raw: string, label: string): string {
    if (typeof raw !== 'string' || raw.trim() === '') {
        throw new Error(`${label}: expected a non-empty path string`)
    }
    let p = raw.trim().replace(/\\/g, '/')
    if (p.startsWith('@') && !p.startsWith('@/')) {
        throw new Error(
            `${label}: "${raw}" looks like a bare package specifier; manifest paths must be src-relative (or prefixed with "src/" or "@/")`
        )
    }
    if (p.startsWith('@/')) p = p.slice(2)
    if (p.startsWith('/')) p = p.slice(1)
    while (p.startsWith('./')) p = p.slice(2)
    if (p.startsWith('src/')) p = p.slice(4)
    if (p.endsWith('/') && p.length > 1) p = p.slice(0, -1)
    p = posix.normalize(p)
    if (p === '.' || p === '..' || p.startsWith('../')) {
        throw new Error(
            `${label}: "${raw}" does not resolve inside the dashboard src/ root`
        )
    }
    return p
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// ---------------------------------------------------------------------------
// Manifest loading
// ---------------------------------------------------------------------------

function parseRetargetValue(oldPath: string, value: unknown): Target {
    const label = `retarget["${oldPath}"]`
    if (typeof value === 'string') {
        const trimmed = value.trim()
        if (trimmed === '')
            throw new Error(
                `${label}: expected a non-empty string or {"specifier": "..."}`
            )
        // "@scope/pkg" (not the "@/..." alias) is a literal external specifier.
        if (trimmed.startsWith('@') && !trimmed.startsWith('@/')) {
            return { kind: 'external', specifier: trimmed }
        }
        return { kind: 'internal', path: normalizeSrcRelative(trimmed, label) }
    }
    if (isPlainObject(value)) {
        const specifier = value.specifier
        if (typeof specifier !== 'string' || specifier.trim() === '') {
            throw new Error(
                `${label}: object form must be {"specifier": "<non-empty string>"}`
            )
        }
        return { kind: 'external', specifier: specifier.trim() }
    }
    throw new Error(
        `${label}: expected a src-relative path string or {"specifier": "..."}`
    )
}

function loadManifest(manifestPath: string): Manifest {
    if (!existsSync(manifestPath)) {
        throw new Error(`manifest not found: ${manifestPath}`)
    }
    let parsed: unknown
    try {
        parsed = JSON.parse(readFileSync(manifestPath, 'utf8'))
    } catch (error) {
        throw new Error(
            `failed to parse manifest JSON at ${manifestPath}: ${error instanceof Error ? error.message : String(error)}`
        )
    }
    if (!isPlainObject(parsed)) {
        throw new Error(
            `manifest at ${manifestPath} must be a JSON object like {"moves": {...}, "retarget": {...}}`
        )
    }
    const rawMoves = parsed.moves ?? {}
    const rawRetarget = parsed.retarget ?? {}
    if (!isPlainObject(rawMoves))
        throw new Error(
            'manifest "moves" must be an object mapping old path -> new path'
        )
    if (!isPlainObject(rawRetarget)) {
        throw new Error(
            'manifest "retarget" must be an object mapping old path -> new path or {"specifier": "..."}'
        )
    }

    const moves = new Map<string, string>()
    for (const [oldRaw, newRaw] of Object.entries(rawMoves)) {
        const oldPath = normalizeSrcRelative(oldRaw, `moves key "${oldRaw}"`)
        if (typeof newRaw !== 'string') {
            throw new Error(
                `moves["${oldRaw}"]: expected a src-relative path string`
            )
        }
        const newPath = normalizeSrcRelative(newRaw, `moves["${oldRaw}"]`)
        moves.set(oldPath, newPath)
    }
    const retarget = new Map<string, Target>()
    for (const [oldRaw, valueRaw] of Object.entries(rawRetarget)) {
        const oldPath = normalizeSrcRelative(oldRaw, `retarget key "${oldRaw}"`)
        retarget.set(oldPath, parseRetargetValue(oldPath, valueRaw))
    }
    return { moves, retarget }
}

// ---------------------------------------------------------------------------
// Lookup tables built from the manifest
// ---------------------------------------------------------------------------

interface LookupTables {
    /** Exact old path -> target (retarget wins over moves for the same old path). */
    exact: Map<string, Target>
    /** Extension-stripped old path -> target (first in sorted order wins). */
    noExt: Map<string, Target>
    /** Extension- and "/index"-stripped old path -> target (first in sorted order wins). */
    canonical: Map<string, Target>
    /** Inverse of moves only: new path -> old path (importer reverse mapping). */
    reverseExact: Map<string, string>
    reverseNoExt: Map<string, string>
    reverseCanonical: Map<string, string>
}

function buildLookupTables(manifest: Manifest): LookupTables {
    const exact = new Map<string, Target>()
    for (const [oldPath, newPath] of manifest.moves) {
        exact.set(oldPath, { kind: 'internal', path: newPath })
    }
    for (const [oldPath, target] of manifest.retarget) {
        exact.set(oldPath, target)
    }

    const noExt = new Map<string, Target>()
    const canonical = new Map<string, Target>()
    for (const oldPath of [...exact.keys()].sort()) {
        const target = exact.get(oldPath) as Target
        const stripped = stripExtension(oldPath)
        if (!noExt.has(stripped)) noExt.set(stripped, target)
        const canon = stripExtensionAndIndex(oldPath)
        if (!canonical.has(canon)) canonical.set(canon, target)
    }

    const reverseExact = new Map<string, string>()
    const reverseNoExt = new Map<string, string>()
    const reverseCanonical = new Map<string, string>()
    for (const oldPath of [...manifest.moves.keys()].sort()) {
        const newPath = manifest.moves.get(oldPath) as string
        if (!reverseExact.has(newPath)) reverseExact.set(newPath, oldPath)
        const strippedNew = stripExtension(newPath)
        if (!reverseNoExt.has(strippedNew))
            reverseNoExt.set(strippedNew, oldPath)
        const canonNew = stripExtensionAndIndex(newPath)
        if (!reverseCanonical.has(canonNew))
            reverseCanonical.set(canonNew, oldPath)
    }

    return {
        exact,
        noExt,
        canonical,
        reverseExact,
        reverseNoExt,
        reverseCanonical,
    }
}

function lookupTarget(
    tables: LookupTables,
    resolvedOld: string
): Target | undefined {
    return (
        tables.exact.get(resolvedOld) ??
        tables.noExt.get(stripExtension(resolvedOld)) ??
        tables.canonical.get(stripExtensionAndIndex(resolvedOld))
    )
}

/** Map a current (post-move) src-relative path back to its old path, or undefined. */
function reverseMove(
    tables: LookupTables,
    currentSrcRel: string
): string | undefined {
    return (
        tables.reverseExact.get(currentSrcRel) ??
        tables.reverseNoExt.get(stripExtension(currentSrcRel)) ??
        tables.reverseCanonical.get(stripExtensionAndIndex(currentSrcRel))
    )
}

// ---------------------------------------------------------------------------
// File enumeration
// ---------------------------------------------------------------------------

function walkFiles(dir: string, dashboardRoot: string, out: FileEntry[]): void {
    let entries
    try {
        entries = readdirSync(dir, { withFileTypes: true })
    } catch {
        return
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
        if (entry.name === 'node_modules') continue
        const absPath = join(dir, entry.name)
        let isDir = entry.isDirectory()
        let isFile = entry.isFile()
        if (entry.isSymbolicLink()) {
            try {
                const stat = statSync(absPath)
                isDir = stat.isDirectory()
                isFile = stat.isFile()
            } catch {
                continue
            }
        }
        if (isDir) {
            walkFiles(absPath, dashboardRoot, out)
        } else if (
            isFile &&
            SCAN_EXTENSIONS.some((ext) => entry.name.endsWith(ext))
        ) {
            const dashRel = absPath
                .slice(dashboardRoot.length + 1)
                .split(/[\\/]+/)
                .join('/')
            const srcRel = dashRel.startsWith('src/') ? dashRel.slice(4) : null
            out.push({ absPath, dashRel, srcRel })
        }
    }
}

function isExcluded(entry: FileEntry): boolean {
    if (posix.basename(entry.dashRel) === 'route.info.ts') return true
    return entry.srcRel !== null && EXCLUDED_SRC_RELATIVE.has(entry.srcRel)
}

// ---------------------------------------------------------------------------
// Resolution + rendering
// ---------------------------------------------------------------------------

/** Dashboard-relative ("src/..." or "test/...") -> lookup key (src-relative, or "test/..." as-is). */
function toLookupKey(dashPath: string): string {
    return dashPath.startsWith('src/') ? dashPath.slice(4) : dashPath
}

/** Lookup key (src-relative or "test/...") -> dashboard-relative path. */
function toDashPath(lookupKey: string): string {
    return lookupKey.startsWith('src/') || lookupKey.startsWith('test/')
        ? lookupKey
        : `src/${lookupKey}`
}

function candidatePaths(base: string): string[] {
    const candidates: string[] = []
    const push = (candidate: string) => {
        if (!candidates.includes(candidate)) candidates.push(candidate)
    }
    if (base === '' || base === '.') {
        for (const ext of CANDIDATE_EXTENSIONS) push(`index${ext}`)
        push('index')
        return candidates
    }
    if (isKnownExtension(base)) push(base)
    for (const ext of CANDIDATE_EXTENSIONS) push(base + ext)
    push(base)
    for (const ext of CANDIDATE_EXTENSIONS) push(`${base}/index${ext}`)
    push(`${base}/index`)
    return candidates
}

interface ResolverContext {
    tables: LookupTables
    oldSet: Set<string>
    /** Importer OLD dashboard-relative path ("src/..." or "test/..."). */
    oldImporterDash: string
    /** Importer NEW (current on-disk) dashboard-relative path. */
    newImporterDash: string
}

/**
 * Resolve one anchored specifier to its rewritten form, or null when it
 * must be left unchanged.
 */
function resolveSpecifier(
    specifier: string,
    ctx: ResolverContext
): string | null {
    if (specifier === '' || specifier.includes('?') || specifier.includes('#'))
        return null

    let lookupBase: string
    let isAlias: boolean
    if (specifier.startsWith('@/')) {
        isAlias = true
        lookupBase = posix.normalize(specifier.slice(2))
        if (lookupBase === '.') lookupBase = ''
        if (lookupBase.startsWith('../')) return null
    } else if (
        specifier === '.' ||
        specifier === '..' ||
        specifier.startsWith('./') ||
        specifier.startsWith('../')
    ) {
        isAlias = false
        const oldImporterDir = posix.dirname(ctx.oldImporterDash)
        const joined = posix.normalize(posix.join(oldImporterDir, specifier))
        if (joined.startsWith('../') || joined === '..') return null
        lookupBase = toLookupKey(joined)
        if (lookupBase === 'src' || lookupBase === '.') lookupBase = ''
    } else {
        return null
    }

    let resolvedOld: string | undefined
    for (const candidate of candidatePaths(lookupBase)) {
        if (ctx.oldSet.has(candidate)) {
            resolvedOld = candidate
            break
        }
    }
    if (resolvedOld === undefined) return null

    const target = lookupTarget(ctx.tables, resolvedOld)
    if (target === undefined) return null
    if (target.kind === 'external') return target.specifier

    if (isAlias) {
        const stripped = stripExtensionAndIndex(target.path)
        return `@/${stripped}`
    }
    const strippedTargetDash = stripExtensionAndIndex(toDashPath(target.path))
    const newImporterDir = posix.dirname(ctx.newImporterDash)
    let rel = posix.relative(newImporterDir, strippedTargetDash)
    if (rel === '') rel = '.'
    if (rel === '.') return './'
    if (rel === '..' || rel.startsWith('../')) return rel
    return `./${rel}`
}

// ---------------------------------------------------------------------------
// Anchored token scanner
// ---------------------------------------------------------------------------

interface Rewrite {
    oldSpecifier: string
    newSpecifier: string
}

function isIdentStart(ch: string): boolean {
    return (
        (ch >= 'a' && ch <= 'z') ||
        (ch >= 'A' && ch <= 'Z') ||
        ch === '_' ||
        ch === '$'
    )
}

function isIdentChar(ch: string): boolean {
    return isIdentStart(ch) || (ch >= '0' && ch <= '9')
}

function skipWhitespace(content: string, i: number): number {
    while (i < content.length && /\s/.test(content[i] as string)) i++
    return i
}

/** Read a '...' or "..." string at `start`. Returns content range and index past the closing quote. */
function readQuoted(
    content: string,
    start: number
): { specStart: number; specEnd: number; end: number } | null {
    const quote = content[start]
    if (quote !== "'" && quote !== '"') return null
    let i = start + 1
    while (i < content.length) {
        const ch = content[i] as string
        if (ch === '\\') {
            i += 2
            continue
        }
        if (ch === quote)
            return { specStart: start + 1, specEnd: i, end: i + 1 }
        if (ch === '\n') return { specStart: start + 1, specEnd: i, end: i }
        i++
    }
    return {
        specStart: start + 1,
        specEnd: content.length,
        end: content.length,
    }
}

/** Skip a string or template literal at `start` (assumes content[start] is a quote/backtick). */
function skipStringOrTemplate(content: string, start: number): number {
    const quote = content[start]
    if (quote === '`') {
        let i = start + 1
        while (i < content.length) {
            const ch = content[i] as string
            if (ch === '\\') {
                i += 2
                continue
            }
            if (ch === '`') return i + 1
            i++
        }
        return content.length
    }
    const read = readQuoted(content, start)
    return read === null ? start + 1 : read.end
}

function readIdentifier(
    content: string,
    start: number
): { word: string; end: number } {
    let i = start
    while (i < content.length && isIdentChar(content[i] as string)) i++
    return { word: content.slice(start, i), end: i }
}

/**
 * Scan `content` for anchored specifiers and rewrite those the resolver
 * maps to a different specifier. Comments, plain strings, and template
 * literals are skipped, so only specifiers immediately preceded by
 * `from`, `import(`, `import `, `vi.mock(` or `vi.doMock(` can change.
 * The original quote character is preserved.
 */
function rewriteContent(
    content: string,
    resolve: (specifier: string) => string | null
): { content: string; rewrites: Rewrite[] } {
    const rewrites: Rewrite[] = []
    const parts: string[] = []
    let segStart = 0
    let i = 0

    const handleQuotedAt = (quoteIndex: number): number => {
        const read = readQuoted(content, quoteIndex)
        if (read === null) return quoteIndex + 1
        const specifier = content.slice(read.specStart, read.specEnd)
        const replacement = resolve(specifier)
        if (replacement !== null && replacement !== specifier) {
            parts.push(content.slice(segStart, read.specStart), replacement)
            segStart = read.specEnd
            rewrites.push({
                oldSpecifier: specifier,
                newSpecifier: replacement,
            })
        }
        return read.end
    }

    while (i < content.length) {
        const ch = content[i] as string

        if (ch === '/' && content[i + 1] === '/') {
            const newline = content.indexOf('\n', i + 2)
            i = newline === -1 ? content.length : newline
            continue
        }
        if (ch === '/' && content[i + 1] === '*') {
            const close = content.indexOf('*/', i + 2)
            i = close === -1 ? content.length : close + 2
            continue
        }
        if (ch === "'" || ch === '"' || ch === '`') {
            i = skipStringOrTemplate(content, i)
            continue
        }
        if (!isIdentStart(ch)) {
            i++
            continue
        }

        const { word, end } = readIdentifier(content, i)
        const prevChar = i > 0 ? (content[i - 1] as string) : ''
        i = end
        if (prevChar === '.') continue

        if (word === 'from') {
            const j = skipWhitespace(content, end)
            if (content[j] === "'" || content[j] === '"') i = handleQuotedAt(j)
        } else if (word === 'import') {
            const j = skipWhitespace(content, end)
            if (content[j] === '(') {
                const k = skipWhitespace(content, j + 1)
                if (content[k] === "'" || content[k] === '"')
                    i = handleQuotedAt(k)
            } else if (content[j] === "'" || content[j] === '"') {
                i = handleQuotedAt(j)
            }
        } else if (word === 'vi') {
            const j = skipWhitespace(content, end)
            if (content[j] === '.') {
                const k = skipWhitespace(content, j + 1)
                if (k < content.length && isIdentStart(content[k] as string)) {
                    const method = readIdentifier(content, k)
                    if (method.word === 'mock' || method.word === 'doMock') {
                        const m = skipWhitespace(content, method.end)
                        if (content[m] === '(') {
                            const p = skipWhitespace(content, m + 1)
                            if (content[p] === "'" || content[p] === '"')
                                i = handleQuotedAt(p)
                        }
                    }
                }
            }
        }
    }

    parts.push(content.slice(segStart))
    return { content: parts.join(''), rewrites }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const USAGE = `Usage: bun apps/dashboard/scripts/rewrite-imports.ts --manifest <path.json> [--dry-run] [--root <dashboard-dir>]
       bun apps/dashboard/scripts/rewrite-imports.ts <path.json> [--dry-run]`

interface CliOptions {
    manifestPath: string
    dryRun: boolean
    dashboardRoot: string
}

function parseArgs(argv: string[], scriptDir: string): CliOptions {
    let manifestRaw: string | undefined
    let rootRaw: string | undefined
    let dryRun = false
    const positionals: string[] = []

    for (let idx = 0; idx < argv.length; idx++) {
        const arg = argv[idx] as string
        if (arg === '--dry-run') {
            dryRun = true
        } else if (arg === '--manifest') {
            const next = argv[++idx]
            if (next === undefined)
                throw new Error('--manifest requires a path argument')
            manifestRaw = next
        } else if (arg.startsWith('--manifest=')) {
            manifestRaw = arg.slice('--manifest='.length)
        } else if (arg === '--root') {
            const next = argv[++idx]
            if (next === undefined)
                throw new Error('--root requires a directory argument')
            rootRaw = next
        } else if (arg.startsWith('--root=')) {
            rootRaw = arg.slice('--root='.length)
        } else if (arg === '--help' || arg === '-h') {
            console.log(USAGE)
            process.exit(0)
        } else if (arg.startsWith('--')) {
            throw new Error(`unknown option "${arg}"\n${USAGE}`)
        } else {
            positionals.push(arg)
        }
    }

    if (positionals.length > 1) {
        throw new Error(
            `unexpected extra arguments: ${positionals.slice(1).join(', ')}\n${USAGE}`
        )
    }
    if (manifestRaw !== undefined && positionals.length === 1) {
        throw new Error(
            `manifest given both as --manifest and as a positional argument\n${USAGE}`
        )
    }
    const manifestArg = manifestRaw ?? positionals[0]
    if (manifestArg === undefined || manifestArg === '') {
        throw new Error(`missing manifest path\n${USAGE}`)
    }

    const dashboardRoot =
        rootRaw !== undefined ? resolve(rootRaw) : resolve(scriptDir, '..')
    return { manifestPath: resolve(manifestArg), dryRun, dashboardRoot }
}

function main(): void {
    const scriptDir = dirname(fileURLToPath(import.meta.url))
    const options = parseArgs(process.argv.slice(2), scriptDir)
    const { dashboardRoot } = options

    if (!existsSync(dashboardRoot)) {
        throw new Error(`dashboard root not found: ${dashboardRoot}`)
    }
    const manifest = loadManifest(options.manifestPath)
    const tables = buildLookupTables(manifest)

    const entries: FileEntry[] = []
    walkFiles(join(dashboardRoot, 'src'), dashboardRoot, entries)
    const testDir = join(dashboardRoot, 'test')
    if (existsSync(testDir)) walkFiles(testDir, dashboardRoot, entries)
    entries.sort((a, b) =>
        a.dashRel < b.dashRel ? -1 : a.dashRel > b.dashRel ? 1 : 0
    )

    // Old-file set: current files reverse-mapped through moves, plus all manifest keys.
    const oldSet = new Set<string>()
    for (const entry of entries) {
        if (entry.srcRel !== null) {
            oldSet.add(reverseMove(tables, entry.srcRel) ?? entry.srcRel)
        } else {
            oldSet.add(entry.dashRel)
        }
    }
    for (const oldPath of tables.exact.keys()) oldSet.add(oldPath)

    let filesScanned = 0
    let filesExcluded = 0
    let filesChanged = 0
    let specifiersRewritten = 0
    const report: string[] = []

    for (const entry of entries) {
        if (isExcluded(entry)) {
            filesExcluded++
            continue
        }
        filesScanned++
        const oldImporterSrcRel =
            entry.srcRel !== null
                ? (reverseMove(tables, entry.srcRel) ?? entry.srcRel)
                : null
        const oldImporterDash =
            oldImporterSrcRel !== null
                ? `src/${oldImporterSrcRel}`
                : entry.dashRel

        const content = readFileSync(entry.absPath, 'utf8')
        const { content: rewritten, rewrites } = rewriteContent(
            content,
            (specifier) =>
                resolveSpecifier(specifier, {
                    tables,
                    oldSet,
                    oldImporterDash,
                    newImporterDash: entry.dashRel,
                })
        )
        if (rewrites.length === 0) continue

        filesChanged++
        specifiersRewritten += rewrites.length
        report.push(entry.dashRel)
        for (const rewrite of rewrites) {
            report.push(
                `  '${rewrite.oldSpecifier}' -> '${rewrite.newSpecifier}'`
            )
        }
        if (!options.dryRun) writeFileSync(entry.absPath, rewritten, 'utf8')
    }

    const lines: string[] = []
    lines.push(
        options.dryRun
            ? 'mode: dry-run (nothing will be written)'
            : 'mode: apply'
    )
    lines.push(...report)
    lines.push(`files scanned: ${filesScanned}`)
    lines.push(`files changed: ${filesChanged}`)
    lines.push(`specifiers rewritten: ${specifiersRewritten}`)
    lines.push(`files excluded: ${filesExcluded}`)
    console.log(lines.join('\n'))
}

try {
    main()
} catch (error) {
    console.error(
        `rewrite-imports: ${error instanceof Error ? error.message : String(error)}`
    )
    process.exit(1)
}
