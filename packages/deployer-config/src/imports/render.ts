import { stringify } from 'yaml'

import { normalizeConfig } from '../normalize'
import { parseDeployerConfig } from '../parse'
import { planConfig } from '../plan'

import {
    importPlanHash,
    planImportApply,
    renderImportApplyPlan,
} from './apply-plan/apply-plan'
import { importComposeConfig } from './compose'
import { importCoolifyConfig } from './coolify'
import { importDokployConfig } from './dokploy'
import { importFlyConfig } from './fly'
import { importHerokuAppJson } from './heroku'
import { importRenderYaml } from './render-yaml'
import { importVercelConfig } from './vercel'
import { renderImportWarnings, renderNeedsValue } from './warnings'

import type { ConfigPlan } from '../plan'
import type { DeployerConfig } from '../schema'
import type {
    ConfigImportDraft,
    ConfigImportOptions,
    ConfigImportResult,
    ConfigImportSource,
} from './types'

/**
 * Canonical YAML for a generated config. The string is parsed back through the
 * strict schema before it is returned, so an importer bug cannot produce a
 * file that `deployer plan/apply` would reject later.
 */
export function renderDeployerConfigYaml(config: DeployerConfig): string {
    const yaml = stringify(config, { lineWidth: 0 })
    parseDeployerConfig(yaml)
    return yaml.endsWith('\n') ? yaml : `${yaml}\n`
}

/**
 * Read one external source into a validated `deployer.yaml` document.
 *
 * Pure: no filesystem, network, clock or environment access. The caller owns
 * I/O and confirmation. Unsupported fields are in `warnings`; credentials are
 * never serialized (see {@link ConfigImportNeedsValue}).
 */
export function importDeployerConfig(
    source: ConfigImportSource,
    text: string,
    options: ConfigImportOptions = {}
): ConfigImportResult {
    let draft: ConfigImportDraft
    switch (source) {
        case 'compose':
            draft = importComposeConfig(text, options)
            break
        case 'coolify':
            draft = importCoolifyConfig(text, options)
            break
        case 'dokploy':
            draft = importDokployConfig(text, options)
            break
        case 'heroku':
            draft = importHerokuAppJson(text, options)
            break
        case 'render':
            draft = importRenderYaml(text, options)
            break
        case 'vercel':
            draft = importVercelConfig(text, options)
            break
        case 'fly':
            draft = importFlyConfig(text, options)
            break
        default: {
            const exhaustive: never = source
            throw new Error(`unknown import source ${String(exhaustive)}`)
        }
    }
    return {
        ...draft,
        source,
        yaml: renderDeployerConfigYaml(draft.config),
    }
}

/**
 * The create-only plan for an import. There is no live state to diff against,
 * so every entity is a `CREATE`; the point is to show the exact projects,
 * groups, services and variables the generated file would ask for.
 */
export function importedConfigPlan(result: ConfigImportResult): ConfigPlan {
    return planConfig(normalizeConfig(result.config), { projects: [] })
}

export function renderImportSummary(result: ConfigImportResult): string {
    let groups = 0
    let services = 0
    let variables = 0
    for (const project of result.config.projects) {
        groups += project.groups.length
        for (const group of project.groups) {
            services += group.services.length
            for (const service of group.services) {
                variables += service.environmentVariables?.length ?? 0
            }
        }
    }
    return [
        `Imported ${result.source}: ${String(result.config.projects.length)} project(s), ${String(groups)} group(s), ${String(services)} service(s), ${String(variables)} environment variable(s)`,
        `${String(result.warnings.length)} warning(s); ${String(result.needsValue.length)} value(s) need to be supplied; plan ${importPlanHash(result)}`,
    ].join('\n')
}

/** A complete human report: summary, warnings table, needs-value list, plan. */
export function renderImportReport(result: ConfigImportResult): string {
    const plan = importedConfigPlan(result)
    const applyPlan = planImportApply(result)
    const planLines = [
        `Plan for ${plan.metadataName}`,
        `${String(plan.summary.create)} to create, ${String(plan.summary.update)} to update, ${String(plan.summary.blocked)} blocked`,
        ...plan.entries.map(
            (entry) =>
                `${entry.action.toUpperCase()} ${entry.path} ${entry.name}`
        ),
    ]
    return [
        renderImportSummary(result),
        '',
        'WARNINGS',
        renderImportWarnings(result.warnings),
        '',
        'NEEDS VALUE',
        renderNeedsValue(result.needsValue),
        '',
        'PLAN',
        ...planLines,
        '',
        'APPLY / CUTOVER / ROLLBACK',
        renderImportApplyPlan(applyPlan),
    ].join('\n')
}
