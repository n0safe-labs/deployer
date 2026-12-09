import { IMPORT_VALUE_PLACEHOLDER, isRecord } from '../util'
import { mapVercelConfig } from '../vercel'

import { liveResult, requestContext, requestJson } from './http'
import { LiveImportError } from './types'

import type { LiveImportOptions, LiveImportResult } from './types'

const PROVIDER = 'vercel'
const API = 'https://api.vercel.com'
const PAGE_LIMIT = 100

type ProjectPage = {
    readonly projects: readonly Record<string, unknown>[]
    readonly next: number | null
}

function readPage(value: unknown): ProjectPage {
    if (Array.isArray(value)) {
        return {
            projects: value.filter((entry): entry is Record<string, unknown> =>
                isRecord(entry)
            ),
            next: null,
        }
    }
    if (!isRecord(value)) return { projects: [], next: null }
    const projects = Array.isArray(value.projects)
        ? value.projects.filter((entry): entry is Record<string, unknown> =>
              isRecord(entry)
          )
        : []
    const pagination = isRecord(value.pagination) ? value.pagination : {}
    const next = typeof pagination.next === 'number' ? pagination.next : null
    return { projects, next }
}

function repositoryOf(project: Record<string, unknown>): string | null {
    if (typeof project.repository === 'string') return project.repository
    const link = isRecord(project.link) ? project.link : null
    if (link === null) return null
    const repo = typeof link.repo === 'string' ? link.repo : null
    if (repo === null) return null
    if (/^(?:https?:\/\/|git@)/.test(repo)) return repo
    const org = typeof link.org === 'string' ? link.org : null
    return org === null ? repo : `https://github.com/${org}/${repo}`
}

function envRecord(value: unknown): {
    env: Record<string, string>
    secretKeys: Set<string>
    skipped: string[]
} {
    const root = isRecord(value) ? value : {}
    const envs = Array.isArray(root.envs)
        ? root.envs
        : Array.isArray(root.env)
          ? root.env
          : []
    const env: Record<string, string> = {}
    const secretKeys = new Set<string>()
    const skipped: string[] = []
    for (const entry of envs) {
        if (!isRecord(entry)) continue
        const key = typeof entry.key === 'string' ? entry.key : null
        if (key === null) continue
        if (entry.type === 'system') {
            skipped.push(key)
            continue
        }
        const targets = Array.isArray(entry.target)
            ? entry.target.filter(
                  (target): target is string => typeof target === 'string'
              )
            : []
        if (
            targets.length > 0 &&
            !targets.includes('production') &&
            !targets.includes('preview')
        ) {
            skipped.push(key)
            continue
        }
        if (
            entry.type === 'secret' ||
            entry.type === 'encrypted' ||
            entry.type === 'sensitive'
        ) {
            secretKeys.add(key)
            continue
        }
        if (typeof entry.value === 'string') {
            env[key] = entry.value
        } else {
            secretKeys.add(key)
        }
    }
    return { env, secretKeys, skipped }
}

/** Apply the API's secret flag to variables the mapper imported from values. */
function markSecrets(
    draft: ReturnType<typeof mapVercelConfig>,
    serviceName: string,
    secretKeys: ReadonlySet<string>
): void {
    if (secretKeys.size === 0) return
    for (const project of draft.config.projects) {
        for (const group of project.groups) {
            for (const service of group.services) {
                if (service.name !== serviceName) continue
                const variables =
                    service.environmentVariables ??
                    (service.environmentVariables = [])
                for (const key of secretKeys) {
                    const existing = variables.find(
                        (variable) => variable.key === key
                    )
                    if (existing !== undefined) {
                        if (existing.secret) continue
                        existing.secret = true
                        existing.value = IMPORT_VALUE_PLACEHOLDER
                    } else {
                        variables.push({
                            key,
                            value: IMPORT_VALUE_PLACEHOLDER,
                            secret: true,
                        })
                    }
                    draft.needsValue.push({
                        service: serviceName,
                        key,
                        path: `$.envs.${key}`,
                        secret: true,
                        reason: 'the Vercel API marks this variable as secret; provide it through the platform secret store',
                    })
                }
            }
        }
    }
}

/**
 * Read one Vercel project and its environment variables, then map the project
 * through the same vercel.json mapper the file-first path uses.
 */
export async function fetchVercelLiveImport(
    options: LiveImportOptions
): Promise<LiveImportResult> {
    const ctx = requestContext(PROVIDER, options)
    const maxPages = Math.max(1, options.maxPages ?? 5)
    const projects: Record<string, unknown>[] = []
    let until: number | null = null
    for (let page = 0; page < maxPages; page += 1) {
        const url =
            until === null
                ? `${API}/v9/projects?limit=${String(PAGE_LIMIT)}`
                : `${API}/v9/projects?limit=${String(PAGE_LIMIT)}&until=${String(until)}`
        const payload = readPage(await requestJson(ctx, url))
        projects.push(...payload.projects)
        if (payload.next === null || payload.projects.length === 0) break
        until = payload.next
    }
    if (projects.length === 0) {
        throw new LiveImportError(
            PROVIDER,
            null,
            'vercel: the token can read no project'
        )
    }
    const appName = options.appName?.trim()
    const selected =
        appName === undefined || appName === ''
            ? projects[0]
            : projects.find(
                  (project) =>
                      project.name === appName || project.id === appName
              )
    if (selected === undefined) {
        throw new LiveImportError(
            PROVIDER,
            null,
            `vercel: no project named "${appName ?? ''}" is visible to this token`
        )
    }
    const id = typeof selected.id === 'string' ? selected.id : null
    if (id === null) {
        throw new LiveImportError(
            PROVIDER,
            null,
            'vercel: the selected project has no id'
        )
    }
    const name = typeof selected.name === 'string' ? selected.name : id
    const envPayload = await requestJson(
        ctx,
        `${API}/v9/projects/${encodeURIComponent(id)}/env`
    )
    const { env, secretKeys, skipped } = envRecord(envPayload)
    const repository = repositoryOf(selected)
    const config = {
        name,
        ...(typeof selected.framework === 'string'
            ? { framework: selected.framework }
            : {}),
        ...(typeof selected.buildCommand === 'string'
            ? { buildCommand: selected.buildCommand }
            : {}),
        ...(typeof selected.installCommand === 'string'
            ? { installCommand: selected.installCommand }
            : {}),
        ...(typeof selected.outputDirectory === 'string'
            ? { outputDirectory: selected.outputDirectory }
            : {}),
        ...(repository === null ? {} : { repository }),
        ...(Object.keys(env).length === 0 ? {} : { env }),
    }
    const draft = mapVercelConfig(config, {
        projectName: name,
        groupName: name,
    })
    markSecrets(draft, name, secretKeys)
    if (projects.length > 1 && (appName === undefined || appName === '')) {
        draft.warnings.unshift({
            code: 'vercel/live-multiple-projects',
            path: '$.projects',
            message: `the token can read ${String(projects.length)} projects; "${name}" was selected; pass a project name to choose another`,
        })
    }
    for (const key of skipped) {
        draft.warnings.push({
            code: 'vercel/env-skipped',
            path: `$.envs.${key}`,
            message: `"${key}" is a system or non-production variable and was not imported`,
        })
    }
    return liveResult(PROVIDER, draft, ctx.now())
}
