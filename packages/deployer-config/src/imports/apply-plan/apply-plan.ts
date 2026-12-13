import { normalizeConfig } from '../../normalize'

import type { ConfigService } from '../../schema'
import type {
    ConfigImportNeedsValue,
    ConfigImportResult,
    ConfigImportWarning,
} from '../types'

/** The phases of an import apply, in the order the server performs them. */
export const IMPORT_APPLY_PHASES = [
    'project',
    'group',
    'service',
    'environment-variable',
    'dependency',
] as const
export type ImportApplyPhase = (typeof IMPORT_APPLY_PHASES)[number]

export type ImportApplyStep = {
    readonly order: number
    readonly phase: ImportApplyPhase
    /** `create` today; the type leaves room for a future update import. */
    readonly action: 'create' | 'update' | 'no-op'
    readonly target: string
    readonly reason: string
    /** Reasons this step must not run; empty means executable. */
    readonly blockedBy: readonly string[]
    /**
     * Steps sharing a `parallelGroup` may run concurrently: they touch
     * different services in the same group and have no ordering between them.
     */
    readonly parallelGroup?: string
}

export type ImportCutoverStep = {
    readonly order: number
    readonly action:
        | 'create'
        | 'verify'
        | 'shift-traffic'
        | 'observe'
        | 'nothing-to-cut-over'
    readonly target: string
    readonly reason: string
}

export type ImportRollbackStrategy =
    'reapply-previous-manifest' | 'manual-cleanup'

export type ImportRollbackStep = {
    readonly order: number
    readonly action:
        | 'plan'
        | 'apply'
        | 'verify'
        | 'shift-traffic'
        | 'delete-service'
        | 'delete-group'
        | 'delete-project'
        | 'observe'
    readonly target: string
    readonly reason: string
}

export type ImportApplyRisk = {
    readonly code: string
    readonly path: string
    readonly message: string
}

export type ImportApplyOptions = {
    /**
     * The manifest that was applied before this import. When present the
     * rollback re-applies it; when absent rollback is a manual cleanup.
     */
    readonly previousManifestYaml?: string | null
}

export type ImportApplyPlan = {
    readonly apiVersion: 'deployer/v1'
    readonly kind: 'ImportApplyPlan'
    /** Stable hash of the generated YAML, shown for confirmation. */
    readonly planHash: string
    readonly steps: readonly ImportApplyStep[]
    readonly summary: {
        readonly create: number
        readonly update: number
        readonly noOp: number
        readonly blocked: number
        readonly risk: number
    }
    readonly cutover: {
        readonly statement: string
        readonly steps: readonly ImportCutoverStep[]
    }
    readonly rollback: {
        readonly strategy: ImportRollbackStrategy
        readonly previousManifestYaml: string | null
        readonly previousManifestHash: string | null
        readonly steps: readonly ImportRollbackStep[]
        /**
         * Operations a rollback cannot undo. They name the exact data that is
         * created, rotated or moved by the import.
         */
        readonly irreversible: readonly string[]
    }
    readonly risk: readonly ImportApplyRisk[]
}

export const IMPORT_CUTOVER_STATEMENT =
    'The old provider stays live until the new services are healthy; no data migration is implied.'

const RISK_CODE =
    /(volume|disk|mount|route|redirect|header|cron|database|addon|duplicate|no-services|port-publish|domain|service-source|repository|source-conflict|preview|process|check-type|force-https|protocol)/i

/**
 * FNV-1a (64-bit) over the UTF-8 bytes. Pure and dependency-free so the same
 * hash is computed in the browser preview and on the server. It is a
 * confirmation token, not a cryptographic signature.
 */
export function hashImportYaml(yaml: string): string {
    let hash = 0xcbf29ce484222325n
    const mask = 0xffffffffffffffffn
    const prime = 0x100000001b3n
    for (const byte of new TextEncoder().encode(yaml)) {
        hash ^= BigInt(byte)
        hash = (hash * prime) & mask
    }
    return `fnv1a64-${hash.toString(16).padStart(16, '0')}`
}

export function importPlanHash(result: ConfigImportResult): string {
    return hashImportYaml(result.yaml)
}

export function isRiskyImportWarning(warning: ConfigImportWarning): boolean {
    return RISK_CODE.test(warning.code)
}

function warningAppliesToService(
    warning: ConfigImportWarning,
    serviceName: string,
    serviceIndex: number
): boolean {
    const path = warning.path
    return (
        path === `$.services.${serviceName}` ||
        path.startsWith(`$.services.${serviceName}.`) ||
        path.startsWith(`$.services[${String(serviceIndex)}]`) ||
        path === '$.env' ||
        path.startsWith('$.env.') ||
        path.startsWith('$.formation') ||
        path.startsWith('$.buildpacks') ||
        path.startsWith('$.repository') ||
        path.startsWith('$.healthchecks') ||
        path.startsWith('$.secrets')
    )
}

function blockerMessages(
    result: ConfigImportResult,
    serviceName: string,
    serviceIndex: number,
    key?: string
): string[] {
    const blockers: string[] = []
    for (const warning of result.warnings) {
        if (!isRiskyImportWarning(warning)) continue
        if (!warningAppliesToService(warning, serviceName, serviceIndex)) {
            continue
        }
        blockers.push(`${warning.code}: ${warning.path}: ${warning.message}`)
    }
    for (const entry of result.needsValue) {
        if (entry.service !== serviceName) continue
        if (key !== undefined && entry.key !== key) continue
        blockers.push(
            `${entry.secret ? 'secret ' : ''}"${entry.key}" is unresolved (${entry.path}); replace ${entry.key === '' ? 'the placeholder' : entry.key} before apply`
        )
    }
    return blockers
}

function dependencySteps(
    result: ConfigImportResult,
    serviceNames: readonly string[],
    nextOrder: () => number
): ImportApplyStep[] {
    const steps: ImportApplyStep[] = []
    const known = new Set(serviceNames)
    for (const project of result.config.projects) {
        for (const group of project.groups) {
            for (const service of group.services) {
                for (const variable of service.environmentVariables ?? []) {
                    if (variable.secret) continue
                    for (const candidate of known) {
                        if (candidate === service.name) continue
                        if (candidate.length < 2) continue
                        const escaped = candidate.replace(
                            /[.*+?^${}()|[\]\\]/g,
                            '\\$&'
                        )
                        const reference = new RegExp(
                            `(^|[^A-Za-z0-9_-])${escaped}([^A-Za-z0-9_-]|$)`
                        )
                        if (!reference.test(variable.value)) continue
                        steps.push({
                            order: nextOrder(),
                            phase: 'dependency',
                            action: 'create',
                            target: `${service.name} -> ${candidate}`,
                            reason: `${service.name}.${variable.key} references ${candidate}; create the dependency before verifying the dependent service`,
                            blockedBy: [],
                        })
                        break
                    }
                }
            }
        }
    }
    return steps
}

function cutoverSteps(services: readonly string[]): ImportCutoverStep[] {
    if (services.length === 0) {
        return [
            {
                order: 1,
                action: 'nothing-to-cut-over',
                target: 'no services',
                reason: 'The generated file contains no service to create; there is nothing to cut over.',
            },
        ]
    }
    const steps: ImportCutoverStep[] = [
        {
            order: 1,
            action: 'create',
            target: services.join(', '),
            reason: 'Create the new services in parallel. The old provider keeps serving traffic during this step.',
        },
    ]
    let order = 2
    for (const name of services) {
        steps.push({
            order,
            action: 'verify',
            target: name,
            reason: `Wait for ${name} to be healthy (its healthcheck when one was imported, the first serving response otherwise).`,
        })
        order += 1
    }
    steps.push(
        {
            order,
            action: 'shift-traffic',
            target: 'dns/domains',
            reason: 'Point each domain/DNS record at the new services. The import has no domain field, so this is a manual cutover step.',
        },
        {
            order: order + 1,
            action: 'observe',
            target: 'old provider',
            reason: 'Keep the old provider running through the agreed rollback window, then decommission it manually.',
        }
    )
    return steps
}

function rollbackSteps(
    services: readonly string[],
    groups: readonly string[],
    projects: readonly string[],
    previousManifestYaml: string | null
): ImportRollbackStep[] {
    if (previousManifestYaml !== null) {
        return [
            {
                order: 1,
                action: 'plan',
                target: 'previous manifest',
                reason: 'Plan the previous manifest against the services the import just created; review the diff.',
            },
            {
                order: 2,
                action: 'apply',
                target: 'previous manifest',
                reason: 'Apply the previous manifest with the plan hash it returns. This restores owned fields but never deletes a service.',
            },
            {
                order: 3,
                action: 'verify',
                target: services.join(', ') || 'previous services',
                reason: 'Verify the restored services are healthy before moving traffic.',
            },
            {
                order: 4,
                action: 'shift-traffic',
                target: 'dns/domains',
                reason: 'Move the domains/DNS records back to the previous provider manually.',
            },
            {
                order: 5,
                action: 'observe',
                target: 'old provider',
                reason: 'Keep the old provider live until the restored services have served traffic for the agreed window.',
            },
        ]
    }
    const steps: ImportRollbackStep[] = [
        {
            order: 1,
            action: 'shift-traffic',
            target: 'dns/domains',
            reason: 'Move the domains/DNS records back to the old provider manually before deleting anything.',
        },
    ]
    let order = 2
    for (const name of [...services].reverse()) {
        steps.push({
            order,
            action: 'delete-service',
            target: name,
            reason: 'Apply never deletes; remove the service manually after traffic has moved back.',
        })
        order += 1
    }
    for (const name of [...groups].reverse()) {
        steps.push({
            order,
            action: 'delete-group',
            target: name,
            reason: 'Remove the group after its imported services are gone.',
        })
        order += 1
    }
    for (const name of [...projects].reverse()) {
        steps.push({
            order,
            action: 'delete-project',
            target: name,
            reason: 'Remove the imported project after its groups are gone and the data has been dealt with.',
        })
        order += 1
    }
    steps.push({
        order,
        action: 'observe',
        target: 'old provider',
        reason: 'Keep the old provider running until the manual cleanup is complete.',
    })
    return steps
}

function irreversibleOperations(
    services: readonly ConfigService[],
    previousManifestYaml: string | null
): string[] {
    const operations = [
        'No data migration is performed: the old provider keeps the only copy of its data until you move it yourself.',
        'DNS/domain changes are manual and are not reverted automatically.',
    ]
    if (previousManifestYaml === null) {
        operations.push(
            'There is no previous manifest snapshot: rollback is a manual cleanup, and services created by this import are not deleted by apply.'
        )
    } else {
        operations.push(
            'Re-applying the previous manifest restores owned fields but never deletes services created by this import; delete them manually.'
        )
    }
    operations.push(
        'Secret values supplied after apply are write-only and are not restored by the previous manifest.'
    )
    const storage = services
        .map((service) => service.resources?.storage)
        .filter((value): value is string => value !== undefined)
    if (storage.length > 0) {
        operations.push(
            `Volumes created for storage (${storage.join(', ')}) are not deleted by rollback; their data remains on disk.`
        )
    }
    return operations
}

/**
 * Build the ordered apply, cutover and rollback plan for an import preview.
 *
 * Pure: it takes the validated importer result and an optional previous
 * manifest snapshot. It never claims the import ran; `planHash` is what a human
 * confirms and what `apply` must receive unchanged.
 */
export function planImportApply(
    result: ConfigImportResult,
    options: ImportApplyOptions = {}
): ImportApplyPlan {
    const previousManifestYaml =
        options.previousManifestYaml === undefined ||
        options.previousManifestYaml === null ||
        options.previousManifestYaml.trim() === ''
            ? null
            : options.previousManifestYaml
    const normalized = normalizeConfig(result.config)
    const risk: ImportApplyRisk[] = []
    for (const warning of result.warnings) {
        if (!isRiskyImportWarning(warning)) continue
        risk.push({
            code: warning.code,
            path: warning.path,
            message: warning.message,
        })
    }
    for (const entry of result.needsValue) {
        risk.push({
            code: 'import/needs-value',
            path: entry.path,
            message: `${entry.secret ? 'Secret' : 'Value'} "${entry.key}" for ${entry.service} is a placeholder; apply must be refused until it is supplied.`,
        })
    }

    let counter = 1
    const nextOrder = () => {
        const value = counter
        counter += 1
        return value
    }
    const projectSteps: ImportApplyStep[] = []
    const groupSteps: ImportApplyStep[] = []
    const serviceSteps: ImportApplyStep[] = []
    const variableSteps: ImportApplyStep[] = []
    const serviceNames: string[] = []
    const groupNames: string[] = []
    const projectNames: string[] = []
    const services: ConfigService[] = []
    let serviceIndex = 0

    for (const project of normalized.projects) {
        projectNames.push(project.name)
        projectSteps.push({
            order: nextOrder(),
            phase: 'project',
            action: 'create',
            target: project.name,
            reason:
                services.length === 0
                    ? 'The project is created before its groups.'
                    : 'Create the project that receives the imported groups and services.',
            blockedBy: [],
        })
        for (const group of project.groups) {
            groupNames.push(group.name)
            groupSteps.push({
                order: nextOrder(),
                phase: 'group',
                action: 'create',
                target: group.name,
                reason:
                    group.parent === undefined || group.parent === null
                        ? `Create the "${group.name}" group in ${project.name}.`
                        : `Create the "${group.name}" group under "${group.parent}" in ${project.name}.`,
                blockedBy: [],
            })
            for (const service of group.services) {
                const index = serviceIndex
                serviceIndex += 1
                serviceNames.push(service.name)
                services.push(service)
                const blockedBy = blockerMessages(result, service.name, index)
                serviceSteps.push({
                    order: nextOrder(),
                    phase: 'service',
                    action: 'create',
                    target: service.name,
                    reason:
                        service.kind === 'database'
                            ? `Create the database-kind service "${service.name}" before the application services start.`
                            : `Create "${service.name}" from its ${service.source.type} source${service.builder === undefined ? '' : ` using the ${service.builder} builder`}.`,
                    blockedBy,
                    parallelGroup: `services:${project.name}:${group.name}`,
                })
                for (const variable of service.environmentVariables ?? []) {
                    variableSteps.push({
                        order: nextOrder(),
                        phase: 'environment-variable',
                        action: 'create',
                        target: `${service.name}.${variable.key}`,
                        reason: variable.secret
                            ? `Create the write-only secret "${variable.key}" for ${service.name}; its value is supplied after apply.`
                            : `Set "${variable.key}" for ${service.name} after the service exists.`,
                        blockedBy: blockerMessages(
                            result,
                            service.name,
                            index,
                            variable.key
                        ),
                    })
                }
            }
        }
    }

    const dependencyPlan = dependencySteps(result, serviceNames, nextOrder)
    const steps = [
        ...projectSteps,
        ...groupSteps,
        ...serviceSteps,
        ...variableSteps,
        ...dependencyPlan,
    ].map((step, index) => ({ ...step, order: index + 1 }))
    const blocked = steps.filter((step) => step.blockedBy.length > 0).length
    if (
        services.length === 0 &&
        !risk.some((item) => item.code.endsWith('/no-services'))
    ) {
        risk.push({
            code: 'import/no-services',
            path: '$.services',
            message:
                'No service could be generated; applying this file creates an empty project and will not move any traffic.',
        })
    }

    return {
        apiVersion: 'deployer/v1',
        kind: 'ImportApplyPlan',
        planHash: importPlanHash(result),
        steps,
        summary: {
            create: steps.filter((step) => step.action === 'create').length,
            update: 0,
            noOp: 0,
            blocked,
            risk: risk.length,
        },
        cutover: {
            statement: IMPORT_CUTOVER_STATEMENT,
            steps: cutoverSteps(serviceNames),
        },
        rollback: {
            strategy:
                previousManifestYaml === null
                    ? 'manual-cleanup'
                    : 'reapply-previous-manifest',
            previousManifestYaml,
            previousManifestHash:
                previousManifestYaml === null
                    ? null
                    : hashImportYaml(previousManifestYaml),
            steps: rollbackSteps(
                serviceNames,
                groupNames,
                projectNames,
                previousManifestYaml
            ),
            irreversible: irreversibleOperations(
                services,
                previousManifestYaml
            ),
        },
        risk,
    }
}

/** A plain-text report for the CLI and the preview surface. */
export function renderImportApplyPlan(plan: ImportApplyPlan): string {
    const stepLines = plan.steps.map(
        (step) =>
            `${String(step.order).padStart(2, ' ')} ${step.order === 1 ? 'CREATE' : step.phase.toUpperCase()} ${step.target}${step.blockedBy.length === 0 ? '' : ` [BLOCKED: ${String(step.blockedBy.length)}]`}`
    )
    return [
        `Import plan ${plan.planHash}`,
        `${String(plan.summary.create)} create step(s), ${String(plan.summary.blocked)} blocked, ${String(plan.summary.risk)} risk item(s)`,
        '',
        'APPLY',
        ...stepLines,
        '',
        'CUTOVER',
        plan.cutover.statement,
        ...plan.cutover.steps.map(
            (step) =>
                `${String(step.order).padStart(2, ' ')} ${step.action.toUpperCase()} ${step.target}: ${step.reason}`
        ),
        '',
        'ROLLBACK',
        `strategy: ${plan.rollback.strategy}`,
        ...plan.rollback.steps.map(
            (step) =>
                `${String(step.order).padStart(2, ' ')} ${step.action.toUpperCase()} ${step.target}: ${step.reason}`
        ),
        '',
        'IRREVERSIBLE',
        ...plan.rollback.irreversible.map((line) => `- ${line}`),
        '',
        'RISK',
        ...(plan.risk.length === 0
            ? ['No risk items.']
            : plan.risk.map(
                  (item) => `- ${item.code} ${item.path}: ${item.message}`
              )),
    ].join('\n')
}

/** The needs-value entries that block apply, for callers that only need names. */
export function unresolvedImportSecrets(
    result: ConfigImportResult
): ConfigImportNeedsValue[] {
    return result.needsValue.filter((entry) => entry.secret)
}
