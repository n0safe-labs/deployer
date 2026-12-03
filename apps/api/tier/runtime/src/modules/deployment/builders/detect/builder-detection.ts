import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

import type { DeploymentBuilderKind } from '@deployer/contracts-entities'

/**
 * DEPLOY-010 — what the checkout is, and which builder that implies.
 *
 * ── WHY A PRECEDENCE AND NOT A GUESS ──────────────────────────────────────
 * The deploy path had exactly ONE signal (a root `Dockerfile`) and recorded nothing about the
 * choice, so a Node or static repository without a Dockerfile failed with a sentence that named
 * none of the things that WERE there. Detection is ordered, first match wins, and the winning
 * signal is carried out as the `reason` so the build log and the sealed manifest can say WHY:
 *
 *   Dockerfile          the artifact is authored by the repository     → `dockerfile`
 *   compose file        a multi-container project                     → `docker_compose`
 *   railpack config     explicit Railpack intent                      → `railpack`
 *   nixpacks config     explicit Nixpacks intent                      → `nixpacks`
 *   CNB descriptor      explicit Cloud Native Buildpacks project      → `buildpack`
 *   language signal     manifest, lockfile, runtime pin or workspace  → `nixpacks`
 *   index.html          nothing to compile, and no `static` builder   → unsupported, with the reason
 *
 * A Dockerfile beats a compose file on purpose: a repo that ships both is normally one service
 * built from it, and deploying the whole stack is an explicit choice.
 *
 * ── A SIGNAL, NOT A PLAN ──────────────────────────────────────────────────
 * A lockfile, runtime pin or workspace marker says which ecosystem the checkout is, not how to
 * build it: the buildpack toolchain still has to detect the plan. Within the language stage a
 * manifest is stronger evidence than one of those signals, so a lone `package-lock.json` never
 * outranks a real `go.mod`. Every matching signal in the winning ecosystem is named in the
 * reason, which is how a Node monorepo says which lockfile and workspace config justified it.
 *
 * Only the ROOT of the build context is read. `dockerfilePath`/`buildContext` remain the
 * operator's overrides, and a Dockerfile in a sub-directory is selected explicitly, not guessed.
 * The `*.csproj`/`*.fsproj` probe lists the root only; it never walks sub-directories.
 */
export type BuilderDetection =
    | {
          readonly kind: 'builder'
          readonly builder: DeploymentBuilderKind
          /** The file (and language, when one was recognised) that decided it. */
          readonly reason: string
      }
    | {
          /**
           * A signal nothing can build yet — a static site. Reported separately rather than mapped
           * onto a builder: `static` is not a `DeploymentBuilderKind` (DEPLOY-039 has the runner).
           */
          readonly kind: 'unsupported'
          readonly reason: string
      }

/**
 * A resolved builder plus why it was resolved. `source` separates an operator's choice from one
 * this module detected and from one the deployment plan normalised (custom commands, prebuilt image).
 */
export type BuilderSelection = {
    readonly builder: DeploymentBuilderKind
    readonly reason: string
    readonly source: 'configured' | 'detected' | 'plan'
}

const COMPOSE_FILES = [
    'docker-compose.yml',
    'docker-compose.yaml',
    'compose.yml',
    'compose.yaml',
] as const

/** Railpack before Nixpacks: a repo carrying both configs is asking for the newer generator. */
const RAILPACK_FILES = ['railpack.toml', 'railpack.json'] as const
const NIXPACKS_FILES = ['nixpacks.toml', 'nixpacks.json'] as const

/**
 * Cloud Native Buildpacks descriptors. They are explicit builder intent (the `pack` CLI), so they
 * sit above the inferred language signals. `buildpack.toml` describes a buildpack; `project.toml`
 * is pack's project descriptor for an app that expects to be built by buildpacks.
 */
const CNB_FILES = [
    {
        file: 'buildpack.toml',
        description: 'Cloud Native Buildpack descriptor',
    },
    {
        file: 'project.toml',
        description: 'Cloud Native Buildpacks project descriptor',
    },
] as const

type LanguageSignal = {
    readonly file: string
    /** How the file is named in the reason; omit when the filename speaks for itself. */
    readonly label?: string
    /** A monorepo/workspace marker, called out as such in the reason. */
    readonly workspace?: boolean
}

type LanguageEcosystem = {
    readonly language: string
    /** Files that identify the language on their own. */
    readonly manifests: readonly LanguageSignal[]
    /**
     * Lockfiles, runtime pins and workspace markers. They are enough to name the language and
     * are named as evidence, but they never pretend to be a build plan.
     */
    readonly supporting: readonly LanguageSignal[]
    /** Root-only project extensions (`*.csproj`); never searched recursively. */
    readonly projectExtensions?: readonly string[]
}

const NODE_ECOSYSTEM: LanguageEcosystem = {
    language: 'Node.js',
    manifests: [{ file: 'package.json' }],
    supporting: [
        { file: 'pnpm-lock.yaml', label: 'pnpm lockfile' },
        { file: 'yarn.lock', label: 'yarn lockfile' },
        { file: 'package-lock.json', label: 'npm lockfile' },
        { file: 'npm-shrinkwrap.json', label: 'npm lockfile' },
        { file: 'bun.lock', label: 'Bun lockfile' },
        { file: 'bun.lockb', label: 'Bun lockfile' },
        { file: '.nvmrc', label: 'Node version pin' },
        { file: '.node-version', label: 'Node version pin' },
        {
            file: 'pnpm-workspace.yaml',
            label: 'pnpm workspace',
            workspace: true,
        },
        { file: 'lerna.json', label: 'Lerna workspace', workspace: true },
        { file: 'nx.json', label: 'Nx workspace', workspace: true },
        { file: 'turbo.json', label: 'Turborepo workspace', workspace: true },
    ],
}

/**
 * Ordered ecosystems: the first manifest wins, then the first supporting signal. The order keeps
 * `package.json` first among language manifests, as before this module grew lockfiles and pins.
 */
const LANGUAGE_ECOSYSTEMS: readonly LanguageEcosystem[] = [
    NODE_ECOSYSTEM,
    {
        language: 'Python',
        manifests: [
            { file: 'requirements.txt' },
            { file: 'pyproject.toml' },
            { file: 'Pipfile' },
            { file: 'setup.py' },
        ],
        supporting: [
            { file: '.python-version', label: 'Python version pin' },
            { file: 'runtime.txt', label: 'Python runtime' },
            { file: 'Pipfile.lock', label: 'Pipenv lockfile' },
            { file: 'poetry.lock', label: 'Poetry lockfile' },
            { file: 'uv.lock', label: 'uv lockfile' },
        ],
    },
    {
        language: 'Go',
        manifests: [{ file: 'go.mod' }],
        supporting: [
            { file: 'go.work', label: 'Go workspace', workspace: true },
        ],
    },
    {
        language: 'Rust',
        manifests: [{ file: 'Cargo.toml' }],
        supporting: [{ file: 'Cargo.lock', label: 'Cargo lockfile' }],
    },
    {
        language: 'PHP',
        manifests: [{ file: 'composer.json' }],
        supporting: [{ file: 'composer.lock', label: 'Composer lockfile' }],
    },
    {
        language: 'Ruby',
        manifests: [{ file: 'Gemfile' }],
        supporting: [
            { file: '.ruby-version', label: 'Ruby version pin' },
            { file: 'Gemfile.lock', label: 'Bundler lockfile' },
        ],
    },
    {
        language: 'Elixir',
        manifests: [{ file: 'mix.exs' }],
        supporting: [{ file: 'mix.lock', label: 'Mix lockfile' }],
    },
    {
        language: 'Deno',
        manifests: [{ file: 'deno.json' }, { file: 'deno.jsonc' }],
        supporting: [],
    },
    {
        language: '.NET',
        manifests: [{ file: 'global.json' }],
        supporting: [],
        projectExtensions: ['.csproj', '.fsproj'],
    },
]

const STATIC_FILES = ['index.html'] as const

type HasFile = (file: string) => boolean

type EcosystemMatch = {
    readonly ecosystem: LanguageEcosystem
    readonly evidence: readonly string[]
    readonly workspace: boolean
}

const describeSignal = (signal: LanguageSignal): string =>
    signal.label === undefined
        ? signal.file
        : `${signal.label} '${signal.file}'`

/** Supporting signals of one ecosystem, plus whether any of them is a workspace marker. */
const matchSupportingSignals = (
    ecosystem: LanguageEcosystem,
    has: HasFile
): { readonly evidence: readonly string[]; readonly workspace: boolean } => {
    const matched = ecosystem.supporting.filter((signal) => has(signal.file))
    return {
        evidence: matched.map(describeSignal),
        workspace: matched.some((signal) => signal.workspace === true),
    }
}

/**
 * A root-level project file (`*.csproj`/`*.fsproj`). The directory listing is deliberately
 * non-recursive: a project under `src/` is not this build context's manifest.
 */
const findRootProjectFile = (
    buildContextPath: string,
    extensions: readonly string[]
): string | null => {
    try {
        const projectFile = readdirSync(buildContextPath, {
            withFileTypes: true,
        })
            .filter((entry) => entry.isFile())
            .map((entry) => entry.name)
            .filter((name) =>
                extensions.some((extension) =>
                    name.toLowerCase().endsWith(extension)
                )
            )
            .sort()[0]
        return projectFile ?? null
    } catch {
        return null
    }
}

/** `package.json` can declare an npm/yarn workspace without a separate workspace config file. */
const packageJsonDeclaresWorkspaces = (buildContextPath: string): boolean => {
    try {
        const parsed: unknown = JSON.parse(
            readFileSync(path.join(buildContextPath, 'package.json'), 'utf8')
        )
        if (typeof parsed !== 'object' || parsed === null) {
            return false
        }
        const workspaces = (parsed as { workspaces?: unknown }).workspaces
        return (
            Array.isArray(workspaces) ||
            (typeof workspaces === 'object' && workspaces !== null)
        )
    } catch {
        return false
    }
}

/**
 * The ecosystem the checkout names. Manifests are tried before supporting signals across all
 * ecosystems, so a lockfile cannot outrank a real project manifest from another language.
 */
const detectLanguage = (
    buildContextPath: string,
    has: HasFile
): EcosystemMatch | null => {
    for (const ecosystem of LANGUAGE_ECOSYSTEMS) {
        const manifests = ecosystem.manifests.filter((signal) =>
            has(signal.file)
        )
        const projectFile =
            ecosystem.projectExtensions === undefined
                ? null
                : findRootProjectFile(
                      buildContextPath,
                      ecosystem.projectExtensions
                  )
        if (manifests.length === 0 && projectFile === null) {
            continue
        }

        const supporting = matchSupportingSignals(ecosystem, has)
        const workspacesField =
            ecosystem === NODE_ECOSYSTEM &&
            has('package.json') &&
            packageJsonDeclaresWorkspaces(buildContextPath)
        return {
            ecosystem,
            evidence: [
                ...manifests.map(describeSignal),
                ...(projectFile === null ? [] : [projectFile]),
                ...(workspacesField
                    ? ['workspaces field in package.json']
                    : []),
                ...supporting.evidence,
            ],
            workspace: supporting.workspace || workspacesField,
        }
    }

    for (const ecosystem of LANGUAGE_ECOSYSTEMS) {
        const supporting = matchSupportingSignals(ecosystem, has)
        if (supporting.evidence.length > 0) {
            return { ecosystem, ...supporting }
        }
    }

    return null
}

const describeLanguageMatch = (match: EcosystemMatch): string => {
    const subject = match.workspace
        ? `${match.ecosystem.language} workspace project`
        : `${match.ecosystem.language} project`
    return `${subject} (${match.evidence.join(', ')}) with no Dockerfile; a buildpack toolchain has to detect its plan`
}

/**
 * The builder implied by the checkout, `null` when the repository shows no buildable signal, or an
 * `unsupported` result when it shows one nothing can run yet.
 *
 * Both non-builder outcomes are caller-visible: the artifact builder turns them into an actionable
 * refusal naming what was found (or what it looked for), instead of falling through to a runner.
 */
export function detectBuilder(
    buildContextPath: string
): BuilderDetection | null {
    const has = (file: string): boolean =>
        existsSync(path.join(buildContextPath, file))

    if (has('Dockerfile')) {
        return {
            kind: 'builder',
            builder: 'dockerfile',
            reason: 'Dockerfile found at the repository root',
        }
    }

    const composeFile = COMPOSE_FILES.find(has)
    if (composeFile !== undefined) {
        return {
            kind: 'builder',
            builder: 'docker_compose',
            reason: `Compose file '${composeFile}' found at the repository root`,
        }
    }

    const railpackFile = RAILPACK_FILES.find(has)
    if (railpackFile !== undefined) {
        return {
            kind: 'builder',
            builder: 'railpack',
            reason: `Railpack config '${railpackFile}' found at the repository root`,
        }
    }

    const nixpacksFile = NIXPACKS_FILES.find(has)
    if (nixpacksFile !== undefined) {
        return {
            kind: 'builder',
            builder: 'nixpacks',
            reason: `Nixpacks config '${nixpacksFile}' found at the repository root`,
        }
    }

    const cnbFile = CNB_FILES.find((entry) => has(entry.file))
    if (cnbFile !== undefined) {
        return {
            kind: 'builder',
            builder: 'buildpack',
            reason: `${cnbFile.description} '${cnbFile.file}' found at the repository root`,
        }
    }

    const language = detectLanguage(buildContextPath, has)
    if (language !== null) {
        return {
            kind: 'builder',
            builder: 'nixpacks',
            reason: describeLanguageMatch(language),
        }
    }

    const staticFile = STATIC_FILES.find(has)
    if (staticFile !== undefined) {
        return {
            kind: 'unsupported',
            reason: `Detected a static site (${staticFile} at the repository root). A build command cannot be inferred safely: choose the 'static' builder and provide the build command and publish directory, or add a Dockerfile.`,
        }
    }

    return null
}
