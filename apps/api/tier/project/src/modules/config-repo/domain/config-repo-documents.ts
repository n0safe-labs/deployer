import {
    CONFIG_REPO_LAYOUT,
    configRepoDocumentSchema,
    type ConfigRepoDocument,
    type ConfigRepoFileIssue,
    type ConfigRepoOrgDocument,
} from '@deployer/project-contracts/modules/config-repo/index'
import {
    deployerManifestSchema,
    type DeployerManifest,
} from '@deployer/project-contracts/modules/manifest/schemas'

/** Bun's built-in YAML parser: the runtime already has it, so the app adds no dependency. */
const parseYaml = (content: string): unknown => Bun.YAML.parse(content)

/**
 * Repository tree → per-project manifests.
 *
 * Pure on purpose: the same composition feeds plan, apply and drift, and a spec
 * can exercise it without git or a database. Errors are collected (one bad file
 * must not hide the next) and any error makes apply refuse the whole commit:
 * a repository is applied as a unit or not at all.
 */

export type ConfigRepoFile = { path: string; content: string }

export type ComposedProject = {
    name: string
    ownerEmail: string
    /** The composed manifest — validated as `deployerManifestSchema`. */
    manifest: DeployerManifest
    /** Repository files that contributed, for the ledger's audit trail. */
    files: string[]
}

export type ComposedRepository = {
    organization: ConfigRepoOrgDocument | null
    projects: ComposedProject[]
    errors: ConfigRepoFileIssue[]
}

/** The kind a path must declare, or null when the path is not part of the layout. */
export function configRepoFileKind(
    path: string
): ConfigRepoDocument['kind'] | null {
    const entry = CONFIG_REPO_LAYOUT.find((layout) => layout.pattern.test(path))
    return entry ? entry.kind : null
}

/** The resource name encoded in a layout path (`projects/<p>/project.yaml` → `p`). */
export function configRepoPathName(path: string): string | null {
    const match = /^(?:projects|services)\/([a-z0-9][a-z0-9-]*)\//.exec(path)
    if (match?.[1]) return match[1]
    const flat = /^(?:org|environments)\/([a-z0-9][a-z0-9-]*)\.yaml$/.exec(path)
    return flat?.[1] ?? null
}

export function parseConfigRepoFile(file: ConfigRepoFile): {
    document: ConfigRepoDocument | null
    error: ConfigRepoFileIssue | null
} {
    const kind = configRepoFileKind(file.path)
    if (kind === null) {
        return { document: null, error: null }
    }
    let raw: unknown
    try {
        raw = parseYaml(file.content)
    } catch (error) {
        return {
            document: null,
            error: {
                file: file.path,
                message:
                    error instanceof Error ? error.message : 'invalid YAML',
            },
        }
    }
    const parsed = configRepoDocumentSchema.safeParse(raw)
    if (!parsed.success) {
        return {
            document: null,
            error: {
                file: file.path,
                message: parsed.error.issues
                    .map(
                        (issue) =>
                            `${issue.path.join('.') || '<root>'}: ${issue.message}`
                    )
                    .join('; '),
            },
        }
    }
    if (parsed.data.kind !== kind) {
        return {
            document: null,
            error: {
                file: file.path,
                message: `a ${file.path} must declare kind "${kind}", found "${parsed.data.kind}"`,
            },
        }
    }
    return { document: parsed.data, error: null }
}

export function composeConfigRepository(
    files: readonly ConfigRepoFile[]
): ComposedRepository {
    const errors: ConfigRepoFileIssue[] = []
    const documents: { path: string; document: ConfigRepoDocument }[] = []

    for (const file of files) {
        const { document, error } = parseConfigRepoFile(file)
        if (error) errors.push(error)
        if (document) documents.push({ path: file.path, document })
    }

    const organizations = documents.filter(
        (entry) => entry.document.kind === 'Organization'
    )
    if (organizations.length > 1) {
        errors.push({
            file: organizations.map((entry) => entry.path).join(', '),
            message:
                'the repository describes one organization; more than one org file is ambiguous',
        })
    }
    const organizationEntry = organizations[0]
    const organization: ConfigRepoOrgDocument | null = organizationEntry
        ? (organizationEntry.document as ConfigRepoOrgDocument)
        : null

    const projectDocuments = new Map<
        string,
        {
            path: string
            document: Extract<ConfigRepoDocument, { kind: 'Project' }>
        }
    >()
    for (const entry of documents) {
        if (entry.document.kind !== 'Project') continue
        const name = entry.document.manifest.project.name
        if (projectDocuments.has(name)) {
            errors.push({
                file: entry.path,
                message: `project "${name}" is declared by more than one file`,
            })
            continue
        }
        projectDocuments.set(name, {
            path: entry.path,
            document: entry.document,
        })
    }

    const servicesByProject = new Map<
        string,
        { path: string; service: DeployerManifest['services'][number] }[]
    >()
    for (const entry of documents) {
        if (entry.document.kind !== 'Service') continue
        const stem = configRepoPathName(entry.path)
        if (stem !== null && stem !== entry.document.service.name) {
            errors.push({
                file: entry.path,
                message: `directory "${stem}" declares service "${entry.document.service.name}"`,
            })
            continue
        }
        if (!projectDocuments.has(entry.document.project)) {
            errors.push({
                file: entry.path,
                message: `service "${entry.document.service.name}" names project "${entry.document.project}", which no project file declares`,
            })
            continue
        }
        const list = servicesByProject.get(entry.document.project) ?? []
        list.push({ path: entry.path, service: entry.document.service })
        servicesByProject.set(entry.document.project, list)
    }

    const environmentDocuments = new Map<
        string,
        Extract<ConfigRepoDocument, { kind: 'Environment' }>['environment']
    >()
    for (const entry of documents) {
        if (entry.document.kind !== 'Environment') continue
        const name = entry.document.environment.name
        if (environmentDocuments.has(name)) {
            errors.push({
                file: entry.path,
                message: `environment "${name}" is declared by more than one file`,
            })
            continue
        }
        environmentDocuments.set(name, entry.document.environment)
    }

    const projects: ComposedProject[] = []
    for (const [name, entry] of projectDocuments) {
        const manifest = structuredClone(entry.document.manifest)

        if (organization !== null) {
            // The organization file is the LOWEST config level; the project's own
            // `config.organization` map overrides it. Both are plain maps of
            // `manifestConfigValue`, and `mergeConfigLevels` (the manifest's own
            // rule) applies `null` deletions at diff time.
            manifest.config.organization = {
                ...organization.config,
                ...manifest.config.organization,
            }
        }

        // Inline services and service files are one list; a duplicate NAME is an
        // error rather than a silent precedence rule nobody can see.
        const seen = new Set(manifest.services.map((service) => service.name))
        for (const serviceFile of servicesByProject.get(name) ?? []) {
            if (seen.has(serviceFile.service.name)) {
                errors.push({
                    file: serviceFile.path,
                    message: `service "${serviceFile.service.name}" is also declared inline in ${entry.path}`,
                })
                continue
            }
            seen.add(serviceFile.service.name)
            manifest.services.push(serviceFile.service)
        }

        // An environment file is a definition library: the project manifest says
        // which environments it participates in. A project that declares no
        // environments starts with none — never with the whole library.
        for (const environment of manifest.environments) {
            const file = environmentDocuments.get(environment.name)
            if (file && file.kind !== environment.kind) {
                errors.push({
                    file: `environments/${environment.name}.yaml`,
                    message: `declares kind "${file.kind}" but ${entry.path} declares "${environment.kind}"`,
                })
            }
        }

        const parsed = deployerManifestSchema.safeParse(manifest)
        if (!parsed.success) {
            errors.push({
                file: entry.path,
                message: parsed.error.issues
                    .map(
                        (issue) =>
                            `${issue.path.join('.') || '<root>'}: ${issue.message}`
                    )
                    .join('; '),
            })
            continue
        }

        projects.push({
            name,
            ownerEmail: entry.document.ownerEmail,
            manifest: parsed.data,
            files: [
                entry.path,
                ...(servicesByProject.get(name) ?? []).map(
                    (serviceFile) => serviceFile.path
                ),
                ...(organization !== null
                    ? [`org/${organization.name}.yaml`]
                    : []),
            ],
        })
    }

    return {
        organization,
        projects: projects.sort((a, b) => a.name.localeCompare(b.name)),
        errors,
    }
}
