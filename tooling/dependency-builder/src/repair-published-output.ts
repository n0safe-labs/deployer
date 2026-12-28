/**
 * Emergency startup repair for published outputs.
 *
 * Runs BEFORE `main.ts` (and before any static vendor import is resolved), using
 * only Node built-ins so a detached vendor `dist/` cannot break this script.
 * It finds every build-script workspace under packages/, tooling/ and vendor/,
 * merges a detached real `dist/` into `/app/dep-output/packages/<name>/dist`
 * (newer file wins, volume-only files such as esm/cjs are kept), then restores
 * the `dist/` symlink to the volume target.
 *
 *   bun --bun src/repair-published-output.ts --root /app --output /app/dep-output
 *
 * TurboRunner still owns the normal lifecycle; this is only the pre-import heal.
 */
import {
    copyFileSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    readlinkSync,
    renameSync,
    rmSync,
    statSync,
    symlinkSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const SKIP_DIRS = new Set([
    'node_modules',
    'dist',
    '.git',
    '.turbo',
    'coverage',
    '.next',
    'out',
])
const SCAN_ROOTS = ['packages', 'tooling', 'vendor'] as const
const MAX_DEPTH = 10

export interface RepairOptions {
    readonly root: string
    readonly output: string
}

export interface RepairReport {
    readonly packages: number
    readonly merged: string[]
    readonly relinked: string[]
    readonly created: string[]
    readonly copiedFiles: number
}

interface WorkspacePackage {
    readonly name: string
    readonly dir: string
}

function normalizeDir(dir: string): string {
    return dir
        .replace(/\\/g, '/')
        .replace(/^\.\//, '')
        .replace(/^\/+/, '')
        .replace(/\/+$/, '')
}

/** True for `apps/**` and product `products/<x>/<y>/apps/**` paths. */
export function isApplicationDir(dir: string): boolean {
    const normalized = normalizeDir(dir)
    return /^(?:products\/[^/]+\/[^/]+\/)?apps(?:\/|$)/.test(normalized)
}

function hasBuildScript(manifestPath: string): string | undefined {
    try {
        const raw = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
            name?: unknown
            scripts?: { build?: unknown }
        }
        if (typeof raw.name !== 'string' || raw.name === '') return undefined
        if (typeof raw.scripts?.build !== 'string') return undefined
        return raw.name
    } catch {
        return undefined
    }
}

/** Discover build-script workspaces under packages/, tooling/ and vendor/. */
export function discoverBuildPackages(root: string): WorkspacePackage[] {
    const found = new Map<string, WorkspacePackage>()

    const walk = (relativeDir: string, depth: number): void => {
        if (depth > MAX_DEPTH) return
        const absolute = join(root, relativeDir)
        let entries
        try {
            entries = readdirSync(absolute, { withFileTypes: true })
        } catch {
            return
        }

        for (const entry of entries) {
            if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue
            if (entry.name === 'apps') continue
            const childRel = relativeDir === '' ? entry.name : `${relativeDir}/${entry.name}`
            const childAbs = join(root, childRel)
            if (isApplicationDir(childRel)) continue

            const manifest = join(childAbs, 'package.json')
            if (existsSync(manifest)) {
                const name = hasBuildScript(manifest)
                if (name !== undefined && !found.has(name)) {
                    found.set(name, { name, dir: childRel })
                }
            }
            // Descend: a workspace can contain nested workspaces.
            walk(childRel, depth + 1)
        }
    }

    for (const top of SCAN_ROOTS) {
        const topPath = join(root, top)
        if (!existsSync(topPath)) continue
        const entries = readdirSync(topPath, { withFileTypes: true })
        for (const entry of entries) {
            if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue
            if (entry.name === 'apps') continue
            const childRel = `${top}/${entry.name}`
            if (isApplicationDir(childRel)) continue
            const childAbs = join(root, childRel)
            const manifest = join(childAbs, 'package.json')
            if (existsSync(manifest)) {
                const name = hasBuildScript(manifest)
                if (name !== undefined && !found.has(name)) {
                    found.set(name, { name, dir: childRel })
                }
            }
            walk(childRel, 1)
        }
    }

    return [...found.values()].sort((a, b) => a.name.localeCompare(b.name))
}

function tempSuffix(): string {
    return `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function removePath(path: string): void {
    const existing = lstatSync(path, { throwIfNoEntry: false })
    if (existing === undefined) return
    if (existing.isDirectory() && !existing.isSymbolicLink()) {
        rmSync(path, { recursive: true, force: true })
    } else {
        rmSync(path, { force: true })
    }
}

/** Merge `from` into `to`, keeping the newer file on conflicts and atomic renames. */
export function mergeDistInto(
    from: string,
    to: string
): { copiedFiles: number } {
    mkdirSync(to, { recursive: true })
    let copiedFiles = 0

    for (const entry of readdirSync(from, { withFileTypes: true })) {
        const source = join(from, entry.name)
        const destination = join(to, entry.name)

        if (entry.isDirectory()) {
            copiedFiles += mergeDistInto(source, destination).copiedFiles
            continue
        }

        if (entry.isSymbolicLink()) {
            const target = readlinkSync(source)
            const existing = lstatSync(destination, { throwIfNoEntry: false })
            if (
                existing?.isSymbolicLink() === true &&
                readlinkSync(destination) === target
            ) {
                continue
            }
            if (existing !== undefined) removePath(destination)
            symlinkSync(target, destination)
            copiedFiles += 1
            continue
        }

        const sourceStat = statSync(source)
        const destinationStat = statSync(destination, {
            throwIfNoEntry: false,
        })
        if (
            destinationStat !== undefined &&
            destinationStat.isFile() &&
            destinationStat.mtimeMs >= sourceStat.mtimeMs
        ) {
            continue
        }

        if (destinationStat?.isDirectory() === true) {
            rmSync(destination, { recursive: true, force: true })
        }
        const staging = `${destination}.repair-tmp-${tempSuffix()}`
        try {
            copyFileSync(source, staging)
            renameSync(staging, destination)
        } catch (error) {
            rmSync(staging, { force: true })
            throw error
        }
        copiedFiles += 1
    }

    return { copiedFiles }
}

/** Replace `link` with a symlink pointing at `target`, atomically where possible. */
function replaceWithSymlink(link: string, target: string): void {
    mkdirSync(dirname(link), { recursive: true })
    const suffix = tempSuffix()
    const staging = `${link}.repair-tmp-${suffix}`
    symlinkSync(target, staging)
    const existing = lstatSync(link, { throwIfNoEntry: false })

    try {
        if (existing?.isDirectory() === true && !existing.isSymbolicLink()) {
            // A bind mount or copied image tree may be on another filesystem, so
            // renaming the directory aside raises EXDEV. Its files were already
            // merged into the volume above; remove it in place and swap the link.
            rmSync(link, { recursive: true, force: true })
        }
        renameSync(staging, link)
    } catch (error) {
        rmSync(staging, { force: true })
        throw error
    }
}

/**
 * Repair every discovered build-script workspace's published link.
 *
 * Throws with a clear message if a package cannot be repaired (the CLI catches
 * and exits non-zero). Volume-only artifacts are never removed.
 */
export function repairPublishedOutput(
    root: string,
    output: string
): RepairReport {
    const absoluteRoot = resolve(root)
    const absoluteOutput = resolve(output)
    if (!existsSync(absoluteRoot)) {
        throw new Error(`repository root does not exist: ${absoluteRoot}`)
    }
    mkdirSync(absoluteOutput, { recursive: true })

    const packages = discoverBuildPackages(absoluteRoot)
    const merged: string[] = []
    const relinked: string[] = []
    const created: string[] = []
    let copiedFiles = 0

    for (const pkg of packages) {
        const pkgDir = join(absoluteRoot, pkg.dir)
        const target = join(absoluteOutput, 'packages', pkg.name, 'dist')
        mkdirSync(target, { recursive: true })

        const link = join(pkgDir, 'dist')
        const existing = lstatSync(link, { throwIfNoEntry: false })

        if (existing === undefined) {
            replaceWithSymlink(link, target)
            created.push(pkg.name)
            continue
        }

        if (
            existing.isDirectory() &&
            !existing.isSymbolicLink()
        ) {
            const { copiedFiles: copied } = mergeDistInto(link, target)
            copiedFiles += copied
            replaceWithSymlink(link, target)
            merged.push(pkg.name)
            continue
        }

        if (existing.isSymbolicLink()) {
            let current: string | undefined
            try {
                current = readlinkSync(link)
            } catch {
                current = undefined
            }
            if (current === target) continue
            replaceWithSymlink(link, target)
            relinked.push(pkg.name)
            continue
        }

        // Regular file where dist/ belongs — no contents to merge.
        replaceWithSymlink(link, target)
        relinked.push(pkg.name)
    }

    return {
        packages: packages.length,
        merged,
        relinked,
        created,
        copiedFiles,
    }
}

export function parseOptions(argv: readonly string[]): RepairOptions {
    let root = process.cwd()
    let output: string | undefined
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i] ?? ''
        if (arg === '--root' || arg === '--output') {
            const value = argv[i + 1]
            if (value === undefined || value === '') {
                throw new Error(`${arg} requires a path`)
            }
            if (arg === '--root') root = value
            else output = value
            i += 1
            continue
        }
        if (arg.startsWith('--root=')) {
            root = arg.slice('--root='.length)
            continue
        }
        if (arg.startsWith('--output=')) {
            output = arg.slice('--output='.length)
            continue
        }
        throw new Error(`unknown argument: ${arg}`)
    }
    if (output === undefined || output === '') {
        output = join(root, 'dep-output')
    }
    return { root: resolve(root), output: resolve(output) }
}

export function runCli(argv: readonly string[]): number {
    try {
        const options = parseOptions(argv)
        const report = repairPublishedOutput(options.root, options.output)
        const changed =
            report.merged.length + report.relinked.length + report.created.length
        if (changed > 0) {
            console.log(
                `[repair-published-output] repaired ${String(changed)} of ${String(report.packages)} package(s): ` +
                    `merged=${String(report.merged.length)} (${String(report.copiedFiles)} file(s)), ` +
                    `relinked=${String(report.relinked.length)}, created=${String(report.created.length)}`
            )
        } else {
            console.log(
                `[repair-published-output] checked ${String(report.packages)} package(s); nothing to repair`
            )
        }
        return 0
    } catch (error) {
        console.error(
            `[repair-published-output] FAILED: ${
                error instanceof Error ? error.message : String(error)
            }`
        )
        return 1
    }
}

const invokedPath = process.argv[1] ?? ''
if (/(?:^|[\\/])repair-published-output\.(?:ts|js)$/.test(invokedPath)) {
    process.exitCode = runCli(process.argv.slice(2))
}
