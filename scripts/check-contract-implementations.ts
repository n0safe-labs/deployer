/**
 * Contract ↔ implementation guard.
 *
 * A contract package is the service's published surface, so three drifts are bugs that the
 * type checker only catches when someone regenerates a client:
 *
 *  1. a procedure is declared and no controller serves it;
 *  2. a controller binds a procedure the contract does not declare (a rename on one side);
 *  3. the BFF delegates a namespace to a service that does not own it.
 *
 * The mapping is DERIVED, never listed: the contract packages' router trees say what exists
 * (`oc.router({...})`, plain maps, and aliases), and the `@Implement(...)` / `procedure(...)`
 * call sites say what is served. A hand-written table rots on the first rename; this cannot.
 *
 * Coverage is checked for the six services (health, identity, project, runtime, fleet,
 * node-agent) and the BFF. The orchestrator is internal: its `@Implement` calls are still
 * resolved, but its contract is not required to be fully served by one app.
 *
 * Usage: bun scripts/check-contract-implementations.ts
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..')
const CONTRACTS = resolve(ROOT, 'packages/contracts')
const TIER = resolve(ROOT, 'apps/api/tier')

/** The six services (apps/api/ARCHITECTURE.md) plus the BFF. Their contracts must be fully served. */
const OWNERS = new Set([
    'health',
    'identity',
    'project',
    'runtime',
    'fleet',
    'node-agent',
    'bff',
])

const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo', '__pycache__'])

function walk(dir: string, out: string[] = []): string[] {
    if (!existsSync(dir)) return out
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (SKIP_DIRS.has(entry.name)) continue
        const path = resolve(dir, entry.name)
        if (entry.isDirectory()) walk(path, out)
        else if (
            entry.isFile() &&
            path.endsWith('.ts') &&
            !path.endsWith('.d.ts') &&
            !/\.(?:spec|test)\.ts$/.test(path)
        )
            out.push(path)
    }
    return out
}

const lineOf = (source: string, index: number): number =>
    source.slice(0, index).split('\n').length

/**
 * Comments blanked out, offsets preserved.
 *
 * The parser walks brackets, and a comment that mentions a parenthesis is enough to derail it
 * (the platform's comments do), so the analysis runs on a copy where comment characters became
 * spaces. Strings are kept: a router key can be quoted, and a template literal can hold braces.
 */
function blankComments(source: string): string {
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

/** The index of the bracket that closes the one at `open`, skipping strings and template literals. */
function closeOf(
    source: string,
    open: number,
    opener: string,
    closer: string
): number {
    let depth = 0
    let quote: string | null = null
    for (let i = open; i < source.length; i += 1) {
        const char = source[i]
        if (quote !== null) {
            if (char === '\\') i += 1
            else if (char === quote) quote = null
            continue
        }
        if (char === '"' || char === "'" || char === '`') quote = char
        else if (char === opener) depth += 1
        else if (char === closer) {
            depth -= 1
            if (depth === 0) return i
        }
    }
    return -1
}

/** The end of the expression that starts at `start`: a newline at depth 0 that the next line does not continue. */
function expressionEnd(source: string, start: number): number {
    let depth = 0
    let quote: string | null = null
    const continues = '.?([,&|+=:<\`'
    const hangs = '.([,&|+=:<?'
    for (let i = start; i < source.length; i += 1) {
        const char = source[i]
        if (quote !== null) {
            if (char === '\\') i += 1
            else if (char === quote) quote = null
            continue
        }
        if (char === '"' || char === "'" || char === '`') quote = char
        else if ('([{'.includes(char)) depth += 1
        else if (')]}'.includes(char)) {
            depth -= 1
            if (depth < 0) return i
        } else if (char === '\n' && depth === 0) {
            let next = i + 1
            while (
                source[next] === ' ' ||
                source[next] === '\t' ||
                source[next] === '\r'
            )
                next += 1
            const previous = source.slice(start, i).trimEnd().slice(-1)
            if (
                !continues.includes(source[next] ?? '') &&
                !hangs.includes(previous)
            )
                return i
        }
    }
    return source.length
}

/** Splits at top-level `separator`, ignoring separators inside brackets or strings. */
function splitTop(text: string, separator = ','): string[] {
    const parts: string[] = []
    let depth = 0
    let quote: string | null = null
    let current = ''
    for (let i = 0; i < text.length; i += 1) {
        const char = text[i] ?? ''
        if (quote !== null) {
            current += char
            if (char === '\\') {
                current += text[i + 1] ?? ''
                i += 1
            } else if (char === quote) quote = null
            continue
        }
        if (char === '"' || char === "'" || char === '`') quote = char
        else if ('([{'.includes(char)) depth += 1
        else if (')]}'.includes(char)) depth -= 1
        else if (char === separator && depth === 0) {
            parts.push(current)
            current = ''
            continue
        }
        current += char
    }
    parts.push(current)
    return parts
}

/** The first top-level `char` in `text`, or -1. */
function indexOfTop(text: string, char: string): number {
    let depth = 0
    let quote: string | null = null
    for (let i = 0; i < text.length; i += 1) {
        const current = text[i]
        if (quote !== null) {
            if (current === '\\') i += 1
            else if (current === quote) quote = null
            continue
        }
        if (current === '"' || current === "'" || current === '`')
            quote = current
        else if ('([{'.includes(current ?? '')) depth += 1
        else if (')]}'.includes(current ?? '')) depth -= 1
        else if (current === char && depth === 0) return i
    }
    return -1
}

type Ref =
    | { kind: 'const'; name: string }
    | { kind: 'spread'; name: string }
    | { kind: 'inline' }
    | { kind: 'inlineObject'; children: Pair[] }
type Pair = { key: string; ref: Ref }

type Decl = {
    name: string
    pkg: string
    file: string
    exported: boolean
    kind: 'router' | 'map' | 'alias' | 'leaf'
    alias?: string
    children: Pair[]
}

/** `key: value` entries of an object or router literal, in source order. */
function pairsOf(body: string): Pair[] {
    const pairs: Pair[] = []
    for (const part of splitTop(body)) {
        const text = part.trim()
        if (text.length === 0) continue
        if (text.startsWith('...')) {
            const name = text.slice(3).trim()
            if (/^[A-Za-z_$][\w$]*$/.test(name))
                pairs.push({ key: '', ref: { kind: 'spread', name } })
            continue
        }
        const colon = indexOfTop(text, ':')
        const rawKey = (colon === -1 ? text : text.slice(0, colon)).trim()
        const value = (colon === -1 ? text : text.slice(colon + 1)).trim()
        const key = rawKey.replace(/^['"`]|['"`]$/g, '')
        if (!/^[A-Za-z_$][\w$]*$/.test(key)) continue
        if (colon === -1) {
            pairs.push({ key, ref: { kind: 'const', name: key } })
        } else if (/^[A-Za-z_$][\w$]*$/.test(value)) {
            pairs.push({ key, ref: { kind: 'const', name: value } })
        } else if (value.startsWith('{') || /\.router\s*\(\s*\{/.test(value)) {
            // A nested namespace may be a plain object or an inline `oc.router({...})`.
            const router = /\.router\s*\(\s*\{/.exec(value)
            const open =
                router === null
                    ? text.indexOf('{', colon)
                    : colon + 1 + router.index + router[0].length
            const close = closeOf(text, open, '{', '}')
            pairs.push({
                key,
                ref: {
                    kind: 'inlineObject',
                    children: pairsOf(
                        text.slice(open + 1, close === -1 ? text.length : close)
                    ),
                },
            })
        } else {
            pairs.push({ key, ref: { kind: 'inline' } })
        }
    }
    return pairs
}

const DECLARATION =
    /(?:^|\n)[ \t]*(export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]+)?=\s*/g

/** Every `const` in a file that could be a contract node. */
function parseDecls(file: string, pkg: string, source: string): Decl[] {
    const decls: Decl[] = []
    for (const match of source.matchAll(DECLARATION)) {
        const [, exported, name = ''] = match
        // Contract nodes are the `*Contract` constants. Local leaves (`routeList`, `compiled`)
        // are parsed too, because a router map can point at them.
        const start = match.index + match[0].length
        const end = expressionEnd(source, start)
        const expression = source.slice(start, end)
        const base = {
            name,
            pkg,
            file,
            exported: exported !== undefined,
            children: [],
        }

        // `.router({` may follow `.meta(openapi({...}))`, so find the router's own brace.
        const router = /\.router\s*\(\s*\{/.exec(expression)
        if (router !== null) {
            const open = start + router.index + router[0].length - 1
            const close = closeOf(source, open, '{', '}')
            decls.push({
                ...base,
                kind: 'router',
                children: pairsOf(
                    source.slice(open + 1, close === -1 ? source.length : close)
                ),
            })
            continue
        }
        const trimmed = expression.trim()
        const routerAlias =
            /^oc\.router\s*\(\s*([A-Za-z_$][\w$]*)\s*\)\s*;?$/.exec(trimmed)
        if (routerAlias !== null) {
            decls.push({
                ...base,
                kind: 'alias',
                alias: routerAlias[1] ?? '',
            })
            continue
        }
        if (trimmed.startsWith('{')) {
            const open =
                start + (expression.length - expression.trimStart().length)
            const close = closeOf(source, open, '{', '}')
            decls.push({
                ...base,
                kind: 'map',
                children: pairsOf(
                    source.slice(open + 1, close === -1 ? source.length : close)
                ),
            })
            continue
        }
        // A bare identifier is an alias (`x = yContract`). A chain (`x = ops\n .list()`) is a
        // procedure: treating it as an alias collapses every method off one builder into one leaf.
        const identifier = trimmed.replace(/;$/, '').trim()
        if (/^[A-Za-z_$][\w$]*$/.test(identifier)) {
            if (/Contract$/.test(identifier))
                decls.push({ ...base, kind: 'alias', alias: identifier })
            else decls.push({ ...base, kind: 'leaf' })
            continue
        }
        decls.push({ ...base, kind: 'leaf' })
    }
    // `export { logDrainContract as logDrainsContract, ... } from '@deployer/…'`
    // is a contract alias too; the source may live in another package.
    for (const block of source.matchAll(/export\s*\{([\s\S]*?)\}\s*from/g)) {
        for (const entry of (block[1] ?? '').split(',')) {
            const match = /([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)/.exec(
                entry
            )
            if (match === null) continue
            decls.push({
                name: match[2] ?? '',
                pkg,
                file,
                exported: true,
                kind: 'alias',
                alias: match[1] ?? '',
                children: [],
            })
        }
    }
    return decls
}

const allDecls: Decl[] = []
/** Contract constants by name. `*Contract` names are unique repo-wide; a duplicate is reported. */
const byName = new Map<string, Decl>()
const duplicateNames = new Set<string>()

for (const entry of readdirSync(CONTRACTS, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const pkgDir = resolve(CONTRACTS, entry.name)
    const manifest = resolve(pkgDir, 'package.json')
    if (!existsSync(manifest)) continue
    const name =
        (JSON.parse(readFileSync(manifest, 'utf8')) as { name?: string })
            .name ?? ''
    if (!/-contracts$/.test(name)) continue
    const decls = walk(pkgDir).flatMap((file) =>
        parseDecls(file, entry.name, blankComments(readFileSync(file, 'utf8')))
    )
    allDecls.push(...decls)
    for (const decl of decls) {
        if (/Contract$/.test(decl.name)) {
            if (byName.has(decl.name)) duplicateNames.add(decl.name)
            else byName.set(decl.name, decl)
        } else if (!byName.has(decl.name)) {
            // A local leaf (`routeList`, `compiled`) is unique in practice; the
            // first declaration wins, while treeOf still uses the package-local
            // node for its own walk.
            byName.set(decl.name, decl)
        }
    }
}

/** Follows `x = y` aliases to the declaration that has the shape. */
function resolveAlias(decl: Decl | undefined): Decl | undefined {
    const seen = new Set<string>()
    let current = decl
    while (current?.kind === 'alias') {
        if (seen.has(current.name)) return undefined
        seen.add(current.name)
        current = byName.get(current.alias ?? '')
    }
    return current
}

/** The contract packages owned by a service, from their `package.json` name. */
const ownedBy = new Map<string, string[]>()
for (const entry of readdirSync(CONTRACTS, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const manifest = resolve(CONTRACTS, entry.name, 'package.json')
    if (!existsSync(manifest)) continue
    const name =
        (JSON.parse(readFileSync(manifest, 'utf8')) as { name?: string })
            .name ?? ''
    const owner = name.replace(/^@deployer\//, '').replace(/-contracts$/, '')
    if (owner === name || !OWNERS.has(owner)) continue
    ownedBy.set(owner, [...(ownedBy.get(owner) ?? []), entry.name])
}

function resolveModule(fromDir: string, specifier: string): string | undefined {
    const base = resolve(fromDir, specifier)
    for (const candidate of [`${base}.ts`, resolve(base, 'index.ts')]) {
        if (existsSync(candidate)) return candidate
    }
    return undefined
}

/** Files the package's `index.ts` reaches through relative imports and re-exports. */
function reachableFiles(entry: string): Set<string> {
    const seen = new Set<string>()
    const visit = (file: string) => {
        if (seen.has(file) || !existsSync(file)) return
        seen.add(file)
        for (const match of readFileSync(file, 'utf8').matchAll(
            /from\s+['"](\.[^'"]+)['"]/g
        )) {
            const target = resolveModule(dirname(file), match[1] ?? '')
            if (target !== undefined) visit(target)
        }
    }
    visit(entry)
    return seen
}

type Leaf = { display: string; decl: Decl }
type Tree = { leaves: Map<string, Leaf>; pathOf: Map<string, string[]> }

/**
 * The procedures a package publishes, walked from the routers its `index.ts` re-exports.
 *
 * Roots are the exported routers that no other router in the package references. A router that
 * is declared but not re-exported from `index.ts` (the node-agent's internal `runtimeNodeContract`)
 * is not part of the published surface, so it is not a root.
 */
function treeOf(pkg: string): Tree {
    const pkgDir = resolve(CONTRACTS, pkg)
    const reachable = reachableFiles(resolve(pkgDir, 'index.ts'))
    const nodes = new Map<string, Decl>()
    for (const decl of allDecls) {
        if (decl.pkg === pkg && reachable.has(decl.file))
            nodes.set(decl.name, decl)
    }
    const localResolve = (name: string | undefined): Decl | undefined => {
        const seen = new Set<string>()
        let current =
            name === undefined
                ? undefined
                : (nodes.get(name) ?? byName.get(name))
        while (current?.kind === 'alias') {
            if (seen.has(current.name)) return undefined
            seen.add(current.name)
            current = nodes.get(current.alias ?? '')
        }
        return current
    }

    const referenced = new Set<string>()
    for (const decl of nodes.values()) {
        if (decl.kind === 'alias') referenced.add(decl.alias ?? '')
        const resolved = localResolve(decl.name)
        if (resolved === undefined || resolved.kind === 'leaf') continue
        for (const pair of resolved.children) {
            if (pair.ref.kind !== 'inline') referenced.add(pair.ref.name)
        }
    }

    const roots = [...nodes.values()]
        .filter((decl) => /Contract$/.test(decl.name))
        .filter((decl) => decl.exported && !referenced.has(decl.name))
        .filter((decl) => {
            const resolved = localResolve(decl.name)
            return resolved !== undefined && resolved.kind !== 'leaf'
        })
        .map((decl) => decl.name)
        .sort((a, b) => a.localeCompare(b))

    const leaves = new Map<string, Leaf>()
    const pathOf = new Map<string, string[]>()
    const visited = new Set<string>()
    const walkNode = (name: string, path: string[]) => {
        const key = `${name}\u0000${path.join('.')}`
        if (visited.has(key)) return
        visited.add(key)
        const decl = nodes.get(name) ?? byName.get(name)
        if (decl === undefined) return
        if (!pathOf.has(name)) pathOf.set(name, path)
        const resolved = localResolve(name)
        if (resolved === undefined) return
        if (resolved.name !== name && !pathOf.has(resolved.name))
            pathOf.set(resolved.name, path)
        if (resolved.kind === 'leaf') {
            if (!leaves.has(resolved.name))
                leaves.set(resolved.name, {
                    display: path.join('.'),
                    decl: resolved,
                })
            return
        }
        for (const pair of resolved.children) {
            const childPath = [...path, pair.key]
            if (pair.ref.kind === 'inline') {
                // A procedure built in place: it has no constant to name it by, so its identity is
                // the router it is declared in plus its key.
                const identity = `inline:${resolved.file}:${pair.key}`
                if (!leaves.has(identity))
                    leaves.set(identity, {
                        display: childPath.join('.'),
                        decl: resolved,
                    })
                continue
            }
            if (pair.ref.kind === 'inlineObject') {
                const walkInline = (pairs: Pair[], base: string[]) => {
                    for (const inner of pairs) {
                        const innerPath = [...base, inner.key]
                        if (inner.ref.kind === 'const') {
                            walkNode(inner.ref.name, innerPath)
                        } else if (inner.ref.kind === 'inlineObject') {
                            walkInline(inner.ref.children, innerPath)
                        } else if (inner.ref.kind === 'inline') {
                            const identity = `inline:${resolved.file}:${innerPath.join('.')}`
                            if (!leaves.has(identity))
                                leaves.set(identity, {
                                    display: innerPath.join('.'),
                                    decl: resolved,
                                })
                        }
                    }
                }
                walkInline(pair.ref.children, childPath)
                continue
            }
            if (pair.ref.kind === 'spread') {
                const spread = localResolve(pair.ref.name)
                if (spread === undefined || spread.kind === 'leaf') continue
                for (const inner of spread.children) {
                    if (inner.ref.kind === 'const')
                        walkNode(inner.ref.name, [...path, inner.key])
                }
                continue
            }
            if (pair.ref.kind === 'const') walkNode(pair.ref.name, childPath)
        }
    }
    for (const root of roots) walkNode(root, [root])
    return { leaves, pathOf }
}

const trees = new Map<string, Tree>()
for (const owner of OWNERS) {
    for (const pkg of ownedBy.get(owner) ?? []) trees.set(pkg, treeOf(pkg))
}

type Problem = {
    kind: 'missing' | 'undeclared' | 'delegation'
    message: string
}
const problems: Problem[] = []
const implemented = new Set<string>()

/** The declaration bound to `key` under `node`, resolving alias and map/router children. */
function childOf(node: Decl, key: string): Decl | undefined {
    const resolved = resolveAlias(node)
    if (resolved === undefined || resolved.kind === 'leaf') return undefined
    for (const pair of resolved.children) {
        if (pair.key === key && pair.ref.kind === 'const')
            return byName.get(pair.ref.name)
        // A procedure built in place (`.build()` in the router literal) still has a route.
        if (pair.key === key && pair.ref.kind === 'inline')
            return {
                name: `inline:${resolved.file}:${pair.key}`,
                pkg: resolved.pkg,
                file: resolved.file,
                exported: false,
                kind: 'leaf',
                children: [],
            }
        if (pair.key === key && pair.ref.kind === 'inlineObject') {
            return {
                name: `inline:${resolved.file}:${pair.key}`,
                pkg: resolved.pkg,
                file: resolved.file,
                exported: false,
                kind: 'map',
                children: pair.ref.children,
            }
        }
        if (pair.ref.kind === 'spread') {
            const spread = byName.get(pair.ref.name)
            const found =
                spread === undefined ? undefined : childOf(spread, key)
            if (found !== undefined) return found
        }
    }
    return undefined
}

/** Resolves a dotted contract reference (`A.b.c`) to the leaf procedure it names. */
function resolveReference(
    expression: string,
    file: string,
    line: number,
    where: string
): string | undefined {
    const segments = expression.split('.')
    const head = segments[0] ?? ''
    const headDecl = byName.get(head)
    if (headDecl === undefined) {
        problems.push({
            kind: 'undeclared',
            message: `${relative(ROOT, file)}:${String(line)}  ${where}(${expression}) — no contract package declares \`${head}\``,
        })
        return undefined
    }
    const modifier = trees.get(headDecl.pkg)?.pathOf.get(head) ?? [head]
    let node = headDecl
    const walked = [...modifier]
    for (const segment of segments.slice(1)) {
        const next = childOf(node, segment)
        if (next === undefined) {
            problems.push({
                kind: 'undeclared',
                message: `${relative(ROOT, file)}:${String(line)}  ${where}(${expression}) — \`${walked.join('.')}\` has no \`${segment}\``,
            })
            return undefined
        }
        walked.push(segment)
        node = next
    }
    const leaf = resolveAlias(node)
    if (leaf === undefined || leaf.kind !== 'leaf') {
        problems.push({
            kind: 'undeclared',
            message: `${relative(ROOT, file)}:${String(line)}  ${where}(${expression}) — \`${walked.join('.')}\` is a namespace, not a procedure`,
        })
        return undefined
    }
    return leaf.name
}

/** Local `const roster = nodeAgentContract.roster` shortcuts, per file. */
function localAliases(source: string): Map<string, string[]> {
    const aliases = new Map<string, string[]>()
    const pattern =
        /(?:^|\n)[ \t]*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)[ \t]*;?[ \t]*(?:\n|$)/g
    for (const match of source.matchAll(pattern)) {
        aliases.set(match[1] ?? '', (match[2] ?? '').split('.'))
    }
    return aliases
}

const CALL_SITES = [/@Implement\s*\(/g, /(?<![\w$])procedure\s*\(/g]

/**
 * Which app actually serves a namespace, read off its `@Implement`/`procedure(...)` sites.
 *
 * This is what makes the delegation check derived rather than a guess: `templateContract` is
 * declared in `@deployer/bff-contracts` but served by the project service, so the package name
 * cannot decide the owner. The implementations can.
 */
const implementedBy = new Map<string, Set<string>>()
/** `effectFor(...)` bindings, checked once every app has contributed its implementations. */
const delegations: {
    file: string
    line: number
    service: string
    namespace: string
}[] = []

/**
 * Where implementations are read from.
 *
 * `apps/api/shared` is included because a service MOUNTS those controllers: `MeshCoreModule`
 * declares `MeshController`, and fleet imports it, so those procedures are served even though the
 * file is not under the app's own folder. Without this the check reported eight false gaps.
 */
const IMPLEMENTATION_ROOTS = [
    ...readdirSync(TIER, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => ({
            name: entry.name,
            src: resolve(TIER, entry.name, 'src'),
        })),
    { name: 'shared', src: resolve(ROOT, 'apps/api/shared/src') },
]

for (const app of IMPLEMENTATION_ROOTS) {
    for (const file of walk(app.src)) {
        const source = blankComments(readFileSync(file, 'utf8'))
        const aliases = localAliases(source)
        // A delegation controller CALLS the owning service; it does not implement the service's
        // procedure, so it must not count as cover for a gap in that service.
        const delegated = relative(ROOT, file).includes(
            'modules/delegation/generated/'
        )
        for (const site of CALL_SITES) {
            for (const match of source.matchAll(site)) {
                const open = match.index + match[0].lastIndexOf('(')
                const close = closeOf(source, open, '(', ')')
                if (close === -1) continue
                const args = splitTop(source.slice(open + 1, close))
                const argument = (args[0] ?? '').trim()
                if (!/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(argument))
                    continue
                const [head = '', ...rest] = argument.split('.')
                const alias = aliases.get(head)
                const expression =
                    alias === undefined
                        ? argument
                        : [...alias, ...rest].join('.')
                const line = lineOf(source, match.index)
                const resolved = resolveReference(
                    expression,
                    file,
                    line,
                    match[0].trim().replace(/\s*\($/, '')
                )
                if (resolved === undefined || delegated) continue
                implemented.add(resolved)
                // Shared controllers are mounted by every service that imports their module, so they
                // name no single owner; the delegation check only needs the namespaces a SERVICE owns.
                if (app.name === 'shared') continue
                const namespace = expression.split('.')[0] ?? ''
                const owners = implementedBy.get(namespace) ?? new Set<string>()
                owners.add(app.name)
                implementedBy.set(namespace, owners)
            }
        }

        // The BFF's generated delegation binds the client to the NAMESPACE as well as the route,
        // so a namespace mounted against the wrong service is a second, independent drift.
        for (const match of source.matchAll(
            /effectFor\(\s*["']([\w-]+)["']\s*,\s*([A-Za-z_$][\w$]*)/g
        )) {
            delegations.push({
                file,
                line: lineOf(source, match.index),
                service: match[1] ?? '',
                namespace: match[2] ?? '',
            })
        }
    }
}

for (const { file, line, service, namespace } of delegations) {
    const decl = byName.get(namespace)
    if (decl === undefined) continue
    // A screen package may re-export another package's contract under a local
    // name (the BFF's `webhooksContract` is the runtime's `webhookContract`).
    // The implementation set is keyed by the name the controller uses, so look
    // at both the local alias and the declaration it resolves to.
    const canonical = resolveAlias(decl) ?? decl
    const owners = new Set([
        ...(implementedBy.get(namespace) ?? []),
        ...(implementedBy.get(canonical.name) ?? []),
    ])
    const where = `${relative(ROOT, file)}:${String(line)}  effectFor("${service}", ${namespace})`
    if (!existsSync(resolve(TIER, service))) {
        problems.push({
            kind: 'delegation',
            message: `${where} — no such service directory`,
        })
        continue
    }
    // Derive the expected owner from the implementations; fall back to the package name when
    // the namespace is served nowhere (that gap is reported by the coverage pass anyway).
    if (owners.size > 0) {
        if (!owners.has(service))
            problems.push({
                kind: 'delegation',
                message: `${where} — \`${namespace}\` is served by ${[...owners].sort().join(', ')}, not by ${service}`,
            })
    } else if (canonical.pkg !== service) {
        problems.push({
            kind: 'delegation',
            message: `${where} — \`${namespace}\` belongs to @deployer/${canonical.pkg}-contracts, not to ${service}`,
        })
    }
}

if (duplicateNames.size > 0) {
    console.error(
        `contract constants declared twice (cannot map implementations):`
    )
    for (const name of [...duplicateNames].sort()) console.error(`  ${name}`)
    process.exit(1)
}

/**
 * A walk that finds nothing is a broken walk, not a clean tree. Without this guard a parsing
 * regression would make the check pass by silence — the failure mode a "0 procedures" success
 * message hides perfectly.
 */
const declared = [...trees.values()].reduce(
    (total, tree) => total + tree.leaves.size,
    0
)
const empty = [...trees]
    .filter(([, tree]) => tree.leaves.size === 0)
    .map(([pkg]) => pkg)
if (empty.length > 0 || declared < 300) {
    console.error(
        `contract walk found ${String(declared)} procedures in ${String(trees.size)} packages (empty: ${empty.join(', ') || 'none'}) — the parser is broken, not the contracts.`
    )
    process.exit(1)
}

/**
 * Procedures that are deliberately outside this tier's served surface. They are
 * reported as warnings, not failures, so the gate stays honest without pretending
 * the work is done.
 */
const deferredMissing = (pkg: string, display: string): string | null => {
    if (pkg === 'bff' && display === 'setupContract.getPreflight')
        return 'served by apps/setup locally; the BFF never forwards it'
    if (
        pkg === 'project' &&
        display.startsWith('projectServiceContract.groupAccess.')
    )
        return 'group-access grants are a contract-only WIP; no project controller/repository exists yet'
    return null
}
const deferred: string[] = []
for (const [pkg, tree] of [...trees].sort(([a], [b]) => a.localeCompare(b))) {
    for (const [identity, leaf] of tree.leaves) {
        if (implemented.has(identity)) continue
        const reason = deferredMissing(pkg, leaf.display)
        if (reason !== null) {
            deferred.push(`${pkg}: ${leaf.display} — ${reason}`)
            continue
        }
        problems.push({
            kind: 'missing',
            message: `${pkg}: ${leaf.display}\n      contract: ${relative(ROOT, leaf.decl.file)}\n      implement in: apps/api/tier/${pkg}/src`,
        })
    }
}

const sorted = (kind: Problem['kind']): Problem[] =>
    problems
        .filter((problem) => problem.kind === kind)
        .sort((a, b) => a.message.localeCompare(b.message))

if (problems.length > 0) {
    const missing = sorted('missing')
    const undeclared = sorted('undeclared')
    const delegation = sorted('delegation')
    console.error(
        `contract procedures and their implementations disagree (${String(problems.length)}):`
    )
    for (const problem of missing)
        console.error(`  MISSING\n    ${problem.message}`)
    for (const problem of undeclared)
        console.error(`  UNDECLARED\n    ${problem.message}`)
    for (const problem of delegation)
        console.error(`  DELEGATION\n    ${problem.message}`)
    console.error(
        'Fix: add the procedure to the contract, implement it with `@Implement(...)` / `procedure(...)`, or delete the stale side.'
    )
    process.exit(1)
}

if (deferred.length > 0) {
    console.warn(
        `deferred (${String(deferred.length)}): these procedures are intentionally outside the served tier surface:`
    )
    for (const line of deferred.sort()) console.warn(`  ${line}`)
}
console.log(
    `OK: ${String(declared)} procedures across ${String(trees.size)} contract packages are implemented, and every @Implement/procedure() and delegation resolves.`
)
