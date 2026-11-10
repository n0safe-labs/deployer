import { Injectable } from '@nestjs/common'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { BunPlugin } from 'bun'

import {
    CONFIG_FILE_NAMES,
    LEGACY_CONFIG_KEY,
    pkgBuildConfigSchema,
    type BuildMode,
    type Format,
    type PkgBuildConfig,
    type SourcemapMode,
    type Variant,
} from '../config'
import { die } from '../utils/errors'
import type { SourceAlias } from '../utils/declaration-aliases'
import { walkFiles } from '../utils/glob'
import { readJson } from '../utils/json'

/** Every field resolved to a concrete value, except the per-variant knobs. */
export interface ResolvedPkgBuildConfig {
    root: string
    entries: string[] | undefined
    include: string[] | undefined
    formats: Format[] | false
    variants: Variant[]
    outDir: string
    flat: boolean
    target: 'bun' | 'node' | 'browser'
    /** `undefined` means "per-format default" (splitting on for esm only). */
    splitting: boolean | undefined
    /** `undefined` means "per-variant default" (on for production only). */
    minify: boolean | undefined
    /** `undefined` means "per-variant default" (linked in development only). */
    sourcemap: SourcemapMode | undefined
    external: string[]
    copy: { from: string; to: string }[]
    /** Bundler plugins from the config, applied to every `bun build` pass. */
    plugins: BunPlugin[]
    keepEnv: boolean
    types: boolean
}

/**
 * Package configuration and layout.
 *
 * Reads the consuming package's `pkg-build.config.ts` (or one of the other
 * supported basenames) and derives everything the builder needs: the effective
 * config, the entry set, the output layout, and where declarations go.
 *
 * Construction is async (`PkgConfigService.create`) because the config file is
 * an ES module that has to be imported, and an import cannot complete inside a
 * constructor.
 *
 * Defaults (a package with no config file at all):
 *   root:      "src"
 *   entries:   every `src/**\/*.{ts,tsx}` except tests
 *   formats:   esm -> dist/esm/*.mjs, cjs -> dist/cjs/*.js
 *   target:    bun
 *   splitting: on for esm only (bun refuses splitting for cjs)
 *   minify:    production only — development output stays readable
 *   sourcemap: linked in development, none in production
 *   types:     dist/types/**\/*.d.ts — `exports.types` points there, so
 *              consumers type-check declarations instead of package sources
 */
@Injectable()
export class PkgConfigService {
    readonly pkgRoot: string
    readonly manifest: Record<string, unknown>
    config!: ResolvedPkgBuildConfig
    rootDir!: string
    distDir!: string

    /**
     * Declarations live in one layout-independent tree, keyed by source path:
     * `src/a/b.ts` -> `dist/types/a/b.d.ts`. Formats and JSX variants select
     * runtime code only, so they share a single declarations tree.
     *
     * Derived from {@link outputDir} rather than `distDir` so a staged build writes
     * its declarations into the staging tree as well — otherwise the swap would
     * install the JS output WITHOUT `dist/types`, and every consumer's type-check
     * would resolve declarations that no longer exist.
     */
    get typesDir(): string {
        return path.join(this.outputDir, 'types')
    }

    /**
     * Generated tsconfig for the declaration pass.
     *
     * Written beside `package.json` (not in a temp directory) so
     * `extends: "./tsconfig.json"` and every `paths` entry it carries resolve
     * exactly as they do for the package's own `type-check`. Removed after the
     * compiler exits.
     */
    typesTsconfig!: string

    /** Absolute path of the config file that was loaded, when one was found. */
    configFile: string | undefined

    /**
     * Where output is written, when it differs from {@link distDir}.
     *
     * `buildAll` assembles the whole tree in a staging directory and swaps it in at
     * the end, so no reader ever observes a half-written `dist`. While a build is
     * running, every derived path (`formatOutDir`, `formatEntryPath`, `typesDir`)
     * must resolve under the staging root instead — otherwise the build would write
     * into the live tree it is trying to protect.
     *
     * `undefined` means "publish in place", which is the case outside a build.
     */
    private outputDirOverride: string | undefined

    /** Point derived output paths at `dir`, or back at the real `dist` for `undefined`. */
    redirectOutput(dir: string | undefined): void {
        this.outputDirOverride = dir
    }

    /**
     * The root every output path is derived from: the staging directory during a
     * build, the package's real `dist` otherwise.
     */
    private get outputDir(): string {
        return this.outputDirOverride ?? this.distDir
    }

    private constructor(pkgRoot: string) {
        this.pkgRoot = pkgRoot
        this.manifest = readJson(path.join(pkgRoot, 'package.json'))
    }

    /** Resolve a package's configuration (async: the config file is a module). */
    static async create(
        pkgRoot: string = process.cwd()
    ): Promise<PkgConfigService> {
        const service = new PkgConfigService(pkgRoot)
        return service.init(await service.loadAuthoredConfig())
    }

    /**
     * Configuration already in hand.
     *
     * Used by `build()`, which IS the config file: it holds the declaration and
     * must not re-import its own module to read it back. The variant child uses
     * `create`, because it has to load the file to see the declaration.
     */
    static fromAuthored(
        authored: PkgBuildConfig,
        pkgRoot: string = process.cwd()
    ): PkgConfigService {
        return new PkgConfigService(pkgRoot).init(authored)
    }

    /** Derive the resolved config and the directory layout from a declaration. */
    private init(authored: PkgBuildConfig): this {
        this.config = this.resolveConfig(authored)
        this.rootDir = path.resolve(this.pkgRoot, this.config.root)
        this.distDir = path.resolve(this.pkgRoot, this.config.outDir)
        this.typesTsconfig = path.join(
            this.pkgRoot,
            // Per process: turbo runs `compile` and `build:types` of one package
            // at the same time, and a shared name let one's cleanup delete the
            // file the other's `tsc -p` was about to read (TS5058).
            `.pkg-build-types.${String(process.pid)}.tsconfig.json`
        )
        return this
    }

    /**
     * Read the package's build config.
     *
     * The file is validated against the published schema, so a typo fails the
     * build with a pointed message instead of being silently ignored — the
     * failure mode that made the old in-manifest block hard to trust.
     *
     * The legacy `pkgBuild` block in `package.json` is rejected outright rather
     * than honoured: two places to configure one build is how config drifts.
     */
    private async loadAuthoredConfig(): Promise<PkgBuildConfig> {
        if (this.manifest[LEGACY_CONFIG_KEY] !== undefined) {
            die(
                `${String(this.manifest.name ?? this.pkgRoot)}: move the "pkgBuild" block out of package.json into pkg-build.config.ts (typed as PkgBuildConfig from @deployer/pkg-build/config).`
            )
        }

        const configFile = this.findConfigFile()
        if (configFile === undefined) return {}
        this.configFile = configFile

        const parsed = pkgBuildConfigSchema.safeParse(
            await this.importConfigFile(configFile)
        )
        if (!parsed.success) {
            const issues = parsed.error.issues
                .map(
                    (issue) =>
                        `  ${issue.path.length > 0 ? issue.path.join('.') : '<root>'}: ${issue.message}`
                )
                .join('\n')
            die(
                `invalid config in ${path.relative(this.pkgRoot, configFile)}\n${issues}`
            )
        }
        return parsed.data
    }

    /** First config file present at the package root, or `undefined`. */
    private findConfigFile(): string | undefined {
        for (const name of CONFIG_FILE_NAMES) {
            const candidate = path.join(this.pkgRoot, name)
            if (fs.existsSync(candidate)) return candidate
        }
        return undefined
    }

    /**
     * Import the config module.
     *
     * A cache-busting query is appended so `--watch` picks up config edits: bun
     * caches ES modules by URL, so without the nonce a changed config would keep
     * returning the first import for the life of the process.
     */
    private async importConfigFile(file: string): Promise<unknown> {
        const url = `${pathToFileURL(file).href}?t=${String(Date.now())}`
        let module: { default?: unknown }
        try {
            module = (await import(url)) as { default?: unknown }
        } catch (error) {
            die(
                `failed to import ${path.relative(this.pkgRoot, file)}: ${
                    error instanceof Error ? error.message : String(error)
                }`
            )
        }
        if (module.default === undefined) {
            die(
                `${path.relative(this.pkgRoot, file)} must have a default export (write \`export default build({ ... })\`)`
            )
        }
        return module.default
    }

    /** Test files are never part of a published surface. */
    isTest(rel: string): boolean {
        return (
            /\.(test|spec)\.tsx?$/.test(rel) ||
            /(^|\/)(__tests__|__mocks__|tests)\//.test(rel)
        )
    }

    /**
     * Every source file the JS build will compile, test files excluded.
     *
     * This is the denominator for the build progress line. It is the count of
     * modules the bundler loads per pass — measured, not estimated: every source
     * here is an entrypoint and dependencies stay external, so one `onLoad` per
     * file is what the hook observes.
     */
    countSources(): number {
        if (!fs.existsSync(this.rootDir)) return 0
        return walkFiles(this.rootDir, (rel) =>
            /\.(tsx?|jsx?|mjs|cjs|mts|cts)$/.test(rel)
        ).filter((rel) => !rel.endsWith('.d.ts') && !this.isTest(rel)).length
    }

    /**
     * Does the package contain JSX?
     *
     * JSX compiles against `react/jsx-runtime` (prod) or `react/jsx-dev-runtime`
     * (dev), and that choice is baked into the emitted file. React's production
     * `jsx-dev-runtime` exports `jsxDEV = void 0`, so a JSX package built only with
     * the dev runtime throws `(0, jsxDEV) is not a function` the moment a production
     * consumer prerenders it.
     *
     * Therefore a JSX package must ship BOTH runtimes and let the consumer's
     * bundler select one through export conditions. This is detected rather than
     * declared: opting in per package is easy to forget, and the failure only
     * surfaces in a consumer's production build.
     */
    containsJsx(sourceDir: string): boolean {
        if (!fs.existsSync(sourceDir)) return false
        for (const rel of walkFiles(sourceDir, (r) => r.endsWith('.tsx'))) {
            if (!this.isTest(rel)) return true
        }
        return false
    }

    /**
     * Minification for one (mode, variant) pair.
     *
     * Only a **production build of the production variant** is minified. That
     * matters because a non-JSX package emits a single `production` variant, so
     * keying off the variant alone would minify every dev-container build and
     * throw away the readable output and sourcemaps that make local debugging
     * possible.
     *
     * An explicit `minify` in the config wins for every pair.
     */
    minifyFor(mode: BuildMode, variant: Variant): boolean {
        return (
            this.config.minify ?? (mode === 'prod' && variant === 'production')
        )
    }

    /**
     * Sourcemap emission for one (mode, variant) pair.
     *
     * Linked everywhere except a production build of the production variant:
     * maps aid local debugging, and are dead weight in what a production
     * consumer loads.
     *
     * An explicit `sourcemap` in the config wins for every pair.
     */
    sourcemapFor(mode: BuildMode, variant: Variant): SourcemapMode {
        return (
            this.config.sourcemap ??
            (mode === 'prod' && variant === 'production' ? 'none' : 'linked')
        )
    }

    /** Resolve the effective config: validate, then apply defaults. */
    private resolveConfig(authored: PkgBuildConfig): ResolvedPkgBuildConfig {
        const root = authored.root ?? 'src'
        const entries = authored.entries
        const include = authored.include

        // Variants are derived from JSX presence unless explicitly overridden.
        // A JSX package needs both runtimes (see `containsJsx`); a non-JSX package
        // has nothing to vary and ships a single production build.
        const variants: Variant[] =
            authored.variants ??
            // `entries` alone does not imply a source root, so scanning for JSX
            // is only meaningful when the root exists.
            (fs.existsSync(path.resolve(this.pkgRoot, root)) &&
            this.containsJsx(path.resolve(this.pkgRoot, root))
                ? ['development', 'production']
                : ['production'])

        return {
            root,
            entries,
            include,
            formats:
                authored.formats === false
                    ? false
                    : (authored.formats ?? ['esm', 'cjs']),
            variants,
            outDir: authored.outDir ?? 'dist',
            flat: authored.flat ?? false,
            target: authored.target ?? 'bun',
            splitting: authored.splitting,
            minify: authored.minify,
            sourcemap: authored.sourcemap,
            external: authored.external ?? [],
            copy: authored.copy ?? [],
            plugins: authored.plugins ?? [],
            keepEnv: authored.keepEnv !== false,
            types: authored.types !== false,
        }
    }

    /**
     * Collect entry points.
     *
     * `entries` and the glob scan are a **union**: explicit entries are always
     * built, and `include` narrows the glob (default: the whole root). That covers
     * both shapes in this repo — a package that builds everything, and one that
     * builds selected subdirectories plus its root index.
     *
     * Every source file is an entry so `dist/` mirrors the source tree, which is
     * what makes subpath exports like `./react/session/client` work.
     */
    listEntries(): string[] {
        if (!fs.existsSync(this.rootDir))
            die(`Source root not found: ${this.config.root}`)

        const entries = new Set<string>()

        for (const rel of this.config.entries ?? []) {
            const abs = path.resolve(this.rootDir, rel)
            if (!fs.existsSync(abs))
                die(`Entry not found: ${path.relative(this.pkgRoot, abs)}`)
            entries.add(abs)
        }

        // The glob runs for `include` subdirs, or over the whole root when neither
        // `entries` nor `include` is given. Explicit `entries` alone must not drag
        // in unrelated root files (configs, scripts).
        const scanDirs =
            this.config.include ??
            (this.config.entries === undefined ? [''] : [])

        for (const sub of scanDirs) {
            const base = path.join(this.rootDir, sub)
            if (!fs.existsSync(base)) continue
            for (const rel of walkFiles(base, (r) => /\.tsx?$/.test(r))) {
                if (rel.endsWith('.d.ts') || this.isTest(rel)) continue
                entries.add(path.join(base, rel))
            }
        }

        if (entries.size === 0) {
            die(
                `No entry points found under ${path.relative(this.pkgRoot, this.rootDir)}`
            )
        }
        return [...entries]
    }

    /**
     * Locate the TypeScript compiler for the declarations pass.
     *
     * Every package carries `typescript` in devDependencies for its `type-check`
     * script, so the nearest `node_modules/.bin/tsc` (native TS7) is the normal
     * hit. The PATH lookup is the fallback for pruned layouts.
     */
    resolveTsc(): string {
        let dir = this.pkgRoot
        for (;;) {
            const candidate = path.join(dir, 'node_modules', '.bin', 'tsc')
            if (fs.existsSync(candidate)) return candidate
            const parent = path.dirname(dir)
            if (parent === dir) break
            dir = parent
        }
        const onPath = Bun.which('tsc')
        if (onPath !== null) return onPath
        return die(
            'types build requires tsc (add typescript to devDependencies)'
        )
    }

    /**
     * Source `.d.ts` files are inputs, not outputs: `tsc` never emits them, yet
     * consumers must see them. `@deployer/ui` declares `exceljs/dist/exceljs.min.js`
     * this way. Collected from the same root as the JS build, skipping the output
     * tree so a rerun cannot copy generated declarations back onto themselves.
     */
    listAmbientDeclarations(): string[] {
        if (!this.config.types || !fs.existsSync(this.rootDir)) return []
        const outBase = path.basename(this.distDir)
        const found: string[] = []
        for (const rel of walkFiles(this.rootDir, (r) => r.endsWith('.d.ts'))) {
            if (this.isTest(rel)) continue
            if (
                rel.startsWith('node_modules/') ||
                rel.includes('/node_modules/')
            )
                continue
            if (rel.startsWith(`${outBase}/`) || rel.includes(`/${outBase}/`))
                continue
            found.push(rel)
        }
        return found
    }

    /**
     * Output directory for one variant + format.
     *
     * With a single variant (the common case) the layout stays `dist/<format>`.
     * With two variants the layout gains a level — `dist/<variant>/<format>` — so
     * each is independently addressable from `exports` conditions.
     */
    formatOutDir(format: Format, variant: Variant): string {
        const parts: string[] = this.config.flat ? [] : [format]
        if (this.config.variants.length > 1) parts.unshift(variant)
        return path.join(this.outputDir, ...parts)
    }

    /**
     * Path aliases whose `*` maps inside this package's own source root.
     *
     * Read from the package's `tsconfig.json`, because that is the file the
     * declaration pass extends — an alias absent from it cannot appear in a
     * declaration either. Two shapes are collected:
     *
     * - a `*` wildcard (`"@/*": ["./src/*"]`) — the common internal alias;
     * - a self-name mapping (`"@deployer/auth/*": ["./src/*"]`), which is how a
     *   package imports its own subpaths so resolution goes through `exports`.
     *
     * Aliases that point outside the package are dropped: a consumer resolves
     * those through `exports`, and rewriting them would invent a relative path
     * into another package's tree.
     */
    sourceAliases(): SourceAlias[] {
        const tsconfigPath = path.join(this.pkgRoot, 'tsconfig.json')
        if (!fs.existsSync(tsconfigPath)) return []

        let paths: Record<string, unknown> | undefined
        try {
            const parsed = readJson(tsconfigPath)
            const compilerOptions = parsed['compilerOptions']
            if (typeof compilerOptions !== 'object' || compilerOptions === null)
                return []
            paths = (compilerOptions as Record<string, unknown>)['paths'] as
                Record<string, unknown> | undefined
        } catch {
            // A malformed tsconfig is `type-check`'s problem, not the build's.
            return []
        }
        if (paths === undefined) return []

        const aliases: SourceAlias[] = []
        for (const [pattern, targets] of Object.entries(paths)) {
            const star = pattern.indexOf('*')
            // Only a `*` alias can be rewritten by string substitution; an exact
            // alias names one module and would need its own resolution pass.
            if (star === -1) continue
            if (!Array.isArray(targets)) continue

            for (const target of targets) {
                if (typeof target !== 'string') continue
                const targetStar = target.indexOf('*')
                if (targetStar === -1) continue

                const targetDir = path.resolve(
                    this.pkgRoot,
                    target.slice(0, targetStar)
                )
                // Inside this package's source tree? (`path.relative` yields a
                // `..` segment when it escapes.)
                const relToRoot = path.relative(this.rootDir, targetDir)
                if (relToRoot.startsWith('..') || path.isAbsolute(relToRoot))
                    continue

                aliases.push({
                    prefix: pattern.slice(0, star),
                    target: targetDir,
                })
            }
        }
        return aliases
    }

    /** The file `bun build` writes for an entry, given the naming template. */
    entryOutPath(entry: string, format: Format, variant: Variant): string {
        const rel = path.relative(this.rootDir, entry).replace(/\.tsx?$/, '')
        const ext = format === 'esm' ? 'mjs' : 'js'
        return path.join(this.formatOutDir(format, variant), `${rel}.${ext}`)
    }

    /** Path relative to the package root, POSIX separators (for tsconfig). */
    relative(abs: string): string {
        return path.relative(this.pkgRoot, abs).split(path.sep).join('/')
    }

    /**
     * A path as a human should see it in a log line.
     *
     * During a staged build the real path contains the staging suffix
     * (`dist.staging-<pid>`), which means nothing to a reader and changes every run.
     * The suffix is folded back to the real output name so the log describes the
     * artifact that will be published, not the temporary directory it was assembled
     * in.
     *
     * Keyed on the ACTUAL `dist` name rather than the literal string `dist`:
     * `outDir` is configurable, and a package that publishes to `vol/` (or any other
     * name) had its staging suffix leak into the log because the pattern only
     * matched `dist`. Falls back to the generic form when the path is outside this
     * package, so a caller cannot get a silent no-op.
     */
    displayPath(abs: string): string {
        const rel = this.relative(abs)
        // The staging tree is named after the REAL target, not the symlink: when
        // `dist` links into a publishing volume the build assembles beside the
        // volume's directory (`vol.staging-<pid>`), so keying on the literal `dist`
        // left the suffix in the log. `realpathSync` on a path with no link is
        // itself, so the plain case is unaffected.
        let base = path.basename(this.distDir)
        try {
            base = path.basename(fs.realpathSync(this.distDir))
        } catch {
            // Absent on a first build; the declared name is the best answer then.
        }
        const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        return rel.replace(
            new RegExp(`(^|/)${escaped}\\.staging-\\d+`, 'g'),
            `$1${base}`
        )
    }
}
