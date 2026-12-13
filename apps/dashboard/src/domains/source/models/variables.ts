import { providerKind, type BuildDecl, type SourceDecl } from '../model'

import type { RunnerDecl } from './runner'

/**
 * Dynamic values for build arguments, secrets and commands.
 *
 * A build argument is rarely a constant: an image tag is the commit, a package name is the
 * repository, a sentry release is the build id. Instead of asking people to invent their own
 * shell interpolation (which the platform would pass literally), a value can name a variable:
 *
 *     IMAGE_TAG=${{ deployment.commitShort }}
 *     SENTRY_RELEASE=${{ deployment.buildId }}
 *     DATABASE_URL=${{ env.DATABASE_URL }}
 *
 * The syntax is `${{ path }}` — familiar from CI, unambiguous next to `$VAR` in a shell command.
 * The catalogue below is the contract: what the platform promises to resolve at build or run
 * time. `env.*` and `secrets.*` are the open-ended families: their names are the service's own
 * variables and secrets, so they cannot be enumerated here.
 */

export type VariableScope = 'build' | 'run' | 'both'

export type VariableCategory =
    'deployment' | 'provider' | 'service' | 'runner' | 'environment' | 'build'

export interface VariableDef {
    key: string
    label: string
    description: string
    example: string
    scope: VariableScope
    category: VariableCategory
}

export const VARIABLE_CATEGORY_LABEL: Record<VariableCategory, string> = {
    deployment: 'Deployment',
    provider: 'Provider',
    service: 'Service',
    runner: 'Runner',
    environment: 'Environment',
    build: 'Build',
}

export const VARIABLES: readonly VariableDef[] = [
    {
        key: 'deployment.buildId',
        label: 'Build id',
        description: 'The unique id of this build.',
        example: 'bld_01J9ZK6Q0R',
        scope: 'build',
        category: 'deployment',
    },
    {
        key: 'deployment.releaseId',
        label: 'Release id',
        description: 'The release this build belongs to.',
        example: 'rel_01J9ZK6Q0R',
        scope: 'both',
        category: 'deployment',
    },
    {
        key: 'deployment.commit',
        label: 'Commit',
        description: 'The full commit SHA being built.',
        example: '3f9c2ab4d5e6f708192a3b4c5d6e7f8091a2b3c4',
        scope: 'both',
        category: 'deployment',
    },
    {
        key: 'deployment.commitShort',
        label: 'Short commit',
        description: 'The first seven characters of the commit.',
        example: '3f9c2ab',
        scope: 'both',
        category: 'deployment',
    },
    {
        key: 'deployment.branch',
        label: 'Branch',
        description: 'The branch being built, when the ref is a branch.',
        example: 'main',
        scope: 'both',
        category: 'deployment',
    },
    {
        key: 'deployment.tag',
        label: 'Tag',
        description: 'The tag being built, when the ref is a tag.',
        example: 'v2.4.0',
        scope: 'both',
        category: 'deployment',
    },
    {
        key: 'deployment.ref',
        label: 'Ref',
        description: 'The branch, tag or commit as written.',
        example: 'main',
        scope: 'both',
        category: 'deployment',
    },
    {
        key: 'deployment.refType',
        label: 'Ref kind',
        description: 'branch, tag, commit, version, digest, pattern or latest.',
        example: 'branch',
        scope: 'both',
        category: 'deployment',
    },
    {
        key: 'deployment.version',
        label: 'Version',
        description:
            'A tag without its leading v, or 0.0.0 when there is none.',
        example: '2.4.0',
        scope: 'both',
        category: 'deployment',
    },
    {
        key: 'deployment.environment',
        label: 'Environment',
        description: 'The environment the release targets.',
        example: 'production',
        scope: 'both',
        category: 'deployment',
    },
    {
        key: 'deployment.trigger',
        label: 'Trigger',
        description:
            'What started the release: push, tag, manual, webhook, schedule.',
        example: 'push',
        scope: 'both',
        category: 'deployment',
    },
    {
        key: 'deployment.actor',
        label: 'Actor',
        description: 'The person or system that started the release.',
        example: 'ci@acme.dev',
        scope: 'both',
        category: 'deployment',
    },
    {
        key: 'deployment.timestamp',
        label: 'Timestamp',
        description: 'When the build started, in ISO 8601.',
        example: '2026-01-02T03:04:05.000Z',
        scope: 'both',
        category: 'deployment',
    },
    {
        key: 'deployment.attempt',
        label: 'Attempt',
        description: '1 for the first try, then 2, 3…',
        example: '1',
        scope: 'both',
        category: 'deployment',
    },

    {
        key: 'provider.kind',
        label: 'Provider kind',
        description: 'github, gitlab, bitbucket, docker-hub, …',
        example: 'github',
        scope: 'build',
        category: 'provider',
    },
    {
        key: 'provider.owner',
        label: 'Owner',
        description: 'The account or namespace that holds the source.',
        example: 'acme',
        scope: 'build',
        category: 'provider',
    },
    {
        key: 'provider.repo',
        label: 'Repository',
        description: 'The repository or image name without its host.',
        example: 'api',
        scope: 'build',
        category: 'provider',
    },
    {
        key: 'provider.url',
        label: 'Repository URL',
        description: 'The clone URL or image reference.',
        example: 'https://github.com/acme/api',
        scope: 'build',
        category: 'provider',
    },
    {
        key: 'provider.host',
        label: 'Host',
        description: 'The provider host, such as github.com or ghcr.io.',
        example: 'github.com',
        scope: 'build',
        category: 'provider',
    },
    {
        key: 'provider.account',
        label: 'Account',
        description: 'The connected account the source is read with.',
        example: 'acme-ci',
        scope: 'build',
        category: 'provider',
    },
    {
        key: 'provider.ref',
        label: 'Provider ref',
        description: 'The ref the provider checked out.',
        example: 'main',
        scope: 'build',
        category: 'provider',
    },
    {
        key: 'provider.sha',
        label: 'Provider SHA',
        description: 'The commit the provider resolved.',
        example: '3f9c2ab4d5e6f708192a3b4c5d6e7f8091a2b3c4',
        scope: 'build',
        category: 'provider',
    },
    {
        key: 'provider.root',
        label: 'Root folder',
        description: 'The folder inside the repository this component uses.',
        example: 'apps/api',
        scope: 'build',
        category: 'provider',
    },

    {
        key: 'service.name',
        label: 'Service name',
        description: 'The service this component belongs to.',
        example: 'shop',
        scope: 'both',
        category: 'service',
    },
    {
        key: 'service.id',
        label: 'Service id',
        description: 'The stable id of the service.',
        example: 'svc_01J9ZK6Q0R',
        scope: 'both',
        category: 'service',
    },
    {
        key: 'service.component',
        label: 'Component name',
        description: 'This component inside the service.',
        example: 'web',
        scope: 'both',
        category: 'service',
    },
    {
        key: 'service.group',
        label: 'Group',
        description: 'The group the service is placed in.',
        example: 'shop',
        scope: 'both',
        category: 'service',
    },
    {
        key: 'service.domain',
        label: 'Domain',
        description:
            'The public domain the service answers on, when it has one.',
        example: 'shop.example.com',
        scope: 'run',
        category: 'service',
    },
    {
        key: 'service.port',
        label: 'Service port',
        description: 'The first port of this component.',
        example: '3000',
        scope: 'both',
        category: 'service',
    },

    {
        key: 'runner.kind',
        label: 'Runner kind',
        description: 'service, function, schedule, job, daemon or static.',
        example: 'service',
        scope: 'run',
        category: 'runner',
    },
    {
        key: 'runner.engine',
        label: 'Runner engine',
        description: 'auto, docker or swarm.',
        example: 'swarm',
        scope: 'run',
        category: 'runner',
    },
    {
        key: 'runner.command',
        label: 'Runner command',
        description: 'The command the image runs.',
        example: 'node dist/main.js',
        scope: 'run',
        category: 'runner',
    },
    {
        key: 'runner.port',
        label: 'Runner port',
        description: 'The port the runner listens on.',
        example: '3000',
        scope: 'run',
        category: 'runner',
    },
    {
        key: 'runner.replicas',
        label: 'Replicas',
        description: 'How many copies run.',
        example: '2',
        scope: 'run',
        category: 'runner',
    },
    {
        key: 'runner.index',
        label: 'Copy index',
        description: '0-based index of the copy, at run time.',
        example: '0',
        scope: 'run',
        category: 'runner',
    },

    {
        key: 'build.id',
        label: 'Build id (alias)',
        description: 'Same as deployment.buildId.',
        example: 'bld_01J9ZK6Q0R',
        scope: 'build',
        category: 'build',
    },
    {
        key: 'env.NAME',
        label: 'Environment variable',
        description:
            'Any variable of the service. Replace NAME, or type the full name below.',
        example: 'env.DATABASE_URL',
        scope: 'both',
        category: 'environment',
    },
    {
        key: 'secrets.NAME',
        label: 'Secret',
        description:
            'Any secret of the service. Replace NAME, or type the full name below.',
        example: 'secrets.SENTRY_AUTH_TOKEN',
        scope: 'both',
        category: 'environment',
    },
]

const BY_KEY = new Map(VARIABLES.map((entry) => [entry.key, entry]))

/** `${{ deployment.commitShort }}` — the braces may have spaces. */
const TOKEN = /\$\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g

export interface TokenRef {
    raw: string
    key: string
    start: number
    end: number
}

export function tokensIn(value: string): TokenRef[] {
    const out: TokenRef[] = []
    for (const match of value.matchAll(TOKEN)) {
        const key = match[1]
        if (key === undefined) continue
        out.push({
            raw: match[0],
            key,
            start: match.index,
            end: match.index + match[0].length,
        })
    }
    return out
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/** `env.*` and `secrets.*` are open-ended; a named variable is valid when its suffix is. */
export function isKnownVariable(key: string): boolean {
    if (BY_KEY.has(key)) return true
    if (key.startsWith('env.')) return ENV_NAME.test(key.slice(4))
    if (key.startsWith('secrets.')) return ENV_NAME.test(key.slice(8))
    return false
}

export function variableDef(key: string): VariableDef | null {
    return BY_KEY.get(key) ?? null
}

/** What is wrong with a value, if anything. Empty means it is a literal or a fully known template. */
export function valueProblems(value: string): string[] {
    const problems: string[] = []
    const opens = value.match(/\$\{\{/g)?.length ?? 0
    const closes = value.match(/\}\}/g)?.length ?? 0
    if (opens !== closes)
        problems.push(
            'A variable starts with ${{ and ends with }}; one is unclosed.'
        )
    if (opens > 0 && closes === 0) return problems
    for (const token of tokensIn(value)) {
        if (!isKnownVariable(token.key))
            problems.push(`Unknown variable ${token.raw}.`)
    }
    return problems
}

/** Whether a value is dynamic at all. */
export function isDynamic(value: string): boolean {
    TOKEN.lastIndex = 0
    return TOKEN.test(value)
}

export function insertVariable(value: string, key: string): string {
    return value + '${{ ' + key + ' }}'
}

/**
 * The values a build or run can actually see. Anything the editor cannot know yet (the build
 * id, the commit the provider will resolve) is filled with a plausible sample so the preview
 * is readable; the sample is labelled in the UI.
 */
export interface VariableContext {
    values: Record<string, string>
    /** True when at least one value is a sample rather than the real one. */
    sampled: boolean
}

function refParts(source: SourceDecl): {
    branch: string
    tag: string
    ref: string
    sha: string
} {
    const ref = source.ref.trim()
    const sha =
        source.refType === 'commit'
            ? ref
            : '3f9c2ab4d5e6f708192a3b4c5d6e7f8091a2b3c4'
    return {
        branch: source.refType === 'branch' ? ref : '',
        tag: source.refType === 'tag' ? ref : '',
        ref,
        sha,
    }
}

function repositoryParts(source: SourceDecl): {
    owner: string
    repo: string
    host: string
    url: string
} {
    const kind = providerKind(source.provider)
    const location = source.location.trim()
    const [owner = '', repo = ''] = location.split('/')
    const host = kind.host ?? source.host.trim()
    const url =
        kind.family === 'git'
            ? /^[a-z]+:\/\//i.test(location) || location.startsWith('git@')
                ? location
                : `https://${host}/${location}`
            : location
    return { owner, repo: repo === '' ? owner : repo, host, url }
}

export interface ContextInput {
    source: SourceDecl
    runner: RunnerDecl
    serviceName: string
    componentName?: string
    groupName?: string
    environment?: string
    domain?: string | null
    /** The component's first port, when it has one. */
    port?: number | null
    /** Real values when a build already exists (a release); omitted in the create form. */
    real?: Partial<Record<string, string>>
}

export function buildVariableContext(input: ContextInput): VariableContext {
    const repo = repositoryParts(input.source)
    const ref = refParts(input.source)
    const version = ref.tag.replace(/^v/i, '') || '0.0.0'
    const port =
        input.port === undefined || input.port === null
            ? ''
            : String(input.port)
    const values: Record<string, string> = {
        'deployment.buildId': 'bld_sample01',
        'deployment.releaseId': 'rel_sample01',
        'deployment.commit': ref.sha,
        'deployment.commitShort': ref.sha.slice(0, 7),
        'deployment.branch': ref.branch,
        'deployment.tag': ref.tag,
        'deployment.ref': ref.ref,
        'deployment.refType': input.source.refType,
        'deployment.version': version,
        'deployment.environment': input.environment ?? 'production',
        'deployment.trigger':
            input.source.release?.mode ?? input.source.trigger,
        'deployment.actor': 'you@example.com',
        'deployment.timestamp': '2026-01-02T03:04:05.000Z',
        'deployment.attempt': '1',
        'provider.kind': input.source.provider,
        'provider.owner': repo.owner,
        'provider.repo': repo.repo,
        'provider.url': repo.url,
        'provider.host': repo.host,
        'provider.account': input.source.connectionId ?? '',
        'provider.ref': ref.ref,
        'provider.sha': ref.sha,
        'provider.root': input.source.rootDirectory,
        'service.name': input.serviceName,
        'service.id': 'svc_sample01',
        'service.component': input.componentName ?? 'main',
        'service.group': input.groupName ?? '',
        'service.domain': input.domain ?? '',
        'service.port': port,
        'runner.kind': input.runner.kind,
        'runner.engine': input.runner.engine,
        'runner.command': input.runner.command,
        'runner.port': port,
        'runner.replicas': '',
        'runner.index': '0',
        'build.id': 'bld_sample01',
    }
    const real = input.real ?? {}
    const merged: Record<string, string> = { ...values }
    for (const [key, value] of Object.entries(real)) {
        if (value !== undefined) merged[key] = value
    }
    return { values: merged, sampled: Object.keys(real).length === 0 }
}

export interface ResolvedValue {
    text: string
    missing: string[]
}

/** Replace every known token; an unknown one is left as written and named in `missing`. */
export function resolveValue(
    value: string,
    context: Record<string, string>
): ResolvedValue {
    const missing: string[] = []
    const text = value.replace(TOKEN, (raw, key: string) => {
        if (!isKnownVariable(key)) {
            missing.push(key)
            return raw
        }
        const found = context[key]
        if (found === undefined) {
            const def = BY_KEY.get(key)
            if (def !== undefined) return def.example
            // env.FOO / secrets.FOO: leave the token visible rather than inventing a value.
            return raw
        }
        return found
    })
    return { text, missing }
}

/** `${{ deployment.commitShort }}` → "deployment commit short", for a readable summary. */
export function describeVariable(key: string): string {
    const def = BY_KEY.get(key)
    if (def !== undefined) return def.label
    if (key.startsWith('env.')) return `environment variable ${key.slice(4)}`
    if (key.startsWith('secrets.')) return `secret ${key.slice(8)}`
    return key
}

/** A value with its variables replaced by their labels, for a manifest. */
export function describeValue(value: string): string {
    return value.replace(
        TOKEN,
        (raw, key: string) => `[${describeVariable(key)}]`
    )
}

/** Dynamic values in build arguments: unknown variables, unclosed braces. */
export function buildDynamicProblems(
    build: BuildDecl,
    who = 'The build'
): string[] {
    const problems: string[] = []
    for (const arg of build.args) {
        const label =
            arg.key.trim() === '' ? 'a build variable' : arg.key.trim()
        for (const problem of valueProblems(arg.value))
            problems.push(`${who}: ${label}: ${problem}`)
    }
    return problems
}
