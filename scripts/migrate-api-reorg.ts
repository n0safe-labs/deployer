#!/usr/bin/env bun
/**
 * migrate-api-reorg.ts — pair-fold directory reorganization + import rewriting
 * for apps/api workspaces.
 *
 * ── WHAT IT DOES ────────────────────────────────────────────────────────────
 * 1. GENERATE a "pair-fold" plan: in any directory under `<workspace>/src`
 *    holding >= 3 complete pairs (`X.ts` + `X.spec.ts` for the same stem X),
 *    files are grouped by their first-dot-segment prefix
 *    (`install-job.config.ts` -> prefix `install-job`). A group containing
 *    >= 1 complete pair moves (source + spec + same-prefix siblings) into a
 *    subfolder named by that prefix. Exclusions (details in PAIR-FOLD RULES
 *    below) keep modules, controllers and hand-picked trees out.
 * 2. APPLY a plan: `git mv` every planned file, then rewrite the import
 *    specifiers that the move invalidated — and only those. If neither the
 *    importer nor the target moved, the text is untouched. Rewriting is
 *    span replacement of the string literal only: quote style, import
 *    order and every other byte are preserved; imports are never re-sorted.
 *
 * ── USAGE ───────────────────────────────────────────────────────────────────
 *   bun --bun scripts/migrate-api-reorg.ts generate \
 *       --workspace <relpath-under-repo> [--dir <subdir-filter>] \
 *       [--out <plan.json>] [--override <dir>:<prefix>:<subdir>] [--dry-run]
 *
 *   bun --bun scripts/migrate-api-reorg.ts apply --plan <plan.json> \
 *       [--rewrite-scope workspace|apps-api] [--report <report.json>] [--dry-run]
 *
 *   bun --bun scripts/migrate-api-reorg.ts --help
 *
 * generate:
 *   --workspace   required. Repo-relative (e.g. apps/api/tier/orchestrator);
 *                 `tier/orchestrator` and `orchestrator`-style shortcuts that
 *                 resolve to an existing directory are also accepted.
 *   --dir         optional subdir filter, relative to the workspace root
 *                 (`src/modules/setup-install`) or to its `src/`
 *                 (`modules/setup-install`). Restricts planning to that dir
 *                 (and its subdirs).
 *   --out         plan JSON path. Default: scripts/reorg/<slug>-plan.json.
 *   --dry-run     print plan JSON to stdout; write nothing (not even --out).
 *   --override    repeatable scope override `<dir>:<prefix>:<subdir>`: in
 *                 <dir>, files of group <prefix> go to <subdir>/ instead of
 *                 <prefix>/. A default override ships in every plan:
 *                 setup-install -> install-job/ (which the first-dot rule
 *                 already yields for install-job.* files; kept explicit).
 *
 * apply:
 *   --plan            required. Plan JSON produced by `generate`.
 *   --rewrite-scope   `workspace` (default): scan only plan.workspace.
 *                     `apps-api`: scan every apps/api workspace
 *                     (apps/api/tier/* with a tsconfig, plus apps/api/shared).
 *   --report          report JSON path. Default:
 *                     scripts/reorg/<plan-basename>-report.json.
 *   --dry-run         resolve + report would-be rewrites; no `git mv`, no writes.
 *
 * ── PAIR-FOLD RULES (generate) ──────────────────────────────────────────────
 * - Only direct `.ts` files of a directory count toward its pair total.
 * - Dirs named controllers/ __tests__/ e2e/ testing/ (any segment below src)
 *   are skipped entirely.
 * - A group containing a `*.controller.ts` file is skipped entirely.
 * - `*.module.ts` / `*.module.spec.ts` files are never moved.
 * - Hard exclusions at the src root: main.ts, app.module.ts, bff.module.ts.
 * - LEAVE list (dirs skipped entirely; path fragments relative to apps/api,
 *   matched against apps/api/<frag>, apps/api/tier/<frag> and the owning
 *   workspace): bff/src/modules/ai, runtime/src/modules/webhooks,
 *   runtime/src/modules/requests, bff/src/modules/platform-audit/services,
 *   runtime/src/modules/build-servers, runtime/src/modules/secrets-providers,
 *   orchestrator/src/modules/orchestrator, fleet/src/modules/enrollment.
 * - Pair integrity: a spec file only moves if its source file moves.
 *
 * ── RESOLUTION + REWRITE RULES (apply) ──────────────────────────────────────
 * Resolution is by ABSOLUTE path, per importer workspace:
 * - The importer workspace is the nearest ancestor dir with a tsconfig.json.
 *   Its own tsconfig `paths` are read (extends chased minimally, one chain,
 *   only for `paths`): `@/*`, `@identity/*`, `@project/*`, and bff's trap
 *   mappings `@/auth`, `@/config/*`, `@/core/*`, `@/e2e-harness/*` — the last
 *   four map INTO ../../shared/src/... and win over `@/*` by longest-prefix,
 *   exactly as TS resolves them.
 * - `@deployer/shared/*` resolves through apps/api/shared/package.json
 *   `exports` (./server -> src/server/index.ts, ./auth -> src/auth.ts,
 *   ./core/* ./config/* ./e2e-harness/* -> ./src/...). Every other bare
 *   specifier (@nestjs/*, effect, @deployer/docker, ...) is untouched.
 * - Rewritten literals: ImportDeclaration, ExportDeclaration, dynamic
 *   import() with a literal first argument, import types
 *   (`import('x')`, including `importOriginal<typeof import('x')>`),
 *   vi.mock/vi.doMock first arguments, and import-equals require().
 * - New specifier PRESERVES THE STYLE KIND of the old one: relative ->
 *   relative from the new importer location to the new target location
 *   (extensionless); alias -> recomputed through the same tsconfig pattern
 *   (falling back to any pattern that round-trips); @deployer/shared/* ->
 *   recomputed export subpath. If neither side moved: untouched.
 * - Non-literal dynamic imports are never guessed at; they are reported as
 *   file:line. Unresolved @deployer/shared and bff-trap specifiers are
 *   reported too.
 *
 * Apply scans/resolves against the PRE-move tree (so a pre-move relative
 * specifier resolves against the importer's pre-move location), then runs
 * `git mv`, then splices the computed span edits at the files' new paths.
 * The final tree is identical to move-then-rewrite; the ordering only
 * matters for how resolution is anchored.
 *
 * ── TYPESCRIPT API ──────────────────────────────────────────────────────────
 * Uses the classic `typescript` compiler API (createSourceFile + traversal).
 * The repo catalog pins typescript@7, whose published entry point ships only
 * a version stub (classic API lives under unstable/* LSP surfaces), and
 * ts-morph exists only transitively (via shadcn). So the loader probes, in
 * order: a classic-API `typescript` if resolvable, then the classic
 * typescript already present in this checkout's bun cache
 * (node_modules/.bun/typescript@6-or-5/.../lib/typescript.js). No new
 * dependencies are added; if no classic API is found the script fails loud.
 *
 * ── PLAN / REPORT JSON ──────────────────────────────────────────────────────
 * plan:   { version, kind, generatedAt, workspace, dirFilter, config,
 *           summary, directCounts, moves: [{from,to,prefix,dir,reason}] }
 *         All paths repo-relative POSIX. `from` is pre-move, `to` post-move.
 * report: { version, kind, generatedAt, dryRun, plan, workspace,
 *           rewriteScope, movesApplied, summary, files: [{file, fromFile,
 *           rewrites, byKind, edits:[{line,kind,from,to,...}]}], totals,
 *           unresolvedShared, unresolvedBffTrap, unresolvedOther,
 *           nonLiteralImports: [{file,line,kind}] }
 *         `file`/`fromFile` are repo-relative post-/pre-move paths.
 */

import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

// ── constants ──────────────────────────────────────────────────────────────

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const LEAVE_FRAGMENTS = [
    'bff/src/modules/ai',
    'runtime/src/modules/webhooks',
    'runtime/src/modules/requests',
    'bff/src/modules/platform-audit/services',
    'runtime/src/modules/build-servers',
    'runtime/src/modules/secrets-providers',
    'orchestrator/src/modules/orchestrator',
    'fleet/src/modules/enrollment',
]
const SKIP_DIR_NAMES = new Set(['controllers', '__tests__', 'e2e', 'testing'])
const HARD_EXCLUSIONS_AT_SRC_ROOT = new Set(['main.ts', 'app.module.ts', 'bff.module.ts'])
const BFF_TRAP_PATTERNS = new Set(['@/auth', '@/config/*', '@/core/*', '@/e2e-harness/*'])
const SCAN_EXTS = ['.ts', '.tsx', '.mts', '.cts']
const FILE_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.d.ts', '.js', '.jsx', '.mjs', '.cjs', '.json']
const DEFAULT_OVERRIDES = [{ dir: 'src/modules/setup-install', prefix: 'install-job', subdir: 'install-job' }]

function repoRoot(): string {
    let dir = SCRIPT_DIR
    for (;;) {
        if (fs.existsSync(path.join(dir, '.git'))) return dir
        const parent = path.dirname(dir)
        if (parent === dir) return SCRIPT_DIR
        dir = parent
    }
}
const ROOT = repoRoot()
const toPosix = (p: string): string => p.split(path.sep).join('/')
const relFromRoot = (abs: string): string => toPosix(path.relative(ROOT, abs))
const absFromRoot = (rel: string): string => path.resolve(ROOT, rel)
const isDir = (p: string): boolean => {
    try {
        return fs.statSync(p).isDirectory()
    } catch {
        return false
    }
}
const isFile = (p: string): boolean => {
    try {
        return fs.statSync(p).isFile()
    } catch {
        return false
    }
}
const slugify = (s: string): string => s.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'plan'

// ── usage / args ───────────────────────────────────────────────────────────

const USAGE = `migrate-api-reorg — pair-fold reorganization + import rewriting for apps/api

Usage:
  bun --bun scripts/migrate-api-reorg.ts generate --workspace <relpath-under-repo> [--dir <subdir>] [--out <plan.json>] [--override <dir>:<prefix>:<subdir>] [--dry-run]
  bun --bun scripts/migrate-api-reorg.ts apply --plan <plan.json> [--rewrite-scope workspace|apps-api] [--report <report.json>] [--dry-run]
  bun --bun scripts/migrate-api-reorg.ts --help

Modes:
  generate  Plan pair-fold moves. Dry-run (default off) prints the plan and writes nothing.
            Without --out the plan goes to scripts/reorg/<slug>-plan.json.
  apply     git mv planned files, rewrite invalidated import specifiers in scope
            (default workspace), write a report JSON under scripts/reorg/.
            --dry-run resolves and reports only: no mv, no writes.

Pair-fold: dirs under <workspace>/src with >=3 X.ts+X.spec.ts pairs; files grouped
by first-dot prefix; a group with >=1 complete pair moves into <prefix>/.
Never moves *.module.ts/*.module.spec.ts; skips groups containing *.controller.ts,
dirs named controllers|__tests__|e2e|testing, src-root main.ts|app.module.ts|
bff.module.ts, and the LEAVE list (see header comment of the script).`

function parseArgs(argv: string[]): { mode: string; flags: Record<string, string[]> } {
    const mode = argv[2] ?? ''
    const flags: Record<string, string[]> = {}
    for (let i = 3; i < argv.length; i++) {
        const a = argv[i]
        if (a === '--dry-run' || a === '--help' || a === '-h') {
            flags[a] = [...(flags[a] ?? []), 'true']
        } else if (a.startsWith('--')) {
            const v = argv[i + 1]
            if (v === undefined || v.startsWith('--')) throw new Error(`flag ${a} needs a value`)
            flags[a] = [...(flags[a] ?? []), v]
            i++
        } else {
            throw new Error(`unexpected argument: ${a}`)
        }
    }
    return { mode, flags }
}
const flag1 = (f: Record<string, string[]>, k: string): string | undefined => f[k]?.[0]
const hasFlag = (f: Record<string, string[]>, k: string): boolean => k in f

// ── typescript loader ──────────────────────────────────────────────────────

function loadTypeScript(): any {
    const req = createRequire(import.meta.url)
    const looksClassic = (m: any): boolean =>
        !!m && typeof m.createSourceFile === 'function' && typeof m.isImportDeclaration === 'function' && typeof m.isCallExpression === 'function'
    try {
        const m = req('typescript')
        if (looksClassic(m)) return m
    } catch {
        /* fall through */
    }
    // typescript@7 (catalog) exposes no classic API; probe the classic builds
    // already present in this checkout's bun cache (transitive deps, no installs).
    const bunDir = path.join(ROOT, 'node_modules', '.bun')
    const candidates: string[] = []
    if (isDir(bunDir)) {
        for (const entry of fs.readdirSync(bunDir)) {
            if (!entry.startsWith('typescript@')) continue
            candidates.push(path.join(bunDir, entry, 'node_modules', 'typescript', 'lib', 'typescript.js'))
        }
    }
    const versionOf = (p: string): number[] => {
        const m = p.match(/typescript@(\d+)\.(\d+)/)
        return m ? [Number(m[1]), Number(m[2])] : [0, 0]
    }
    candidates.sort((a, b) => {
        const va = versionOf(a)
        const vb = versionOf(b)
        const aClassic = va[0] < 7 ? 1 : 0
        const bClassic = vb[0] < 7 ? 1 : 0
        if (aClassic !== bClassic) return bClassic - aClassic
        return vb[0] - va[0] || vb[1] - va[1]
    })
    for (const c of candidates) {
        if (!isFile(c)) continue
        try {
            const m = req(c)
            if (looksClassic(m)) return m
        } catch {
            /* try next */
        }
    }
    throw new Error(
        'no classic TypeScript compiler API found: typescript@7 has no createSourceFile, ' +
            'and no classic typescript build exists under node_modules/.bun. Refusing to guess with regexes.'
    )
}

// ── tsconfig paths (per importer workspace) ────────────────────────────────

interface PathPattern {
    pattern: string
    /** targets as absolute paths, '*' preserved */
    targets: string[]
    configDir: string
}
const tsconfigCache = new Map<string, PathPattern[]>()

function readTsconfigPaths(ts: any, wsDir: string): PathPattern[] {
    if (tsconfigCache.has(wsDir)) return tsconfigCache.get(wsDir)!
    const patterns: PathPattern[] = []
    let current = path.join(wsDir, 'tsconfig.json')
    const seen = new Set<string>()
    while (isFile(current) && !seen.has(current)) {
        seen.add(current)
        const read = ts.readConfigFile(current, ts.sys.readFile)
        if (read.error || !read.config) break
        const cfg = read.config
        const configDir = path.dirname(current)
        const co = cfg.compilerOptions ?? {}
        if (co.paths && typeof co.paths === 'object') {
            const base = co.baseUrl ? path.resolve(configDir, String(co.baseUrl)) : configDir
            for (const [pattern, targets] of Object.entries(co.paths as Record<string, unknown>)) {
                const list = (Array.isArray(targets) ? targets : []).map((t) => path.resolve(base, String(t)))
                if (list.length) patterns.push({ pattern, targets: list, configDir })
            }
            break // own paths found; extends only chased when own paths absent
        }
        const ext = cfg.extends
        if (typeof ext !== 'string') break
        let extAbs = ext.startsWith('.') || path.isAbsolute(ext) ? path.resolve(configDir, ext) : path.join(ROOT, 'node_modules', ext)
        if (!extAbs.endsWith('.json')) extAbs += '.json'
        current = extAbs
    }
    patterns.sort((a, b) => specificity(b.pattern) - specificity(a.pattern))
    tsconfigCache.set(wsDir, patterns)
    return patterns
}
function specificity(pattern: string): number {
    if (!pattern.includes('*')) return 10000 + pattern.length
    return pattern.indexOf('*')
}
function matchPattern(pattern: string, spec: string): { capture: string } | null {
    const star = pattern.indexOf('*')
    if (star < 0) return pattern === spec ? { capture: '' } : null
    const prefix = pattern.slice(0, star)
    const suffix = pattern.slice(star + 1)
    if (!spec.startsWith(prefix) || !spec.endsWith(suffix) || spec.length < prefix.length + suffix.length) return null
    return { capture: spec.slice(prefix.length, spec.length - suffix.length) }
}
/** Probe an extensionless/exact absolute base against the (pre-move) tree. */
function probeFile(baseAbs: string): string | null {
    const candidates = [baseAbs]
    for (const e of ['.ts', '.tsx', '.mts', '.cts', '.d.ts']) candidates.push(baseAbs + e)
    for (const e of ['.ts', '.tsx', '.mts', '.cts', '.d.ts']) candidates.push(path.join(baseAbs, 'index' + e))
    for (const c of candidates) if (isFile(c)) return c
    return null
}
function stripKnownExt(p: string): string {
    if (p.endsWith('.d.ts')) return p.slice(0, -5)
    for (const e of ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']) {
        if (p.endsWith(e)) return p.slice(0, -e.length)
    }
    return p
}

/** Nearest ancestor (<= ROOT) containing a tsconfig.json — the importer workspace. */
const workspaceOfCache = new Map<string, string | null>()
function workspaceOfFile(absFile: string): string | null {
    const key = path.dirname(absFile)
    if (workspaceOfCache.has(key)) return workspaceOfCache.get(key)!
    let dir = key
    let found: string | null = null
    for (;;) {
        if (isFile(path.join(dir, 'tsconfig.json'))) {
            found = dir
            break
        }
        if (dir === ROOT) break
        const parent = path.dirname(dir)
        if (parent === dir) break
        dir = parent
    }
    workspaceOfCache.set(key, found)
    return found
}

// ── @deployer/shared exports resolution ────────────────────────────────────

interface SharedRule {
    key: string
    /** absolute template path, '*' preserved */
    templateAbs: string
}
let sharedRulesCache: SharedRule[] | null = null
function sharedDir(): string {
    return path.join(ROOT, 'apps', 'api', 'shared')
}
function sharedRules(): SharedRule[] {
    if (sharedRulesCache) return sharedRulesCache
    const rules: SharedRule[] = []
    const pkgPath = path.join(sharedDir(), 'package.json')
    if (isFile(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
        const flatten = (v: any): string | undefined => {
            if (typeof v === 'string') return v
            if (v && typeof v === 'object') {
                for (const k of ['types', 'import', 'default', 'require']) {
                    const r = flatten(v[k])
                    if (r) return r
                }
            }
            return undefined
        }
        for (const [key, val] of Object.entries(pkg.exports ?? {})) {
            const t = flatten(val)
            if (t) rules.push({ key, templateAbs: path.resolve(sharedDir(), t) })
        }
    }
    sharedRulesCache = rules
    return rules
}
function resolveShared(spec: string): { targetAbs: string | null; matched: boolean } {
    const sub = spec === '@deployer/shared' ? '.' : './' + spec.slice('@deployer/shared/'.length)
    let matched = false
    for (const rule of sharedRules()) {
        if (!rule.key.includes('*')) {
            if (rule.key !== sub) continue
            matched = true
            const r = probeFile(rule.templateAbs)
            if (r) return { targetAbs: r, matched: true }
        } else {
            const m = matchPattern(rule.key, sub)
            if (!m) continue
            matched = true
            const base = rule.templateAbs.replace('*', m.capture)
            const r = probeFile(base)
            if (r) return { targetAbs: r, matched: true }
        }
    }
    return { targetAbs: null, matched }
}
function reverseShared(targetAbs: string): string | null {
    const dir = sharedDir()
    const exact = sharedRules().filter((r) => !r.key.includes('*'))
    for (const rule of exact) {
        if (rule.templateAbs === targetAbs) return '@deployer/shared' + rule.key.slice(1)
    }
    const wild = sharedRules().filter((r) => r.key.includes('*'))
    for (const rule of wild) {
        const star = rule.templateAbs.indexOf('*')
        const pre = rule.templateAbs.slice(0, star)
        const suf = rule.templateAbs.slice(star + 1)
        if (!targetAbs.startsWith(pre) || !targetAbs.endsWith(suf)) continue
        let capture = targetAbs.slice(pre.length, targetAbs.length - suf.length)
        if (!suf.includes('.')) capture = stripKnownExt(capture)
        const km = matchPattern(rule.key, rule.key.replace('*', capture))
        if (!km) continue
        const sub = rule.key.replace('*', capture)
        if (path.resolve(dir, sub) === targetAbs || stripKnownExt(path.resolve(dir, sub)) === stripKnownExt(targetAbs)) {
            return '@deployer/shared/' + sub.slice(2)
        }
        return '@deployer/shared/' + sub.slice(2)
    }
    return null
}
// ── specifier resolution / recomputation ───────────────────────────────────

type SpecKind = 'relative' | 'shared' | 'alias' | 'other'
interface Resolved {
    kind: SpecKind
    targetAbs: string | null
    pattern: PathPattern | null
    trap: boolean
}
function resolveSpecifier(ts: any, spec: string, importerAbs: string, patterns: PathPattern[]): Resolved {
    if (spec.startsWith('./') || spec.startsWith('../') || spec === '.' || spec === '..') {
        const base = path.resolve(path.dirname(importerAbs), spec)
        return { kind: 'relative', targetAbs: probeFile(base), pattern: null, trap: false }
    }
    if (spec === '@deployer/shared' || spec.startsWith('@deployer/shared/')) {
        const r = resolveShared(spec)
        return { kind: 'shared', targetAbs: r.targetAbs, pattern: null, trap: false }
    }
    for (const p of patterns) {
        const m = matchPattern(p.pattern, spec)
        if (!m) continue
        const trap = BFF_TRAP_PATTERNS.has(p.pattern)
        for (const t of p.targets) {
            const base = t.includes('*') ? t.replace('*', m.capture) : t
            const r = probeFile(base)
            if (r) return { kind: 'alias', targetAbs: r, pattern: p, trap }
        }
        return { kind: 'alias', targetAbs: null, pattern: p, trap }
    }
    return { kind: 'other', targetAbs: null, pattern: null, trap: false }
}
function reverseViaPattern(p: PathPattern, targetAbs: string): string | null {
    const star = p.pattern.indexOf('*')
    if (star < 0) {
        for (const t of p.targets) if (t === targetAbs || stripKnownExt(t) === stripKnownExt(targetAbs)) return p.pattern
        return null
    }
    for (const t of p.targets) {
        if (!t.includes('*')) continue
        const tStar = t.indexOf('*')
        const pre = t.slice(0, tStar)
        const suf = t.slice(tStar + 1)
        if (!targetAbs.startsWith(pre) || !targetAbs.endsWith(suf)) continue
        let capture = targetAbs.slice(pre.length, targetAbs.length - suf.length)
        if (!suf.includes('.')) capture = stripKnownExt(capture)
        const spec = p.pattern.replace('*', capture)
        // round-trip (logical; the post-move tree may not exist yet during scoring)
        const m = matchPattern(p.pattern, spec)
        if (!m) continue
        const back = t.replace('*', m.capture)
        if (back === targetAbs || stripKnownExt(back) === stripKnownExt(targetAbs)) return spec
        // index files: spec ".../foo" logically hits foo/index.ts
        if (path.basename(targetAbs).startsWith('index.')) {
            const dirNoIndex = path.dirname(targetAbs)
            if (stripKnownExt(back) === stripKnownExt(dirNoIndex)) return spec
        }
    }
    return null
}
function recomputeAlias(patterns: PathPattern[], used: PathPattern | null, targetNewAbs: string): string | null {
    const ordered = used ? [used, ...patterns.filter((p) => p !== used)] : patterns
    for (const p of ordered) {
        const s = reverseViaPattern(p, targetNewAbs)
        if (s) return s
    }
    return null
}
function recomputeRelative(oldSpec: string, importerNewAbs: string, targetOldAbs: string, targetNewAbs: string): string {
    let rel = toPosix(path.relative(path.dirname(importerNewAbs), targetNewAbs))
    const base = path.basename(targetNewAbs)
    const isIndex = /^index\./.test(base)
    rel = stripKnownExt(rel)
    if (isIndex) {
        const oldTail = oldSpec.split('/').pop() ?? ''
        const oldWasIndexExplicit = stripKnownExt(oldTail) === 'index'
        if (!oldWasIndexExplicit && rel.endsWith('/index')) rel = rel.slice(0, -'/index'.length)
        if (rel === 'index') rel = '.'
    }
    if (!rel.startsWith('.')) rel = './' + rel
    return rel
}

// ── pair-fold generate ─────────────────────────────────────────────────────

interface Move {
    from: string
    to: string
    prefix: string
    dir: string
    reason: string
}
function prefixOf(filename: string): string {
    const stem = filename.endsWith('.ts') ? filename.slice(0, -3) : filename
    const dot = stem.indexOf('.')
    return dot < 0 ? stem : stem.slice(0, dot)
}
function listDirsRecursive(root: string): string[] {
    const out: string[] = []
    const walk = (d: string) => {
        out.push(d)
        let entries: fs.Dirent[]
        try {
            entries = fs.readdirSync(d, { withFileTypes: true })
        } catch {
            return
        }
        for (const e of entries) {
            if (e.isDirectory() && e.name !== 'node_modules' && e.name !== 'dist') walk(path.join(d, e.name))
        }
    }
    walk(root)
    return out
}
function isLeaveDir(dirAbs: string, wsAbs: string): boolean {
    for (const frag of LEAVE_FRAGMENTS) {
        const candidates = [path.join(ROOT, 'apps', 'api', frag), path.join(ROOT, 'apps', 'api', 'tier', frag)]
        const slash = frag.indexOf('/')
        if (slash > 0) candidates.push(path.join(wsAbs, frag.slice(slash + 1)))
        for (const c of candidates) {
            if (dirAbs === c || dirAbs.startsWith(c + path.sep)) return true
        }
    }
    return false
}
function overrideMatches(odir: string, dirAbs: string, wsAbs: string): boolean {
    const cands = [path.resolve(wsAbs, odir), path.resolve(ROOT, odir), path.resolve(ROOT, 'apps', 'api', odir), path.resolve(ROOT, 'apps', 'api', 'tier', odir)]
    return cands.some((c) => c === dirAbs)
}
function generatePlan(wsAbs: string, dirFilterAbs: string | null, extraOverrides: { dir: string; prefix: string; subdir: string }[]) {
    const srcRoot = path.join(wsAbs, 'src')
    if (!isDir(srcRoot)) throw new Error(`workspace has no src/: ${relFromRoot(wsAbs)}`)
    const overrides = [...DEFAULT_OVERRIDES, ...extraOverrides]
    const moves: Move[] = []
    const directCounts: Record<string, { before: number; after: number; moved: number; pairs: number }> = {}
    let dirsScanned = 0
    let dirsQualifying = 0
    let pairsTotal = 0
    for (const dir of listDirsRecursive(srcRoot)) {
        const relToSrc = toPosix(path.relative(srcRoot, dir))
        const segments = relToSrc === '' ? [] : relToSrc.split('/')
        if (segments.some((s) => SKIP_DIR_NAMES.has(s))) continue
        if (isLeaveDir(dir, wsAbs)) continue
        if (dirFilterAbs && dir !== dirFilterAbs && !dir.startsWith(dirFilterAbs + path.sep)) continue
        dirsScanned++
        const files = fs
            .readdirSync(dir)
            .filter((f) => f.endsWith('.ts') && isFile(path.join(dir, f)))
            .sort()
        const fileSet = new Set(files)
        const pairs: string[] = []
        for (const f of files) {
            if (f.endsWith('.spec.ts') && fileSet.has(f.slice(0, -'.spec.ts'.length) + '.ts')) pairs.push(f.slice(0, -'.spec.ts'.length))
        }
        if (pairs.length < 3) continue
        dirsQualifying++
        pairsTotal += pairs.length
        const groups = new Map<string, string[]>()
        for (const f of files) {
            const p = prefixOf(f)
            groups.set(p, [...(groups.get(p) ?? []), f])
        }
        let movedHere = 0
        for (const prefix of [...groups.keys()].sort()) {
            const group = groups.get(prefix)!
            if (group.some((f) => /(^|\.)controller\.ts$/.test(f))) continue
            const eligible = group.filter((f) => {
                if (f.endsWith('.module.ts') || f.endsWith('.module.spec.ts')) return false
                if (dir === srcRoot && HARD_EXCLUSIONS_AT_SRC_ROOT.has(f)) return false
                return true
            })
            const eligibleSet = new Set(eligible)
            const pairEligible = eligible.filter((f) => f.endsWith('.spec.ts') && eligibleSet.has(f.slice(0, -'.spec.ts'.length) + '.ts'))
            if (pairEligible.length === 0) continue
            const withIntegrity = eligible.filter((f) => !f.endsWith('.spec.ts') || eligibleSet.has(f.slice(0, -'.spec.ts'.length) + '.ts'))
            const ov = overrides.find((o) => overrideMatches(o.dir, dir, wsAbs) && (!o.prefix || o.prefix === prefix))
            const subdir = ov ? ov.subdir : prefix
            for (const f of [...withIntegrity].sort()) {
                moves.push({
                    from: relFromRoot(path.join(dir, f)),
                    to: relFromRoot(path.join(dir, subdir, f)),
                    prefix,
                    dir: relFromRoot(dir),
                    reason: `pair-fold: dir has ${pairs.length} pairs (>=3); group '${prefix}' has >=1 complete pair`,
                })
                movedHere++
            }
        }
        directCounts[relFromRoot(dir)] = { before: files.length, after: files.length - movedHere, moved: movedHere, pairs: pairs.length }
    }
    moves.sort((a, b) => a.from.localeCompare(b.from))
    return { moves, directCounts, dirsScanned, dirsQualifying, pairsTotal }
}

// ── scanning / rewriting ───────────────────────────────────────────────────

interface Edit {
    start: number
    end: number
    line: number
    kind: string
    from: string
    to: string
}
function scanAndCompute(ts: any, importerOldAbs: string, moveMap: Map<string, string>) {
    const text = fs.readFileSync(importerOldAbs, 'utf8')
    const scriptKind = importerOldAbs.endsWith('.tsx') ? ts.ScriptKind.TSX : importerOldAbs.endsWith('.mts') || importerOldAbs.endsWith('.cts') ? ts.ScriptKind.TS : ts.ScriptKind.TS
    const sf = ts.createSourceFile(importerOldAbs, text, ts.ScriptTarget.Latest, /* setParentNodes */ true, scriptKind)
    const wsDir = workspaceOfFile(importerOldAbs)
    const patterns = wsDir ? readTsconfigPaths(ts, wsDir) : []
    const importerNewAbs = moveMap.get(importerOldAbs) ?? importerOldAbs
    const edits: Edit[] = []
    const unresolvedShared: any[] = []
    const unresolvedBffTrap: any[] = []
    const unresolvedOther: any[] = []
    const nonLiteral: any[] = []
    let scannedSpecifiers = 0
    const lineOf = (node: any): number => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1

    const handleLiteral = (kind: string, lit: any) => {
        scannedSpecifiers++
        const spec: string = lit.text
        const line = lineOf(lit)
        const res = resolveSpecifier(ts, spec, importerOldAbs, patterns)
        const fileRel = relFromRoot(importerOldAbs)
        if (!res.targetAbs) {
            if (res.kind === 'shared') unresolvedShared.push({ file: fileRel, line, specifier: spec, kind })
            else if (res.trap) unresolvedBffTrap.push({ file: fileRel, line, specifier: spec, kind, pattern: res.pattern?.pattern })
            else if (res.kind === 'alias' || res.kind === 'relative') {
                // Only material if the move would have needed this target.
                unresolvedOther.push({ file: fileRel, line, specifier: spec, kind, resolvedKind: res.kind })
            }
            return
        }
        const targetNewAbs = moveMap.get(res.targetAbs) ?? res.targetAbs
        if (targetNewAbs === res.targetAbs && importerNewAbs === importerOldAbs) return
        let next: string | null = null
        if (res.kind === 'relative') next = recomputeRelative(spec, importerNewAbs, res.targetAbs, targetNewAbs)
        else if (res.kind === 'shared') next = reverseShared(targetNewAbs)
        else if (res.kind === 'alias') next = recomputeAlias(patterns, res.pattern, targetNewAbs)
        if (next === null) {
            unresolvedOther.push({ file: fileRel, line, specifier: spec, kind, resolvedKind: res.kind, note: 'could not recompute specifier in original style for moved target' })
            return
        }
        if (next === spec) return
        const start: number = lit.getStart(sf)
        const end: number = lit.end
        const quote = text[start] === '"' || text[start] === "'" ? text[start] : "'"
        edits.push({ start, end, line, kind, from: spec, to: next })
        ;(edits[edits.length - 1] as any).quote = quote
    }
    const handleArg = (kind: string, node: any, arg: any) => {
        if (arg && ts.isStringLiteral(arg)) handleLiteral(kind, arg)
        else nonLiteral.push({ file: relFromRoot(importerOldAbs), line: lineOf(node), kind, note: 'non-literal first argument' })
    }
    const visit = (node: any): void => {
        if (ts.isImportDeclaration(node) && node.moduleSpecifier) {
            if (ts.isStringLiteral(node.moduleSpecifier)) handleLiteral('import-declaration', node.moduleSpecifier)
        } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
            if (ts.isStringLiteral(node.moduleSpecifier)) handleLiteral('export-declaration', node.moduleSpecifier)
        } else if (ts.isImportTypeNode(node)) {
            const lit = node.argument?.literal
            if (lit && ts.isStringLiteral(lit)) handleLiteral('import-type', lit)
            else nonLiteral.push({ file: relFromRoot(importerOldAbs), line: lineOf(node), kind: 'import-type', note: 'non-literal import type' })
        } else if (ts.isImportEqualsDeclaration(node) && node.moduleReference && ts.isExternalModuleReference(node.moduleReference)) {
            const e = node.moduleReference.expression
            if (e && ts.isStringLiteral(e)) handleLiteral('import-equals', e)
        } else if (ts.isCallExpression(node)) {
            const expr = node.expression
            if (expr.kind === ts.SyntaxKind.ImportKeyword) {
                handleArg('dynamic-import', node, node.arguments[0])
            } else if (
                ts.isPropertyAccessExpression(expr) &&
                (expr.name.text === 'mock' || expr.name.text === 'doMock') &&
                ts.isIdentifier(expr.expression) &&
                expr.expression.text === 'vi'
            ) {
                handleArg('vi-mock', node, node.arguments[0])
            }
        }
        ts.forEachChild(node, visit)
    }
    visit(sf)
    edits.sort((a: Edit, b: Edit) => a.start - b.start)
    return { text, edits, unresolvedShared, unresolvedBffTrap, unresolvedOther, nonLiteral, scannedSpecifiers }
}
function applyEdits(text: string, edits: Edit[]): string {
    let out = text
    for (const e of [...edits].sort((a, b) => b.start - a.start)) {
        const q = (e as any).quote ?? "'"
        out = out.slice(0, e.start) + q + e.to + q + out.slice(e.end)
    }
    return out
}
function collectScanFiles(roots: string[]): string[] {
    const out: string[] = []
    for (const root of roots) {
        if (!isDir(root)) continue
        for (const d of listDirsRecursive(root)) {
            for (const f of fs.readdirSync(d)) {
                if (SCAN_EXTS.some((e) => f.endsWith(e)) && isFile(path.join(d, f))) out.push(path.join(d, f))
            }
        }
    }
    return [...new Set(out)].sort()
}
function discoverAppsApiRoots(): string[] {
    const roots: string[] = []
    const tier = path.join(ROOT, 'apps', 'api', 'tier')
    if (isDir(tier)) {
        for (const e of fs.readdirSync(tier, { withFileTypes: true })) {
            if (!e.isDirectory()) continue
            const d = path.join(tier, e.name)
            if (isFile(path.join(d, 'tsconfig.json'))) roots.push(isDir(path.join(d, 'src')) ? path.join(d, 'src') : d)
        }
    }
    const shared = sharedDir()
    if (isFile(path.join(shared, 'tsconfig.json'))) roots.push(isDir(path.join(shared, 'src')) ? path.join(shared, 'src') : shared)
    return roots.sort()
}

// ── canonicalization helpers ───────────────────────────────────────────────

function canonicalWorkspace(input: string): string {
    const cands = [
        path.isAbsolute(input) ? input : '',
        path.resolve(ROOT, input),
        path.resolve(ROOT, 'apps', 'api', input),
        path.resolve(ROOT, 'apps', 'api', 'tier', input),
    ].filter(Boolean)
    for (const c of cands) if (isDir(c) && (isDir(path.join(c, 'src')) || isFile(path.join(c, 'tsconfig.json')))) return c
    throw new Error(`workspace not found: ${input} (tried repo-relative, apps/api/<v>, apps/api/tier/<v>)`)
}
function canonicalDirFilter(wsAbs: string, input: string): string {
    if (path.isAbsolute(input)) return input
    const v = input.replace(/^\.\//, '')
    const wsRel = relFromRoot(wsAbs)
    const stripped = v.startsWith(wsRel + '/') ? v.slice(wsRel.length + 1) : v
    const cands = [path.resolve(wsAbs, stripped), path.resolve(wsAbs, 'src', stripped), path.resolve(ROOT, v)]
    for (const c of cands) if (isDir(c)) return c
    return cands[0]
}
function gitTopLevel(): string {
    try {
        return execFileSync('git', ['-C', ROOT, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim() || ROOT
    } catch {
        return ROOT
    }
}

// ── commands ───────────────────────────────────────────────────────────────

function cmdGenerate(flags: Record<string, string[]>) {
    const wsInput = flag1(flags, '--workspace')
    if (!wsInput) throw new Error('generate needs --workspace <relpath-under-repo>')
    const wsAbs = canonicalWorkspace(wsInput)
    const dirInput = flag1(flags, '--dir')
    const dirFilterAbs = dirInput ? canonicalDirFilter(wsAbs, dirInput) : null
    const extraOverrides = (flags['--override'] ?? []).map((s) => {
        const parts = s.split(':')
        if (parts.length !== 3) throw new Error(`--override expects <dir>:<prefix>:<subdir>, got: ${s}`)
        return { dir: parts[0], prefix: parts[1], subdir: parts[2] }
    })
    const { moves, directCounts, dirsScanned, dirsQualifying, pairsTotal } = generatePlan(wsAbs, dirFilterAbs, extraOverrides)
    const slugParts = [path.basename(wsAbs)]
    if (dirFilterAbs) slugParts.push(path.basename(dirFilterAbs))
    const plan = {
        version: 1,
        kind: 'api-reorg-pair-fold',
        generatedAt: new Date().toISOString(),
        workspace: relFromRoot(wsAbs),
        dirFilter: dirFilterAbs ? relFromRoot(dirFilterAbs) : null,
        config: {
            leaveDirFragments: LEAVE_FRAGMENTS,
            skipDirNames: [...SKIP_DIR_NAMES],
            hardExclusionsAtSrcRoot: [...HARD_EXCLUSIONS_AT_SRC_ROOT],
            scopeOverrides: [...DEFAULT_OVERRIDES, ...extraOverrides],
        },
        summary: { dirsScanned, dirsQualifying, pairsInQualifyingDirs: pairsTotal, moves: moves.length },
        directCounts,
        moves,
    }
    const json = JSON.stringify(plan, null, 2) + '\n'
    if (hasFlag(flags, '--dry-run')) {
        console.log(`generate (dry-run): workspace=${plan.workspace} dirFilter=${plan.dirFilter ?? '-'} moves=${moves.length} qualifyingDirs=${dirsQualifying} scannedDirs=${dirsScanned}`)
        for (const [d, c] of Object.entries(directCounts)) console.log(`  direct ${d}: ${c.before} -> ${c.after} files (${c.moved} moved, ${c.pairs} pairs)`)
        for (const m of moves) console.log(`  move ${m.from} -> ${m.to}`)
        console.log('--- plan json ---')
        process.stdout.write(json)
        return
    }
    const outInput = flag1(flags, '--out')
    const outAbs = outInput ? path.resolve(process.cwd(), outInput) : path.join(ROOT, 'scripts', 'reorg', `${slugify(slugParts.join('-'))}-plan.json`)
    fs.mkdirSync(path.dirname(outAbs), { recursive: true })
    fs.writeFileSync(outAbs, json)
    console.log(`generate: workspace=${plan.workspace} moves=${moves.length} qualifyingDirs=${dirsQualifying} scannedDirs=${dirsScanned}`)
    for (const [d, c] of Object.entries(directCounts)) console.log(`  direct ${d}: ${c.before} -> ${c.after} files (${c.moved} moved, ${c.pairs} pairs)`)
    console.log(`plan written: ${toPosix(path.relative(ROOT, outAbs))}`)
}

function cmdApply(flags: Record<string, string[]>) {
    const planInput = flag1(flags, '--plan')
    if (!planInput) throw new Error('apply needs --plan <plan.json>')
    const planAbs = path.resolve(process.cwd(), planInput)
    if (!isFile(planAbs)) throw new Error(`plan not found: ${planInput}`)
    const plan = JSON.parse(fs.readFileSync(planAbs, 'utf8'))
    if (!Array.isArray(plan.moves)) throw new Error('plan.moves must be an array')
    const dryRun = hasFlag(flags, '--dry-run')
    const scope = flag1(flags, '--rewrite-scope') ?? 'workspace'
    if (scope !== 'workspace' && scope !== 'apps-api') throw new Error(`--rewrite-scope must be workspace|apps-api, got: ${scope}`)
    const wsAbs = canonicalWorkspace(plan.workspace)
    const gitRoot = gitTopLevel()
    const toAbs = (rel: string) => path.resolve(gitRoot, rel)
    const moveMap = new Map<string, string>()
    for (const m of plan.moves) moveMap.set(toAbs(m.from), toAbs(m.to))
    // pre-flight (real runs): sources exist, targets absent
    if (!dryRun) {
        for (const m of plan.moves) {
            if (!isFile(toAbs(m.from))) throw new Error(`move source missing: ${m.from}`)
            if (fs.existsSync(toAbs(m.to))) throw new Error(`move target already exists: ${m.to}`)
        }
    } else {
        for (const m of plan.moves) {
            if (!isFile(toAbs(m.from))) throw new Error(`move source missing: ${m.from}`)
        }
    }
    const ts = loadTypeScript()
    const roots = scope === 'workspace' ? [isDir(path.join(wsAbs, 'src')) ? path.join(wsAbs, 'src') : wsAbs] : discoverAppsApiRoots()
    const files = collectScanFiles(roots)
    const scanned: any[] = []
    const unresolvedShared: any[] = []
    const unresolvedBffTrap: any[] = []
    const unresolvedOther: any[] = []
    const nonLiteralImports: any[] = []
    const totalsByKind: Record<string, number> = {}
    let totalRewrites = 0
    let totalSpecifiers = 0
    for (const f of files) {
        const r = scanAndCompute(ts, f, moveMap)
        totalSpecifiers += r.scannedSpecifiers
        unresolvedShared.push(...r.unresolvedShared)
        unresolvedBffTrap.push(...r.unresolvedBffTrap)
        unresolvedOther.push(...r.unresolvedOther)
        nonLiteralImports.push(...r.nonLiteral)
        if (r.edits.length) {
            const byKind: Record<string, number> = {}
            for (const e of r.edits) {
                byKind[e.kind] = (byKind[e.kind] ?? 0) + 1
                totalsByKind[e.kind] = (totalsByKind[e.kind] ?? 0) + 1
            }
            totalRewrites += r.edits.length
            scanned.push({
                file: relFromRoot(moveMap.get(f) ?? f),
                fromFile: relFromRoot(f),
                rewrites: r.edits.length,
                byKind,
                edits: r.edits.map((e: Edit) => ({ line: e.line, kind: e.kind, from: e.from, to: e.to })),
                _absOld: f,
                _absNew: moveMap.get(f) ?? f,
                _text: r.text,
                _editsRaw: r.edits,
            })
        }
    }
    const reportBase = path.basename(planAbs).replace(/-plan\.json$/, '').replace(/\.json$/, '')
    const reportAbs = flag1(flags, '--report')
        ? path.resolve(process.cwd(), flag1(flags, '--report')!)
        : path.join(ROOT, 'scripts', 'reorg', `${reportBase}-report.json`)
    const movesApplied: string[] = []
    if (!dryRun) {
        for (const m of plan.moves) {
            fs.mkdirSync(path.dirname(toAbs(m.to)), { recursive: true })
            execFileSync('git', ['-C', gitRoot, 'mv', '--', m.from, m.to], { stdio: 'inherit' })
            movesApplied.push(`${m.from} -> ${m.to}`)
        }
        for (const s of scanned) {
            fs.writeFileSync(s._absNew, applyEdits(s._text, s._editsRaw))
        }
        fs.mkdirSync(path.dirname(reportAbs), { recursive: true })
    }
    const publicFiles = scanned.map(({ _absOld, _absNew, _text, _editsRaw, ...rest }) => rest)
    const report = {
        version: 1,
        kind: 'api-reorg-apply-report',
        generatedAt: new Date().toISOString(),
        dryRun,
        plan: relFromRoot(planAbs),
        workspace: plan.workspace,
        rewriteScope: scope,
        movesPlanned: plan.moves.length,
        movesApplied,
        summary: {
            filesScanned: files.length,
            specifiersScanned: totalSpecifiers,
            filesRewritten: scanned.length,
            totalRewrites,
            byKind: totalsByKind,
            unresolvedShared: unresolvedShared.length,
            unresolvedBffTrap: unresolvedBffTrap.length,
            unresolvedOther: unresolvedOther.length,
            nonLiteralImports: nonLiteralImports.length,
        },
        files: publicFiles,
        unresolvedShared,
        unresolvedBffTrap,
        unresolvedOther,
        nonLiteralImports,
    }
    if (!dryRun) fs.writeFileSync(reportAbs, JSON.stringify(report, null, 2) + '\n')
    console.log(
        `apply${dryRun ? ' (dry-run)' : ''}: workspace=${plan.workspace} scope=${scope} moves=${plan.moves.length}${dryRun ? ' (not executed)' : ' applied'} ` +
            `scannedFiles=${files.length} specifiers=${totalSpecifiers} rewrites=${totalRewrites} filesRewritten=${scanned.length} ` +
            `byKind=${JSON.stringify(totalsByKind)} unresolvedShared=${unresolvedShared.length} unresolvedBffTrap=${unresolvedBffTrap.length} unresolvedOther=${unresolvedOther.length} nonLiteral=${nonLiteralImports.length}`
    )
    for (const f of publicFiles) console.log(`  rewrite ${f.file} (${f.rewrites}): ${f.edits.map((e: any) => `${e.kind} '${e.from}' -> '${e.to}'`).join('; ')}`)
    for (const u of unresolvedShared) console.log(`  unresolved-shared ${u.file}:${u.line} '${u.specifier}'`)
    for (const u of unresolvedBffTrap) console.log(`  unresolved-bff-trap ${u.file}:${u.line} '${u.specifier}' pattern=${u.pattern ?? '-'}`)
    for (const u of nonLiteralImports) console.log(`  non-literal ${u.kind} ${u.file}:${u.line}`)
    if (dryRun) {
        console.log(`report would be written to: ${toPosix(path.relative(ROOT, reportAbs))} (dry-run: not written)`)
        console.log('--- report json ---')
        process.stdout.write(JSON.stringify(report, null, 2) + '\n')
    } else {
        console.log(`report written: ${toPosix(path.relative(ROOT, reportAbs))}`)
    }
}

// ── main ───────────────────────────────────────────────────────────────────

try {
    const argv = process.argv
    if (argv.includes('--help') || argv.includes('-h') || argv.length < 3) {
        console.log(USAGE)
        process.exit(argv.length < 3 ? 2 : 0)
    }
    const { mode, flags } = parseArgs(argv)
    if (mode === 'generate') cmdGenerate(flags)
    else if (mode === 'apply') cmdApply(flags)
    else {
        console.error(`unknown mode: ${mode}\n\n${USAGE}`)
        process.exit(2)
    }
} catch (e: any) {
    console.error(`error: ${e?.message ?? String(e)}`)
    process.exit(1)
}
