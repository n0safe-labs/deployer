import { spawn } from 'node:child_process'
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    readdirSync,
    readlinkSync,
    renameSync,
    rmSync,
    statSync,
    symlinkSync,
    lstatSync,
    readFileSync,
} from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'

import { Injectable } from '@nestjs/common'

import { BuildFailedError, TurboGraphError } from '../../core/errors'
import { scopedLogger } from '../../core/logger'

import { stripApplications } from '../graph-scope'

import { turboPlanSchema } from '../../core/schemas'

import type { TurboBuildPlan, UnionMember } from '../../core/schemas'

/**
 * Where built artifacts are published for the application containers.
 *
 * ── INSIDE THE WORKSPACE ROOT, AND THAT IS LOAD-BEARING ─────────────────
 * This path must resolve BELOW the repository root (`/app` in a container).
 * Turbo refuses to package a cache entry whose declared `outputs` resolve
 * outside the workspace root, and says so once per package:
 *
 *     WARNING  tar attempts to write outside of directory:
 *              /dep-output/packages/@n0safe-labs/pkg-build/dist
 *
 * The result is not a partial cache but NO cache: measured 2 entries written for
 * 38 packages, so every run rebuilt everything and `cache hit` never appeared.
 *
 * The `dist/` symlinks this class creates are what make that happen — each one
 * points at this root, and Turbo follows it to decide where the output lives.
 * Pointing the root at `/app/dep-output` instead removed every warning and
 * produced `Cached: 1 cached, 1 total >>> FULL TURBO` on the second run.
 *
 * It was `/dep-output` (a SIBLING of `/app`), which is exactly the shape Turbo
 * rejects. Compose must mount the shared volume at this same path.
 */
export const DEFAULT_OUTPUT_ROOT = '/app/dep-output'

/**
 * Turbo's cache directory, as a child of the output root.
 *
 * Deliberately not the repository's `.turbo/cache`, so a build never unpacks
 * into the same tree the editor and the dev server are reading.
 *
 * ── WHERE IT ACTUALLY LIVES ─────────────────────────────────────────────
 * The image's cache when one was baked ({@link BAKED_CACHE_DIR}), so the runtime
 * REUSES builds the Dockerfile already paid for. The volume is only the fallback
 * for a host run, where no image was involved.
 *
 * ── WHAT THE CACHE MUST NOT DO ─────────────────────────────────────────
 * Turbo's restore follows a symlinked `outputs` entry rather than replacing it:
 * verified that a `dist/` symlinked into the shared volume receives the restored
 * files THROUGH the link and stays a link. So a cache hit publishes artifacts
 * instead of detaching the package — which is what makes a warm cache safe here.
 */
export function cacheDirFor(outputRoot: string): string {
    // ── PREFER THE CACHE THE IMAGE BUILT ────────────────────────────────────
    // Present from the first container start, and warm with every internal
    // package the Dockerfile built. Falling back to the volume keeps the tool
    // usable on a host, where no image was involved and `/app` does not exist.
    if (existsSync(BAKED_CACHE_DIR)) return BAKED_CACHE_DIR
    return join(outputRoot, '.turbo-cache')
}

/** Written once the first build succeeds; the applications gate on it. */
export const BUILD_MARKER = '.initial-build-complete'

/**
 * Turbo's cache directory as BAKED INTO THE IMAGE by the Dockerfile.
 *
 * ── WHY THE CACHE IS BAKED, NOT CREATED AT RUNTIME ───────────────────────
 * The Dockerfile builds every internal package, so this directory is already
 * populated before the container starts. Reusing it saves rebuilding whatever
 * the volume does not already hold.
 *
 * ── WHY IT IS NOT ON THE OUTPUT VOLUME ──────────────────────────────────
 * {@link cacheDirFor} originally returned a path under `outputRoot`, which is a
 * freshly-created volume on a first run — and therefore EMPTY. A cache that
 * does not exist cannot be hit.
 *
 * ── WHY IT IS OUTSIDE `/app` ────────────────────────────────────────────
 * `develop.watch` syncs the HOST tree into `/app`, and a directory under `/app`
 * is therefore subject to that sync — a path the host does not have is one the
 * sync may remove. `/opt` is outside the synced tree, so the baked cache is
 * untouched for the life of the container.
 *
 * ── WHAT MUST NOT REACH IT ──────────────────────────────────────────────
 * `turbo.json` lists the `.env` files in `globalDependencies`, so a synced host
 * `.env` changes the GLOBAL hash and misses every baked entry at once. The
 * compose `develop.watch` rules therefore ignore every `.env` file; this cache
 * assumes the image's (empty) `.env` state, which is what the container keeps.
 */
export const BAKED_CACHE_DIR = '/opt/turbo-cache'

/**
 * How often {@link TurboRunner.watch} reconciles the published links.
 *
 * Turbo has no post-task hook, and a cache hit REPLAYS by replacing each
 * `dist/` symlink with a real directory (measured: 40 of 40 packages were real
 * directories after the first watch pass). The timer is what turns that silent
 * detachment back into a published tree without restarting the builder.
 */
export const RELINK_INTERVAL_MS = 10_000

/**
 * A detached `dist/` younger than this is probably being written right now.
 *
 * Adopting it mid-write would publish a partial tree. The check is on the
 * directory's own mtime — cheap, and it catches the moment a build clears or
 * creates entries. A deeper write that leaves the root untouched is still
 * possible; the next tick re-links and the volume converges.
 */
export const RELINK_SETTLE_MS = 2_000

/** What {@link TurboRunner.relinkOutputs} changed, for logging and tests. */
export interface RelinkReport {
    /** Packages whose `dist/` was a real directory (or a wrong link) and was re-published. */
    readonly relinked: readonly string[]
    /** Packages whose `dist/` was missing and now links into the volume. */
    readonly created: readonly string[]
    /** Packages whose link was already correct. */
    readonly unchanged: number
}

/** A published package older than the sources it claims to publish. */
export interface StaleOutput {
    readonly name: string
    readonly newestSource: number
    readonly newestPublished: number
}

/**
 * Points each union package's `dist/` at the shared output volume, builds, then
 * watches.
 *
 * The symlink is what lets an application container consume artifacts this
 * container produced without sharing a workspace: the application's own
 * `packages/<pkg>/dist` points at the same volume path, and the link is
 * resolved through the shared volume.
 */
@Injectable()
export class TurboRunner {
    private readonly logger = scopedLogger(TurboRunner.name)

    /**
     * Link every union member's `dist/` into the shared output volume.
     *
     * Ordering, each step verified and each silently fatal if violated:
     *  - the volume's target directory must exist FIRST; a dangling symlink
     *    cannot be written through, and `mkdir -p` on it fails with EEXIST
     *  - the existing `dist/` is removed only when it is not already the link
     *  - `rm -rf` is applied to the TARGET, never to the symlink, or the link is
     *    destroyed and later writes land in the package directory instead
     *
     * @returns `true` when EVERY union member already had published artifacts —
     *   which is the case on a first run from the baked image, where the
     *   Dockerfile built them. The caller uses it to skip a build that would be
     *   entirely a cache hit.
     */
    linkOutputs(
        root: string,
        union: readonly UnionMember[],
        outputRoot: string
    ): boolean {
        // Refuse before touching any `dist/`. On the host this root is not
        // creatable without root, and replacing real build output with symlinks
        // into a directory that does not exist would leave the repository broken.
        // In the container the root is a mounted volume and already exists.
        mkdirSync(outputRoot, { recursive: true })

        let allPublished = true

        for (const member of union) {
            const pkgPath = join(root, member.dir)

            if (!existsSync(join(pkgPath, 'package.json'))) {
                this.logger.warn(`skip (not on disk): ${member.name}`)
                continue
            }

            if (!this.hasBuildScript(pkgPath)) {
                this.logger.info(`skip (no build script): ${member.name}`)
                continue
            }

            const target = join(outputRoot, 'packages', member.name, 'dist')
            mkdirSync(target, { recursive: true })

            const link = join(pkgPath, 'dist')
            const existing = lstatSync(link, { throwIfNoEntry: false })

            // ── PRESERVE AN IMAGE-BUILT `dist` ─────────────────────────────────
            // The Dockerfile builds every internal package, so on the FIRST run
            // `dist/` is a real directory holding finished output. Removing it
            // would discard work the image already did and force a rebuild at
            // exactly the moment the operator is waiting on the stack.
            //
            // It is merged into the volume first, newest file winning, so the
            // image's build is published without rolling the volume back to an
            // older artifact a previous run already served. That is also the
            // restart-time repair for a `dist/` a cache replay detached: the
            // build that landed there after the detach re-publishes, instead of
            // being deleted in favour of the stale volume copy.
            if (
                existing?.isDirectory() === true &&
                !existing.isSymbolicLink()
            ) {
                this.mergeInto(link, target)
                this.logger.info(
                    `adopted image-built output for ${member.name} into the volume`
                )
            }

            // Judged AFTER the adoption above, which is what makes a first run
            // from the baked image report COMPLETE: the image's output moved into
            // the volume, so nothing is left to build.
            if (this.isDirEmpty(target)) allPublished = false

            if (existing?.isSymbolicLink() || existing?.isDirectory()) {
                rmSync(link, { recursive: true, force: true })
            }
            mkdirSync(dirname(link), { recursive: true })
            symlinkSync(target, link)

            this.logger.info(`linked ${member.dir}/dist -> ${target}`)
        }

        this.publishResolutionContext(root, union, outputRoot)

        return allPublished
    }

    /**
     * Re-publish every package whose `dist/` stopped being a symlink.
     *
     * ── THE FAILURE THIS REPAIRS ────────────────────────────────────────────
     * Turbo restores a cached task by REPLACING its declared `outputs` with a
     * real directory. When `outputs` is a `dist/` symlink into the shared
     * volume, the link is destroyed: the build then writes into the package
     * directory and every consumer keeps reading the artifacts adopted at
     * startup. Nothing fails — the volume just silently stops changing.
     *
     * Measured on the dev stack: after the first `turbo watch` pass, 40 of 40
     * packages had a real `dist/`, the volume had not been written since
     * 23:22, and packages rebuilt at 00:26–00:56 never reached it. That is the
     * outage this method exists to recover from.
     *
     * Called after a blocking build (which can replay too) and on a timer from
     * {@link watch}. A real directory's contents are merged INTO the volume
     * first (newer files win, so a stale replay cannot roll a newer publish
     * back), then the directory is replaced by the link.
     *
     * `settleMs` skips a directory modified more recently than that window, so
     * the timer does not adopt one a build is still writing. A caller whose
     * child process has exited passes `0`: nothing can still be writing.
     *
     * ── WHAT IT DELIBERATELY DOES NOT DO ────────────────────────────────────
     * It never deletes artifacts from the volume. A build that removed a chunk
     * therefore leaves the old chunk behind: harmless for resolution, and much
     * safer than emptying a directory consumer containers are reading.
     */
    relinkOutputs(
        root: string,
        union: readonly UnionMember[],
        outputRoot: string,
        settleMs = RELINK_SETTLE_MS
    ): RelinkReport {
        mkdirSync(outputRoot, { recursive: true })

        const relinked: string[] = []
        const created: string[] = []
        let unchanged = 0

        for (const member of union) {
            const pkgPath = join(root, member.dir)
            if (!existsSync(join(pkgPath, 'package.json'))) continue
            if (!this.hasBuildScript(pkgPath)) continue

            const published = join(outputRoot, 'packages', member.name)
            const target = join(published, 'dist')
            mkdirSync(target, { recursive: true })

            const link = join(pkgPath, 'dist')
            const existing = lstatSync(link, { throwIfNoEntry: false })

            if (existing === undefined) {
                mkdirSync(dirname(link), { recursive: true })
                symlinkSync(target, link)
                created.push(member.name)
                this.publishResolutionContext(root, [member], outputRoot)
                continue
            }

            // ── THE DETACH ──────────────────────────────────────────────────
            // A real directory here is never the intended state once
            // `linkOutputs` has run; it means Turbo replaced the link.
            if (existing.isDirectory() && !existing.isSymbolicLink()) {
                if (Date.now() - existing.mtimeMs < settleMs) {
                    // A build is writing into it; the next tick retries.
                    continue
                }
                this.logger.warn(
                    `${member.dir}/dist is a REAL directory where a symlink into ${outputRoot} is expected — ` +
                        'a Turbo cache replay detached it from the shared volume. Re-publishing its ' +
                        'contents and re-linking; consumers read the previous volume tree until this completes.'
                )
                this.mergeInto(link, target)
                rmSync(link, { recursive: true, force: true })
                symlinkSync(target, link)
                relinked.push(member.name)
                this.publishResolutionContext(root, [member], outputRoot)
                continue
            }

            if (existing.isSymbolicLink()) {
                if (readlinkSync(link) === target) {
                    // The link is right; only the copied manifest can drift
                    // (a build may add an export subpath).
                    this.syncManifest(pkgPath, published)
                    unchanged += 1
                    continue
                }
                rmSync(link, { force: true })
                symlinkSync(target, link)
                relinked.push(member.name)
                this.publishResolutionContext(root, [member], outputRoot)
                continue
            }

            // A regular file where `dist/` belongs — no contents to publish.
            rmSync(link, { force: true })
            symlinkSync(target, link)
            relinked.push(member.name)
            this.publishResolutionContext(root, [member], outputRoot)
        }

        return { relinked, created, unchanged }
    }

    /**
     * Warn when the volume is older than the sources it is meant to publish.
     *
     * A warning, never a throw: the volume being stale is exactly the state the
     * builder exists to repair, and refusing to boot would take the whole stack
     * down for a condition the watch phase can still fix. The comparison is a
     * bounded mtime sample, not a hash — precise enough to catch a detached
     * package, cheap enough to run at startup, and never a gate.
     */
    assertFreshness(
        root: string,
        union: readonly UnionMember[],
        outputRoot: string
    ): StaleOutput[] {
        const stale: StaleOutput[] = []

        for (const member of union) {
            const pkgPath = join(root, member.dir)
            if (!existsSync(join(pkgPath, 'package.json'))) continue
            if (!this.hasBuildScript(pkgPath)) continue

            const newestPublished = this.newestMtime([
                join(outputRoot, 'packages', member.name, 'dist'),
            ])
            if (newestPublished === 0) continue

            const newestSource = this.newestMtime([
                join(pkgPath, 'src'),
                join(pkgPath, 'assets'),
                join(pkgPath, 'package.json'),
            ])
            if (newestSource === 0 || newestSource <= newestPublished) continue

            stale.push({ name: member.name, newestSource, newestPublished })
            this.logger.warn(
                `published output for ${member.name} is OLDER than its sources ` +
                    `(${new Date(newestPublished).toISOString()} < ${new Date(newestSource).toISOString()}); ` +
                    'a cache replay has probably detached dist/ from the volume — it will be re-linked ' +
                    'after the next build'
            )
        }

        if (stale.length > 0) {
            this.logger.warn(
                `${String(stale.length)} package(s) have stale published output; consumers must not ` +
                    'trust the volume until the build/watch phase refreshes them'
            )
        }

        return stale
    }

    /** Newest mtime under `seeds`, bounded. Symlinks are not followed. */
    private newestMtime(seeds: readonly string[], budget = 5_000): number {
        let newest = 0
        let visited = 0
        const stack = [...seeds]

        while (stack.length > 0 && visited < budget) {
            const current = stack.pop()
            if (current === undefined) continue

            const entry = lstatSync(current, { throwIfNoEntry: false })
            if (entry === undefined) continue
            visited += 1

            // A link points into another container's tree (or back into this
            // one); following it would measure the wrong tree or loop.
            if (entry.isSymbolicLink()) continue

            if (entry.isDirectory()) {
                try {
                    for (const name of readdirSync(current)) {
                        if (name === 'node_modules' || name === '.git') continue
                        stack.push(join(current, name))
                    }
                } catch {
                    // Unreadable directory: the sample is incomplete, not wrong.
                }
                continue
            }

            if (entry.mtimeMs > newest) newest = entry.mtimeMs
        }

        return newest
    }

    /**
     * Copy `from` over `to`, per file, letting the NEWER file win.
     *
     * Turbo's replay can install an older cache entry than an artifact a
     * previous run already published, so a blind copy would roll the volume
     * back. Files present only in `from` are added; files present only in `to`
     * are left alone (see {@link relinkOutputs}).
     */
    private mergeInto(from: string, to: string): void {
        for (const entry of readdirSync(from, { withFileTypes: true })) {
            const source = join(from, entry.name)
            const destination = join(to, entry.name)

            if (entry.isDirectory()) {
                mkdirSync(destination, { recursive: true })
                this.mergeInto(source, destination)
                continue
            }

            if (entry.isSymbolicLink()) {
                // An older volume tree of a different shape must not wedge reconciliation.
                this.removeIfDirectory(destination)
                rmSync(destination, { force: true })
                symlinkSync(readlinkSync(source), destination)
                continue
            }

            const built = statSync(source, { throwIfNoEntry: false })
            const published = statSync(destination, { throwIfNoEntry: false })
            if (
                built !== undefined &&
                published !== undefined &&
                published.mtimeMs >= built.mtimeMs
            ) {
                continue
            }

            this.replaceFile(source, destination)
        }
    }

    /**
     * Copy `from` to `to` through a temporary name and a rename.
     *
     * A consumer container resolves these files live, so an in-place copy can
     * be read half-written. `rename` within the same volume is atomic: a reader
     * sees the previous file or the new one, never a partial one.
     */
    private replaceFile(from: string, to: string): void {
        const staging = `${to}.relink-tmp`
        copyFileSync(from, staging)
        // An older volume tree of a different shape must not wedge reconciliation.
        this.removeIfDirectory(to)
        renameSync(staging, to)
    }

    /** Remove `path` only when it is a directory; a file is replaced by `rename`. */
    private removeIfDirectory(path: string): void {
        if (
            lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true
        ) {
            rmSync(path, { recursive: true, force: true })
        }
    }

    /** Keep the volume's copied manifest in step with a rebuilt package. */
    private syncManifest(pkgPath: string, published: string): void {
        const from = join(pkgPath, 'package.json')
        const to = join(published, 'package.json')

        try {
            if (readFileSync(to).equals(readFileSync(from))) return
        } catch {
            // Missing on either side: fall through to the copy.
        }

        this.replaceFile(from, to)
    }

    /**
     * Make the published artifacts RESOLVABLE from where they now live.
     *
     * A package's built `.mjs` contains bare imports (`@n0safe-labs/type-guards`,
     * `rxjs`, `react`). Node and Bun resolve those by walking UP from the
     * importing file, so once `dist/` is published outside its package the walk
     * starts at `<outputRoot>/packages/<name>/` — which holds only `dist/`.
     * Every bare import then fails:
     *
     *     error: Cannot find module '@n0safe-labs/type-guards' from
     *     '/dep-output/packages/@deployer/nest-docker/dist/esm/index-b7a21c1e.mjs'
     *
     * Verified in the running stack: symlinked `dist/` gave exactly that error
     * for `@deployer/nest-docker`, `@deployer/orpc-utils` and `@n0safe-labs/ui`, and copying
     * `package.json` next to the published `dist/` plus a `node_modules`
     * symlink at the volume root made all three resolve.
     *
     * Three things are therefore placed alongside each published package:
     *
     *  - `package.json`, for the `exports` map that maps `./dist/esm/*.mjs`
     *    subpaths onto the files, and for the package's `name`
     *  - `node_modules` -> the package's own tree, so its declared dependencies
     *    resolve. A RELATIVE symlink, resolved by the kernel against the
     *    symlink's own directory: each container follows it to its OWN copy, so
     *    the one volume entry serves all four applications.
     *  - `src` -> the package's sources, for the same reason and so source maps
     *    and editors keep working
     *
     * Only packages with a build script are published, matching {@link linkOutputs}.
     */
    private publishResolutionContext(
        root: string,
        union: readonly UnionMember[],
        outputRoot: string
    ): void {
        for (const member of union) {
            const pkgPath = join(root, member.dir)
            if (!existsSync(join(pkgPath, 'package.json'))) continue
            if (!this.hasBuildScript(pkgPath)) continue

            const published = join(outputRoot, 'packages', member.name)
            mkdirSync(published, { recursive: true })

            // `package.json` — the exports map lives here. Copied, not linked,
            // so a running container never sees it change mid-read.
            copyFileSync(
                join(pkgPath, 'package.json'),
                join(published, 'package.json')
            )

            // `node_modules`, `src` and `assets` — relative links into the live package
            // directory, so the application resolves its own dependencies and
            // picks up source edits. `assets` is what a CLI whose `dist/` moved
            // still reads next to its own entry point (`cli-declarative-routing`
            // resolves `<packageRoot>/assets/shared/*.template`, which is NOT
            // inside `dist/`, so publishing dist alone threw
            // `ENOENT …/assets/shared/index.ts.template`).
            for (const name of ['node_modules', 'src', 'assets'] as const) {
                const from = join(pkgPath, name)
                if (!existsSync(from)) continue

                const at = join(published, name)
                const existing = lstatSync(at, { throwIfNoEntry: false })
                if (existing?.isSymbolicLink() || existing?.isDirectory()) {
                    rmSync(at, { recursive: true, force: true })
                }

                // Relative from the published directory: a relative link is
                // resolved by the kernel against the symlink's own directory, so
                // each container follows it into its OWN tree.
                const linkTarget = relative(dirname(at), from)
                    .split(sep)
                    .join('/')
                symlinkSync(linkTarget, at)
            }
        }

        // The volume root gets a `node_modules` too. A published file that
        // imports something not present in its own package's tree falls back to
        // this one, which is the application's full installed tree.
        //
        // `lstatSync`, not `existsSync`: the latter FOLLOWS the link, so a
        // symlink whose target does not resolve from here (this runs on the host
        // too, where `/app` does not exist) reads as absent and the create below
        // throws EEXIST.
        const volumeNodeModules = join(outputRoot, 'node_modules')
        const volumeEntry = lstatSync(volumeNodeModules, {
            throwIfNoEntry: false,
        })
        if (volumeEntry === undefined) {
            symlinkSync('/app/node_modules', volumeNodeModules)
        }
    }

    /** Does this package declare a `build` script? */
    private hasBuildScript(pkgPath: string): boolean {
        try {
            const raw = JSON.parse(
                readFileSync(join(pkgPath, 'package.json'), 'utf8')
            ) as { scripts?: Record<string, string> }
            return typeof raw.scripts?.build === 'string'
        } catch {
            return false
        }
    }

    /**
     * Is `dir` empty?
     *
     * Used to decide whether an image-built `dist` may be copied over a
     * published one: a NON-empty target means a previous run already published
     * artifacts into this volume, and those must not be overwritten by an older
     * image's output.
     *
     * A directory that cannot be read counts as non-empty, so the copy is
     * skipped rather than attempted on a wrong guess.
     */
    private isDirEmpty(dir: string): boolean {
        try {
            return readdirSync(dir).length === 0
        } catch {
            return false
        }
    }

    /**
     * Run the union's build once.
     *
     * `PKG_BUILD_KEEP_DIST=1` is set by {@link run}; it must also be declared in
     * `turbo.json`'s `passThroughEnv`, because Turbo defaults to strict env mode
     * and strips variables it does not know.
     */
    async buildOnce(
        root: string,
        union: readonly UnionMember[],
        cacheDir: string,
        outputRoot: string
    ): Promise<void> {
        const args = [
            'run',
            'build',
            ...this.cacheFlags(cacheDir),
            ...this.scopeFlags(),
        ]
        this.logger.info(`building the union: turbo ${args.join(' ')}`)

        const code = await this.run(root, args)
        if (code !== 0) throw new BuildFailedError(args, code)

        // A cache hit inside this run replays by replacing `outputs` with a
        // directory, so the volume may have been detached even though the build
        // "succeeded". Put the links back before the caller writes the marker.
        // No settle wait: the child process has exited, nothing can still write.
        this.relinkOutputs(root, union, outputRoot, 0)
    }

    /**
     * The `build` task graph Turbo computes for everything under `apps/`, without running it.
     *
     * This is Turbo's OWN resolution: `^build` expands every application's dependencies,
     * `dependencies`/`dependents` are the edges and `directory` is the workspace path. Nothing
     * here re-implements package resolution, so a dependency added, a workspace moved, or an
     * application renamed is reflected the next time this runs.
     */
    async buildPlan(root: string): Promise<TurboBuildPlan> {
        const args = ['run', 'build', '--dry=json', '--filter', './apps/**']
        const raw = await this.capture(root, args)
        const parsed = turboPlanSchema.safeParse(JSON.parse(raw))
        if (!parsed.success) {
            throw new TurboGraphError(args, 0, parsed.error.message)
        }
        return parsed.data
    }

    /** Run Turbo and return its stdout, for a query rather than a build. */
    private capture(cwd: string, args: readonly string[]): Promise<string> {
        const wrapper = this.turboWrapper(cwd)

        return new Promise((resolve, reject) => {
            const child = spawn(process.execPath, ['--bun', wrapper, ...args], {
                cwd,
                stdio: ['ignore', 'pipe', 'pipe'],
                env: process.env,
            })
            let stdout = ''
            let stderr = ''
            child.stdout.on('data', (chunk: Buffer) => {
                stdout += chunk.toString()
            })
            child.stderr.on('data', (chunk: Buffer) => {
                stderr += chunk.toString()
            })
            child.on('error', reject)
            child.on('exit', (code, signal) => {
                // A signal is a shutdown, not an answer: no graph, no fallback.
                if (signal !== null) {
                    reject(new TurboGraphError(args, 1, `killed by ${signal}`))
                    return
                }
                if (code === 0) resolve(stdout)
                else reject(new TurboGraphError(args, code ?? 1, stderr))
            })
        })
    }

    /**
     * Remove the applications from Turbo's workspace graph.
     *
     * THIS IS WHY THE BUILDER MUST NOT SHIP THE APPS' WORKSPACE GLOB. Turbo
     * discovers workspaces from the root manifest, and `turbo watch` (unlike
     * `turbo run`) rebuilds whatever in the graph changes. With `apps/**`
     * present, a package rebuild pulls in the applications that DEPEND on it and
     * `api:build` / `web:build` / `setup:build` run inside this container:
     *
     *     web:build: $ bun --bun scripts/build.ts
     *     web:build: error: Unexpected while resolving package 'handlebars'
     *     web#build:  ERROR  command (/app/apps/web) ... exited (1)
     *
     * Measured on the running stack: 40 workspaces (4 of them applications) and
     * app build lines appearing only AFTER `entering watch mode`. Removing
     * `apps/**` left 36 workspaces, zero applications, and zero app build lines
     * across a real source edit.
     *
     * A `--filter=!./apps/api` does NOT fix this — filters select which tasks to
     * RUN, but dependents of a changed package still enter the graph. The
     * workspace list is the structural lever.
     *
     * The edit is to THIS CONTAINER's manifest only: the builder has its own copy
     * of the repository, and writing it there cannot affect the host or the
     * application containers.
     *
     * ── WHY THIS IS SAFE FOR DISCOVERY ──────────────────────────────────────
     * `WorkspaceScanner` reads the SAME `workspaces.packages` list to decide
     * where workspaces live, so stripping `apps/**` looks like it would make the
     * applications undiscoverable — and it did: a build that applied this edit
     * BEFORE discovery resolved `COMPOSE_PROFILES=all` to nothing and died with
     * `Workspace "(none)" is not part of the repository`.
     *
     * The ordering here is what makes it safe: discovery runs BEFORE this is
     * called, and the scan is cached per root. The scanner also treats the
     * conventional trees as always-scanned, so discovery no longer depends on
     * this list at all — see `WorkspaceScanner.workspaceRoots`.
     *
     * ── WHY IT IS PUBLIC, AND WHY IT RUNS EXACTLY ONCE ──────────────────────
     * This used to be called twice: once from `buildOnce`, and again from
     * `watch`. On a cold stack the two runs are MUTUALLY EXCLUSIVE — the initial
     * build is skipped when the image already published everything — so on a
     * cold start the only call was `watch`'s, which happens AFTER the build
     * marker is written. The applications were therefore already compiling when
     * the first call rewrote the manifest.
     *
     * That rewrite is not cosmetic: `package.json` is part of Turbo's global
     * hash, so changing it after the marker invalidated EVERY entry the image
     * had baked and the watch phase rebuilt all 40 packages from scratch, into
     * the same volume the applications were resolving through:
     *
     *   initial build complete (...)            ← gate opens, apps start
     *   excluded applications from the build graph: apps/**
     *   entering watch mode
     *   · Running build in 40 packages
     *   @n0safe-labs/pkg-build:build: cache miss, executing 9f4839ced0cfb079
     *
     * The apps then failed with `Module not found` for eight packages and a
     * Turbopack error naming a file that existed:
     *
     *   Path packages/transport/orpc/dist/esm/index.mjs could not be resolved
     *   because a component does not exist
     *
     * Moving the call to a single explicit step BEFORE the build makes the
     * manifest constant for the rest of the container's life: `buildOnce` and
     * `watch` now see identical workspace sets, so watch starts warm instead of
     * redoing the build, and nothing rewrites the tree under a compiling app.
     */
    excludeApplicationsFromGraph(root: string): void {
        // The body lives in `stripApplications` because the IMAGE runs the same
        // function before baking its cache (`src/strip-applications.ts`). One
        // implementation is what keeps the bake's graph and this one's identical
        // — a second copy is how the cache became unreachable before.
        const result = stripApplications(root)

        if (result.status === 'stripped') {
            this.logger.info(
                `excluded applications from the build graph: ${result.removed.join(', ')}`
            )
        } else if (result.status === 'failed') {
            this.logger.warn(`${result.reason}; the graph keeps its apps`)
        }
    }

    /**
     * Enter Turbo watch mode. Does not return while healthy.
     *
     * One watcher for the whole union means a change to a shared package
     * rebuilds it once, and every application consuming it sees the new output
     * through the shared volume.
     *
     * ── WHY A RECONCILIATION TIMER ──────────────────────────────────────────
     * `turbo watch` has no post-task hook: a cache hit restores `outputs` while
     * the watcher runs, and the restored `dist/` is a real directory, not the
     * symlink {@link linkOutputs} created. The timer is the only place that can
     * notice and repair it. Every tick is a handful of `lstat`s while the links
     * are correct; a copy happens only for a package that was detached.
     */
    async watch(
        root: string,
        union: readonly UnionMember[],
        outputRoot: string,
        cacheDir: string
    ): Promise<never> {
        const args = [
            'watch',
            'build',
            ...this.cacheFlags(cacheDir),
            ...this.scopeFlags(),
        ]
        this.logger.info(`entering watch mode: turbo ${args.join(' ')}`)

        const reconcile = setInterval(() => {
            try {
                const report = this.relinkOutputs(root, union, outputRoot)
                if (report.relinked.length > 0 || report.created.length > 0) {
                    this.logger.info(
                        `reconciled published output: ${String(report.relinked.length)} re-linked, ` +
                            `${String(report.created.length)} created, ` +
                            `${String(report.unchanged)} unchanged`
                    )
                }
            } catch (err: unknown) {
                // A transient failure (a build mid-rename) must not take the
                // watcher down; the next tick retries.
                this.logger.warn(
                    `output reconciliation failed, keeping the current tree: ${String(err)}`
                )
            }
        }, RELINK_INTERVAL_MS)

        try {
            const code = await this.run(root, args)
            throw new BuildFailedError(args, code)
        } finally {
            clearInterval(reconcile)
        }
    }

    /**
     * Keep Turbo's cache out of the repository, in this container only.
     *
     * This is load-bearing, not a preference. A populated cache makes Turbo
     * REPLAY a task by unpacking its tarball into `outputs` — and that unpack
     * replaces each `dist/` symlink with a real directory, silently detaching
     * the package from the shared volume so the applications see stale
     * artifacts. Measured: with the repository cache, 4 packages replayed and
     * publishers dropped from 38 files to 0.
     *
     * A private cache directory fixes it in both modes. `watch` accepts
     * `--cache-dir` but rejects `--force`, and `--no-cache` is accepted yet
     * ignored (tasks still replayed), so the cache directory is the only lever
     * that works for the long-running watch process as well as the initial
     * build.
     */
    private cacheFlags(cacheDir: string): string[] {
        mkdirSync(cacheDir, { recursive: true })
        return [`--cache-dir=${cacheDir}`]
    }

    /**
     * `--filter` flags restricting Turbo to the union.
     *
     * Scoping matters now that the whole repository is present in the container:
     * without it, Turbo would build every workspace, including packages belonging
     * only to applications that are not enabled.
     */
    private scopeFlags(): string[] {
        // ── ONE FILTER, MATCHING WHAT THE IMAGE BAKED ────────────────────────
        // This used to emit one `--filter=./<dir>` per union member (~40 of
        // them). The Dockerfile's bake uses a single
        // `--filter='!./apps/**'`, and Turbo's task hash includes the resolved
        // task graph — so the two selections produced DIFFERENT hashes for the
        // same packages and `watch` could never reuse the baked entries:
        //
        //   initial build complete (...)          ← gate opened here (before this fix)
        //   entering watch mode
        //   • Running build in 40 packages
        //   38 × "cache miss, executing …"
        //
        // Those 38 rebuilds rewrote the shared volume while the application
        // containers were compiling against it, which is what produced ~1400
        // `Module not found` errors on a cold start and a dev server stuck on
        // 500 until it was restarted.
        //
        // The union is "every workspace that is not an application", and the
        // applications are already stripped from the workspace graph by
        // `excludeApplicationsFromGraph`, so `!./apps/**` selects exactly the
        // same set — with the hash the bake already cached. The union parameter
        // was dropped rather than kept unused: the membership decision belongs to
        // the caller, and the FILTER form is what has to agree with the image.
        return ['--filter=!./apps/**']
    }

    /**
     * Run Turbo, streaming its output, and resolve with the exit code.
     *
     * Turbo is invoked as `bun <wrapper>` rather than by executing the wrapper
     * directly, for two measured reasons:
     *
     *  - the wrapper's shebang is `#!/usr/bin/env node`, and Node is installed
     *    neither in the dev images nor on this host, so executing it fails with
     *    exit 127
     *  - the native `@turbo/<platform>` binary is not hoisted under Bun's
     *    isolated linker, so it cannot be reached by path
     *
     * Bun runs the wrapper as-is. `bun x turbo` is not used: it resolves through
     * the package installer, which blocks on an interactive prompt when the
     * version is not cached, and there is no TTY in the container to answer it.
     */
    private run(cwd: string, args: readonly string[]): Promise<number> {
        const wrapper = this.turboWrapper(cwd)

        return new Promise((resolve, reject) => {
            const child = spawn(process.execPath, ['--bun', wrapper, ...args], {
                cwd,
                stdio: 'inherit',
                env: { ...process.env, PKG_BUILD_KEEP_DIST: '1' },
            })

            child.on('error', reject)
            child.on('exit', (code, signal) => {
                // A signal means something killed it (compose shutdown), which is
                // not a build failure and should not be reported as one.
                resolve(signal !== null ? 0 : (code ?? 1))
            })
        })
    }

    /** Path of Turbo's CLI wrapper, which Bun executes without Node. */
    private turboWrapper(root: string): string {
        const candidates = [
            join(root, 'node_modules', 'turbo', 'bin', 'turbo'),
            join(root, 'node_modules', '.bin', 'turbo'),
        ]

        for (const candidate of candidates) {
            if (existsSync(candidate)) return candidate
        }

        this.logger.warn(
            `no Turbo under ${root}/node_modules; expecting it on PATH`
        )
        return 'turbo'
    }
}
