import { parse as parseYaml } from 'yaml'

import { isRecord } from './util'

import type { ConfigImportSource } from './types'

const JSON_EXTENSIONS = new Set(['json'])
const YAML_EXTENSIONS = new Set(['yaml', 'yml'])

function extensionOf(filename: string): string {
    const lower = filename.toLowerCase()
    const dot = lower.lastIndexOf('.')
    return dot === -1 ? '' : lower.slice(dot + 1)
}

function looksVercelConfig(document: Record<string, unknown>): boolean {
    const schema = document.$schema
    if (typeof schema === 'string' && schema.toLowerCase().includes('vercel')) {
        return true
    }
    return [
        'framework',
        'builds',
        'rewrites',
        'redirects',
        'headers',
        'crons',
        'outputDirectory',
        'installCommand',
        'cleanUrls',
        'trailingSlash',
        'functions',
    ].some((key) => document[key] !== undefined)
}

function looksHerokuAppJson(document: Record<string, unknown>): boolean {
    if (
        document.applications !== undefined ||
        document.services !== undefined
    ) {
        return false
    }
    if (
        document.buildpacks !== undefined ||
        document.formation !== undefined ||
        document.addons !== undefined ||
        document.environments !== undefined
    ) {
        return true
    }
    if (
        isRecord(document.scripts) &&
        document.scripts.postdeploy !== undefined
    ) {
        return true
    }
    if (
        typeof document.stack === 'string' &&
        (document.name !== undefined || document.env !== undefined)
    ) {
        return true
    }
    return (
        document.repository !== undefined &&
        document.env !== undefined &&
        document.name !== undefined
    )
}

function firstApplication(
    document: Record<string, unknown>
): Record<string, unknown> | null {
    const applications = document.applications
    if (!Array.isArray(applications)) return null
    const first: unknown = applications[0] as unknown
    return isRecord(first) ? first : null
}

function looksCoolifyExport(document: Record<string, unknown>): boolean {
    for (const key of [
        'postgresqls',
        'mysqls',
        'mariadbs',
        'mongodbs',
        'keydbs',
        'clickhouses',
        'dragonflies',
    ]) {
        if (document[key] !== undefined) return true
    }
    const application = firstApplication(document)
    if (application === null) return false
    return [
        'build_pack',
        'docker_registry_image_name',
        'docker_registry_image_tag',
        'git_repository',
        'ports_exposes',
        'fqdn',
    ].some((key) => application[key] !== undefined)
}

function looksDokployExport(document: Record<string, unknown>): boolean {
    for (const key of ['postgres', 'mysql', 'mariadb', 'mongo', 'compose']) {
        if (document[key] !== undefined) return true
    }
    const application = firstApplication(document)
    if (application === null) return false
    return [
        'buildType',
        'sourceType',
        'dockerImage',
        'dockerfile',
        'healthCheckSwarm',
        'env',
    ].some((key) => application[key] !== undefined)
}

function detectJsonSource(text: string): ConfigImportSource | null {
    let parsed: unknown
    try {
        parsed = JSON.parse(text) as unknown
    } catch {
        return null
    }
    if (!isRecord(parsed)) return null
    if (looksVercelConfig(parsed)) return 'vercel'
    if (looksHerokuAppJson(parsed)) return 'heroku'

    const coolify = looksCoolifyExport(parsed)
    const dokploy = looksDokployExport(parsed)
    if (coolify && !dokploy) return 'coolify'
    if (dokploy && !coolify) return 'dokploy'
    return null
}

function detectYamlSource(text: string): ConfigImportSource | null {
    let parsed: unknown
    try {
        parsed = parseYaml(text, { prettyErrors: true, strict: true })
    } catch {
        return null
    }
    if (!isRecord(parsed)) return null
    if (Array.isArray(parsed.services)) return 'render'
    if (isRecord(parsed.services)) return 'compose'
    if (Array.isArray(parsed.databases) || Array.isArray(parsed.envVarGroups)) {
        return 'render'
    }
    return null
}

function looksLikeToml(text: string): boolean {
    const withoutComments = text
        .split(/\r?\n/)
        .filter((line) => !line.trimStart().startsWith('#'))
        .join('\n')
        .trimStart()
    if (withoutComments === '') return false
    if (/^app\s*=/.test(withoutComments)) return true
    return /^\[\[?[A-Za-z0-9_.-]+\]\]?/.test(withoutComments)
}

/**
 * Pick an import source from the filename and the file's content.
 *
 * The filename's extension wins; the filename itself (e.g. `render.yaml`,
 * `vercel.json`) is the next strongest signal. Content heuristics only decide
 * when the name is generic. `null` means "cannot tell", so the caller asks the
 * operator to pick a source instead of guessing.
 */
export function detectImportSource(
    filename: string,
    text: string
): ConfigImportSource | null {
    const lower = filename.toLowerCase()
    if (lower.endsWith('fly.toml') || lower.endsWith('/fly.toml')) {
        return 'fly'
    }
    if (lower.endsWith('vercel.json')) return 'vercel'
    if (lower.endsWith('render.yaml') || lower.endsWith('render.yml')) {
        return 'render'
    }
    if (lower.endsWith('app.json')) return 'heroku'
    if (lower.includes('coolify')) return 'coolify'
    if (lower.includes('dokploy')) return 'dokploy'

    const extension = extensionOf(filename)
    if (extension === 'toml') return 'fly'
    if (JSON_EXTENSIONS.has(extension)) return detectJsonSource(text)
    if (YAML_EXTENSIONS.has(extension)) return detectYamlSource(text)

    const trimmed = text.trimStart()
    if (trimmed.startsWith('{')) return detectJsonSource(text)
    if (looksLikeToml(text)) return 'fly'
    return detectYamlSource(text)
}
