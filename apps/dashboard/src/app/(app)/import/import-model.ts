import {
    ConfigImportError,
    detectImportSource,
    importDeployerConfig,
    planImportApply,
    renderImportSummary,
    type ConfigImportNeedsValue,
    type ConfigImportOptions,
    type ConfigImportSource,
    type ConfigImportWarning,
    type ImportApplyPlan,
} from '@deployer/deployer-config'

export interface ImportPreview {
    readonly source: ConfigImportSource
    /** Whether the bytes came from a file/paste or from a token-backed API read. */
    readonly origin: 'file' | 'live'
    readonly yaml: string
    readonly summary: string
    readonly warnings: readonly ConfigImportWarning[]
    readonly needsValue: readonly ConfigImportNeedsValue[]
    readonly applyPlan: ImportApplyPlan
}

export const IMPORT_SOURCE_OPTIONS: {
    value: ConfigImportSource
    label: string
    hint: string
}[] = [
    {
        value: 'compose',
        label: 'docker-compose.yml',
        hint: 'Compose Specification / Docker Compose YAML',
    },
    {
        value: 'coolify',
        label: 'Coolify export (JSON)',
        hint: 'Applications and databases from a Coolify JSON export',
    },
    {
        value: 'dokploy',
        label: 'Dokploy export (JSON)',
        hint: 'Applications and databases from a Dokploy JSON export',
    },
    {
        value: 'heroku',
        label: 'Heroku app.json',
        hint: 'Heroku app manifest: buildpacks, formation, env, add-ons',
    },
    {
        value: 'render',
        label: 'Render render.yaml',
        hint: 'Render Blueprint: services, envVarGroups, disks',
    },
    {
        value: 'vercel',
        label: 'Vercel vercel.json',
        hint: 'Vercel project config: framework, builds, routes, crons',
    },
    {
        value: 'fly',
        label: 'Fly fly.toml',
        hint: 'Fly.io app: build, services, checks, mounts, vm',
    },
]

export const IMPORT_PROVIDER_OPTIONS = [
    { value: 'heroku', label: 'Heroku', hint: 'Platform API token' },
    {
        value: 'render',
        label: 'Render',
        hint: 'API key with service read access',
    },
    { value: 'vercel', label: 'Vercel', hint: 'Personal access token' },
    { value: 'fly', label: 'Fly', hint: 'Fly API token' },
] as const

export const IMPORT_FILE_ACCEPT =
    '.json,.yaml,.yml,.toml,application/json,text/yaml,application/yaml'

export function errorMessage(error: unknown): string {
    if (error instanceof ConfigImportError) {
        return error.issues
            .map((issue) =>
                issue.line === undefined
                    ? `${issue.path}: ${issue.message}`
                    : `${issue.path} (line ${String(issue.line)}, column ${String(issue.column ?? 1)}): ${issue.message}`
            )
            .join('\n')
    }
    if (error instanceof Error) return error.message
    return String(error)
}

export function importOptions(input: {
    projectName: string
    groupName: string
    repository: string
}): ConfigImportOptions {
    const projectName = input.projectName.trim()
    const groupName = input.groupName.trim()
    const repository = input.repository.trim()
    return {
        ...(projectName === '' ? {} : { projectName }),
        ...(groupName === '' ? {} : { groupName }),
        ...(repository === '' ? {} : { repository }),
    }
}

export function buildImportPreview(
    source: ConfigImportSource,
    text: string,
    options: ConfigImportOptions,
    previousManifestYaml: string
): ImportPreview {
    const result = importDeployerConfig(source, text, options)
    const applyPlan = planImportApply(result, {
        previousManifestYaml:
            previousManifestYaml.trim() === '' ? null : previousManifestYaml,
    })
    return {
        source,
        origin: 'file',
        yaml: result.yaml,
        summary: renderImportSummary(result),
        warnings: result.warnings,
        needsValue: result.needsValue,
        applyPlan,
    }
}

export function detectedSource(
    filename: string,
    text: string
): ConfigImportSource | null {
    return detectImportSource(filename, text)
}

export function downloadText(filename: string, text: string): void {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
    URL.revokeObjectURL(url)
}
