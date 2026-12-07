/**
 * Builtin variables for a service environment, in one place.
 *
 * The catalogue is what the console offers (with the availability each entry needs), and
 * the resolver here is what turns a `${…}` token into a value at deploy time. Both sides
 * read this file so they cannot drift: an entry is pickable only if the facts say it
 * applies, and the resolver fails with a named reason instead of emitting an empty value.
 *
 * Writes: `${deployer.PUBLIC_URL}` or `${{ deployer.PUBLIC_URL }}` (the editor's form);
 * a builtin may be embedded in a larger value. Legacy aliases still resolve:
 * `${deployer.EXPOSED_URL}`, `${{self.url}}`, `${{<service>.url}}`, `${{dep.<service>.url}}`.
 *
 * A dependency's own environment VALUE is not a builtin: it may only be a whole value,
 * so a secret is never spliced into a larger string.
 */

export type BuiltinVariableCategory =
    'url' | 'identity' | 'source' | 'runtime' | 'service'

export type BuiltinVariableScope = 'build' | 'run' | 'both'

export type BuiltinServiceKind = 'application' | 'worker' | 'database'

/** What must be true for the variable to have a value. */
export type BuiltinRequirement =
    /** A public hostname is mapped to this service in the target environment. */
    | 'publicRoute'
    /** The service listens on a port. */
    | 'port'
    /** The service is built from a git provider (branch/commit/tag). */
    | 'sourceGit'
    /** The service runs a prebuilt image. */
    | 'sourceImage'
    /** The service sits in a group. */
    | 'group'
    /** The project has at least one other service. */
    | 'siblings'

export interface BuiltinVariableDef {
    readonly key: string
    readonly label: string
    readonly description: string
    readonly example: string
    readonly category: BuiltinVariableCategory
    readonly scope: BuiltinVariableScope
    /** Service kinds it applies to; absent means every kind. */
    readonly kinds?: readonly BuiltinServiceKind[]
    readonly requires?: readonly BuiltinRequirement[]
}

export const BUILTIN_VARIABLE_CATEGORY_LABEL: Record<
    BuiltinVariableCategory,
    string
> = {
    url: 'URLs',
    identity: 'Identity',
    source: 'Source',
    runtime: 'Runtime',
    service: 'Linked services',
}

export const BUILTIN_VARIABLES: readonly BuiltinVariableDef[] = [
    // ── URLs ────────────────────────────────────────────────────────────────
    {
        key: 'deployer.PUBLIC_URL',
        label: 'Public URL',
        description:
            'The public URL of this deployment for the environment being deployed (scheme, host and mapped path).',
        example: 'https://agent.sebille.net',
        category: 'url',
        scope: 'run',
        kinds: ['application'],
        requires: ['publicRoute'],
    },
    {
        key: 'deployer.PUBLIC_HOST',
        label: 'Public host',
        description:
            'The hostname this deployment answers on, without the scheme.',
        example: 'agent.sebille.net',
        category: 'url',
        scope: 'run',
        kinds: ['application'],
        requires: ['publicRoute'],
    },
    {
        key: 'deployer.PUBLIC_PATH',
        label: 'Public path',
        description:
            'The mapped path prefix under the public host, or `/` when the service owns the whole host.',
        example: '/api',
        category: 'url',
        scope: 'run',
        kinds: ['application'],
        requires: ['publicRoute'],
    },
    {
        key: 'deployer.INTERNAL_URL',
        label: 'Internal URL',
        description:
            'This service as the platform network sees it; the container answers to its service id.',
        example: 'http://6f0e…:3000',
        category: 'url',
        scope: 'both',
        requires: ['port'],
    },
    {
        key: 'deployer.INTERNAL_HOST',
        label: 'Internal host',
        description:
            'The name this service answers to on the platform network.',
        example: '6f0e…',
        category: 'url',
        scope: 'both',
    },
    {
        key: 'deployer.INTERNAL_PORT',
        label: 'Internal port',
        description:
            'The port this service listens on, inside the platform network.',
        example: '3000',
        category: 'url',
        scope: 'both',
        requires: ['port'],
    },
    {
        key: 'deployer.PORT',
        label: 'Port',
        description:
            'The first port the service listens on (alias of INTERNAL_PORT).',
        example: '3000',
        category: 'url',
        scope: 'both',
        requires: ['port'],
    },
    {
        key: 'services.<name>.PUBLIC_URL',
        label: 'Service public URL',
        description:
            "Another service's public URL, including its mapped path. Replace <name>.",
        example: 'services.api.PUBLIC_URL',
        category: 'service',
        scope: 'run',
        requires: ['siblings', 'publicRoute'],
    },
    {
        key: 'services.<name>.PUBLIC_HOST',
        label: 'Service public host',
        description: "Another service's public hostname. Replace <name>.",
        example: 'services.api.PUBLIC_HOST',
        category: 'service',
        scope: 'run',
        requires: ['siblings', 'publicRoute'],
    },
    {
        key: 'services.<name>.INTERNAL_URL',
        label: 'Service internal URL',
        description:
            "Another service's address on the platform network. Replace <name>.",
        example: 'services.api.INTERNAL_URL',
        category: 'service',
        scope: 'both',
        requires: ['siblings', 'port'],
    },
    {
        key: 'services.<name>.INTERNAL_HOST',
        label: 'Service internal host',
        description:
            "Another service's network name, for building a URL or a DSN. Replace <name>.",
        example: 'services.db.INTERNAL_HOST',
        category: 'service',
        scope: 'both',
        requires: ['siblings'],
    },
    {
        key: 'services.<name>.INTERNAL_PORT',
        label: 'Service port',
        description: "Another service's port. Replace <name>.",
        example: 'services.db.PORT',
        category: 'service',
        scope: 'both',
        requires: ['siblings', 'port'],
    },
    {
        key: 'services.<name>.NAME',
        label: 'Service name',
        description: "Another service's name. Replace <name>.",
        example: 'services.api.NAME',
        category: 'service',
        scope: 'both',
        requires: ['siblings'],
    },

    // ── Identity ────────────────────────────────────────────────────────────
    {
        key: 'deployer.SERVICE',
        label: 'Service name',
        description: 'The name of the service being deployed.',
        example: 'web',
        category: 'identity',
        scope: 'both',
    },
    {
        key: 'deployer.SERVICE_ID',
        label: 'Service id',
        description: 'The stable id of the service.',
        example: '6f0e…',
        category: 'identity',
        scope: 'both',
    },
    {
        key: 'deployer.PROJECT',
        label: 'Project name',
        description: 'The project this service belongs to.',
        example: 'Agent Platform',
        category: 'identity',
        scope: 'both',
    },
    {
        key: 'deployer.PROJECT_ID',
        label: 'Project id',
        description: 'The stable id of the project.',
        example: '0b1c…',
        category: 'identity',
        scope: 'both',
    },
    {
        key: 'deployer.GROUP',
        label: 'Group name',
        description: 'The group the service is placed in, when it has one.',
        example: 'Agent Platform',
        category: 'identity',
        scope: 'both',
        requires: ['group'],
    },
    {
        key: 'deployer.GROUP_ID',
        label: 'Group id',
        description: 'The stable id of the group, when the service has one.',
        example: 'd8f2…',
        category: 'identity',
        scope: 'both',
        requires: ['group'],
    },
    {
        key: 'deployer.ENVIRONMENT',
        label: 'Environment',
        description:
            'The environment being deployed: production, staging, preview…',
        example: 'production',
        category: 'identity',
        scope: 'both',
    },
    {
        key: 'deployer.ENVIRONMENT_ID',
        label: 'Environment id',
        description: 'The stable id of the environment being deployed.',
        example: '5558…',
        category: 'identity',
        scope: 'both',
    },
    {
        key: 'deployer.ENVIRONMENT_KIND',
        label: 'Environment kind',
        description: '`stable` or `preview`, as the environment is declared.',
        example: 'stable',
        category: 'identity',
        scope: 'both',
    },

    // ── Source ──────────────────────────────────────────────────────────────
    {
        key: 'deployer.SOURCE_TYPE',
        label: 'Source type',
        description:
            'github, gitlab, gitea, bitbucket, upload, custom or image.',
        example: 'github',
        category: 'source',
        scope: 'both',
    },
    {
        key: 'deployer.SOURCE_URL',
        label: 'Source URL',
        description:
            'The repository or image reference the service builds from.',
        example: 'https://github.com/acme/app',
        category: 'source',
        scope: 'build',
        requires: ['sourceGit'],
    },
    {
        key: 'deployer.SOURCE_BRANCH',
        label: 'Source branch',
        description: 'The branch being deployed, when the ref is a branch.',
        example: 'main',
        category: 'source',
        scope: 'build',
        requires: ['sourceGit'],
    },
    {
        key: 'deployer.SOURCE_TAG',
        label: 'Source tag',
        description: 'The tag being deployed, when the ref is a tag.',
        example: 'v2.4.0',
        category: 'source',
        scope: 'build',
        requires: ['sourceGit'],
    },
    {
        key: 'deployer.SOURCE_REF',
        label: 'Source ref',
        description: 'The branch, tag or commit as written.',
        example: 'main',
        category: 'source',
        scope: 'build',
        requires: ['sourceGit'],
    },
    {
        key: 'deployer.SOURCE_COMMIT',
        label: 'Commit',
        description: 'The full commit SHA being deployed.',
        example: '3f9c2ab4…',
        category: 'source',
        scope: 'both',
        requires: ['sourceGit'],
    },
    {
        key: 'deployer.SOURCE_COMMIT_SHORT',
        label: 'Short commit',
        description: 'The first seven characters of the commit.',
        example: '3f9c2ab',
        category: 'source',
        scope: 'both',
        requires: ['sourceGit'],
    },
    {
        key: 'deployer.IMAGE',
        label: 'Image',
        description: 'The image reference the service runs.',
        example: 'ghcr.io/acme/app:1.2.3',
        category: 'source',
        scope: 'run',
        requires: ['sourceImage'],
    },

    // ── Runtime ─────────────────────────────────────────────────────────────
    {
        key: 'deployer.HEALTH_PATH',
        label: 'Health check path',
        description: 'The HTTP path the platform probes on this service.',
        example: '/health',
        category: 'runtime',
        scope: 'run',
        kinds: ['application'],
    },
    {
        key: 'deployer.PREVIEW_NAME',
        label: 'Preview name',
        description: 'The preview branch name, for a preview deployment.',
        example: 'preview/smoke',
        category: 'runtime',
        scope: 'run',
        kinds: ['application'],
    },
]

/** The console's filter: which entries apply to THIS service, right now. */
export interface BuiltinFacts {
    readonly kind: BuiltinServiceKind | null
    readonly hasPort: boolean
    readonly hasPublicRoute: boolean
    readonly sourceType: string | null
    readonly hasGroup: boolean
    readonly siblingNames: readonly string[]
}

export function availableBuiltinVariables(
    facts: BuiltinFacts
): readonly BuiltinVariableDef[] {
    return BUILTIN_VARIABLES.filter((entry) => {
        if (entry.kinds !== undefined) {
            if (facts.kind === null) return false
            if (!entry.kinds.includes(facts.kind)) return false
        }
        for (const requirement of entry.requires ?? []) {
            switch (requirement) {
                case 'publicRoute':
                    if (!facts.hasPublicRoute) return false
                    break
                case 'port':
                    if (!facts.hasPort) return false
                    break
                case 'group':
                    if (!facts.hasGroup) return false
                    break
                case 'siblings':
                    if (facts.siblingNames.length === 0) return false
                    break
                case 'sourceGit':
                    if (
                        facts.sourceType !== 'github' &&
                        facts.sourceType !== 'gitlab' &&
                        facts.sourceType !== 'gitea' &&
                        facts.sourceType !== 'bitbucket' &&
                        facts.sourceType !== 'custom'
                    )
                        return false
                    break
                case 'sourceImage':
                    if (facts.sourceType !== 'image') return false
                    break
            }
        }
        return true
    })
}

// ── Resolution ──────────────────────────────────────────────────────────────

export type BuiltinSource = {
    readonly type: string | null
    readonly url: string | null
    readonly branch: string | null
    readonly tag: string | null
    readonly ref: string | null
    readonly commit: string | null
    readonly image: string | null
}

export type BuiltinSelf = {
    readonly name: string
    readonly serviceId: string
    readonly projectName: string
    readonly projectId: string
    readonly groupName: string | null
    readonly groupId: string | null
    readonly environment: string
    readonly environmentId: string
    readonly environmentKind: 'stable' | 'preview'
    readonly previewName: string | null
    /** `https://host[/base]` for this environment, when a mapping routes it. */
    readonly publicUrl: string | null
    readonly port: number | null
    readonly healthPath: string | null
    readonly source: BuiltinSource
}

export type BuiltinSibling = {
    readonly name: string
    readonly serviceId: string
    readonly port: number | null
    readonly publicUrl: string | null
}

export type BuiltinContext = {
    readonly self: BuiltinSelf
    readonly siblings: ReadonlyMap<string, BuiltinSibling>
}

export class UnresolvedBuiltinVariable extends Error {
    constructor(
        readonly key: string,
        message: string
    ) {
        super(message)
        this.name = 'UnresolvedBuiltinVariable'
    }
}

const TOKEN = /\$\{\{?\s*([A-Za-z0-9_.-]+)\s*\}?\}?/g

const internalHost = (serviceId: string) => serviceId
const internalUrl = (serviceId: string, port: number | null) =>
    port === null ? null : `http://${internalHost(serviceId)}:${String(port)}`

function parseUrl(value: string | null): URL | null {
    if (value === null) return null
    try {
        return new URL(value)
    } catch {
        return null
    }
}

const SELF_RESOLVERS: Record<string, (c: BuiltinContext) => string | null> = {
    'DEPLOYER.PUBLIC_URL': (c) => c.self.publicUrl,
    'DEPLOYER.EXPOSED_URL': (c) => c.self.publicUrl,
    'SELF.URL': (c) => c.self.publicUrl,
    'SELF.PUBLIC_URL': (c) => c.self.publicUrl,
    'DEPLOYER.PUBLIC_HOST': (c) => parseUrl(c.self.publicUrl)?.host ?? null,
    'DEPLOYER.PUBLIC_PATH': (c) => parseUrl(c.self.publicUrl)?.pathname ?? null,
    'DEPLOYER.INTERNAL_URL': (c) => internalUrl(c.self.serviceId, c.self.port),
    'DEPLOYER.INTERNAL_HOST': (c) => internalHost(c.self.serviceId),
    'DEPLOYER.INTERNAL_PORT': (c) =>
        c.self.port === null ? null : String(c.self.port),
    'DEPLOYER.PORT': (c) => (c.self.port === null ? null : String(c.self.port)),
    'DEPLOYER.SERVICE': (c) => c.self.name,
    'DEPLOYER.SERVICE_NAME': (c) => c.self.name,
    'DEPLOYER.SERVICE_ID': (c) => c.self.serviceId,
    'DEPLOYER.PROJECT': (c) => c.self.projectName,
    'DEPLOYER.PROJECT_NAME': (c) => c.self.projectName,
    'DEPLOYER.PROJECT_ID': (c) => c.self.projectId,
    'DEPLOYER.GROUP': (c) => c.self.groupName,
    'DEPLOYER.GROUP_ID': (c) => c.self.groupId,
    'DEPLOYER.ENVIRONMENT': (c) => c.self.environment,
    'DEPLOYER.ENVIRONMENT_ID': (c) => c.self.environmentId,
    'DEPLOYER.ENVIRONMENT_KIND': (c) => c.self.environmentKind,
    'DEPLOYER.SOURCE_TYPE': (c) => c.self.source.type,
    'DEPLOYER.SOURCE_URL': (c) => c.self.source.url,
    'DEPLOYER.SOURCE_BRANCH': (c) => c.self.source.branch,
    'DEPLOYER.SOURCE_TAG': (c) => c.self.source.tag,
    'DEPLOYER.SOURCE_REF': (c) => c.self.source.ref,
    'DEPLOYER.SOURCE_COMMIT': (c) => c.self.source.commit,
    'DEPLOYER.SOURCE_COMMIT_SHORT': (c) =>
        c.self.source.commit?.slice(0, 7) ?? null,
    'DEPLOYER.IMAGE': (c) => c.self.source.image,
    'DEPLOYER.HEALTH_PATH': (c) => c.self.healthPath,
    'DEPLOYER.PREVIEW_NAME': (c) => c.self.previewName,
}

const SIBLING_RESOLVERS: Record<
    string,
    (sibling: BuiltinSibling) => string | null
> = {
    PUBLIC_URL: (s) => s.publicUrl,
    URL: (s) => s.publicUrl,
    PUBLIC_HOST: (s) => parseUrl(s.publicUrl)?.host ?? null,
    INTERNAL_URL: (s) => internalUrl(s.serviceId, s.port),
    INTERNAL_HOST: (s) => internalHost(s.serviceId),
    INTERNAL_PORT: (s) => (s.port === null ? null : String(s.port)),
    PORT: (s) => (s.port === null ? null : String(s.port)),
    NAME: (s) => s.name,
    SERVICE_ID: (s) => s.serviceId,
}

function resolveToken(
    context: BuiltinContext,
    key: string
): { value: string | null; builtin: boolean } {
    const upper = key.trim().toUpperCase()

    const self = SELF_RESOLVERS[upper]
    if (self !== undefined) return { value: self(context), builtin: true }

    const parts = upper.split('.')
    if (parts[0] === 'SERVICES' && parts.length === 3) {
        const name = key.split('.')[1] ?? ''
        const field = parts[2] ?? ''
        const sibling = context.siblings.get(name)
        if (sibling === undefined) {
            throw new UnresolvedBuiltinVariable(
                key,
                `'${key}' names service '${name}', which is not a service of this project`
            )
        }
        const resolver = SIBLING_RESOLVERS[field]
        if (resolver === undefined) {
            throw new UnresolvedBuiltinVariable(
                key,
                `'${key}' names '${field}', which is not one of ${Object.keys(SIBLING_RESOLVERS).join(', ')}`
            )
        }
        return { value: resolver(sibling), builtin: true }
    }

    // Legacy `${{<service>.url}}` / `${{dep.<service>.url}}`.
    if (parts.length === 2 && parts[1] === 'URL') {
        const name = key.split('.')[0] ?? ''
        const sibling = context.siblings.get(name)
        if (sibling !== undefined)
            return { value: sibling.publicUrl, builtin: true }
    }
    if (parts.length === 3 && parts[0] === 'DEP' && parts[2] === 'URL') {
        const name = key.split('.')[1] ?? ''
        const sibling = context.siblings.get(name)
        if (sibling !== undefined)
            return { value: sibling.publicUrl, builtin: true }
    }

    return { value: null, builtin: false }
}

/** Replace every builtin variable; a builtin with no value fails with the key named. */
export function resolveBuiltinVariables(
    environment: Readonly<Record<string, string>>,
    context: BuiltinContext
): Record<string, string> {
    const resolved: Record<string, string> = {}
    for (const [key, value] of Object.entries(environment)) {
        if (typeof value !== 'string' || !value.includes('$')) {
            resolved[key] = value
            continue
        }
        resolved[key] = value.replace(TOKEN, (raw, token: string) => {
            const { value: replacement, builtin } = resolveToken(context, token)
            if (!builtin) return raw
            if (replacement === null) {
                throw new UnresolvedBuiltinVariable(
                    key,
                    `'${key}' uses '${raw}', which has no value for this deployment — map a domain to the service, give it a port, or pick a variable its source provides`
                )
            }
            return replacement
        })
    }
    return resolved
}

/** Does this value name at least one builtin variable? */
export function hasBuiltinVariable(value: string): boolean {
    TOKEN.lastIndex = 0
    for (const match of value.matchAll(TOKEN)) {
        const token = match[1]
        if (token !== undefined) {
            const upper = token.trim().toUpperCase()
            if (
                SELF_RESOLVERS[upper] !== undefined ||
                upper.startsWith('SERVICES.') ||
                upper.startsWith('DEP.') ||
                (upper.split('.').length === 2 && upper.endsWith('.URL'))
            ) {
                return true
            }
        }
    }
    return false
}
