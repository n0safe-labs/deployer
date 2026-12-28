import { mapRenderBlueprint } from '../render-yaml'
import { isRecord } from '../util'

import { liveResult, requestContext, requestJson } from './http'
import { LiveImportError } from './types'

import type { LiveImportOptions, LiveImportResult } from './types'

const PROVIDER = 'render'
const API = 'https://api.render.com/v1'
const PAGE_LIMIT = 100
const MAX_SERVICES = 25

function listItems(
    value: unknown,
    key: string
): {
    readonly item: Record<string, unknown>
    readonly cursor: string | null
}[] {
    const list = Array.isArray(value)
        ? value
        : isRecord(value) && Array.isArray(value[key])
          ? value[key]
          : []
    return list.flatMap((entry) => {
        const wrapper = isRecord(entry) ? entry : null
        const item =
            wrapper !== null && isRecord(wrapper[key]) ? wrapper[key] : wrapper
        if (item === null) return []
        const cursor =
            wrapper !== null && typeof wrapper.cursor === 'string'
                ? wrapper.cursor
                : null
        return [{ item, cursor }]
    })
}

async function listServices(
    ctx: ReturnType<typeof requestContext>,
    maxPages: number
): Promise<Record<string, unknown>[]> {
    const services: Record<string, unknown>[] = []
    let url = `${API}/services?limit=${String(PAGE_LIMIT)}`
    for (let page = 0; page < maxPages; page += 1) {
        const payload = await requestJson(ctx, url)
        const rows = listItems(payload, 'service')
        let cursor: string | null = null
        for (const row of rows) {
            services.push(row.item)
            if (row.cursor !== null) cursor = row.cursor
        }
        if (cursor === null || rows.length === 0) break
        url = `${API}/services?limit=${String(PAGE_LIMIT)}&cursor=${encodeURIComponent(cursor)}`
    }
    return services
}

function envVarsOf(value: unknown): Record<string, unknown>[] {
    return listItems(value, 'envVar').map((row) => {
        const key = typeof row.item.key === 'string' ? row.item.key : undefined
        if (key === undefined) return {}
        if (row.item.isSecret === true) return { key, generateValue: true }
        const value = row.item.value
        return typeof value === 'string' ? { key, value } : { key }
    })
}

function disksOf(value: unknown): Record<string, unknown>[] {
    return listItems(value, 'disk').flatMap((row) => {
        const name =
            typeof row.item.name === 'string' ? row.item.name : undefined
        const mountPath =
            typeof row.item.mountPath === 'string'
                ? row.item.mountPath
                : undefined
        const sizeGB =
            typeof row.item.sizeGB === 'number' ? row.item.sizeGB : undefined
        if (mountPath === undefined && sizeGB === undefined) return []
        return [
            {
                ...(name === undefined ? {} : { name }),
                ...(mountPath === undefined ? {} : { mountPath }),
                ...(sizeGB === undefined ? {} : { sizeGB }),
            },
        ]
    })
}

/**
 * Read Render services (and their env vars/disks) and map them through the
 * same blueprint mapper the file-first importer uses.
 */
export async function fetchRenderLiveImport(
    options: LiveImportOptions
): Promise<LiveImportResult> {
    const ctx = requestContext(PROVIDER, options)
    const maxPages = Math.max(1, options.maxPages ?? 10)
    const all = await listServices(ctx, maxPages)
    const appName = options.appName?.trim()
    const filtered =
        appName === undefined || appName === ''
            ? all
            : all.filter(
                  (service) =>
                      service.name === appName || service.id === appName
              )
    if (filtered.length === 0) {
        throw new LiveImportError(
            PROVIDER,
            null,
            appName === undefined
                ? 'render: the token can read no service'
                : `render: no service named "${appName}" is visible to this token`
        )
    }
    const selected = filtered.slice(0, MAX_SERVICES)
    const warnings: string[] = []
    if (filtered.length > selected.length) {
        warnings.push(
            `the token can read ${String(filtered.length)} services; the first ${String(selected.length)} were imported`
        )
    }
    if ((appName === undefined || appName === '') && selected.length > 1) {
        warnings.push(
            `${String(selected.length)} services were imported into one group; pass an app name to narrow the import`
        )
    }

    const services = await Promise.all(
        selected.map(async (service) => {
            const id = typeof service.id === 'string' ? service.id : undefined
            if (id === undefined) return null
            const { envPayload, diskPayload } = await Promise.allKeyed({
                envPayload: requestJson(
                    ctx,
                    `${API}/services/${encodeURIComponent(id)}/env-vars`
                ),
                diskPayload: requestJson(
                    ctx,
                    `${API}/services/${encodeURIComponent(id)}/disks`
                ),
            })
            const details = isRecord(service.serviceDetails)
                ? service.serviceDetails
                : {}
            const envSpecific = isRecord(details.envSpecificDetails)
                ? details.envSpecificDetails
                : {}
            const imagePath =
                typeof details.imagePath === 'string'
                    ? details.imagePath
                    : typeof service.imagePath === 'string'
                      ? service.imagePath
                      : undefined
            const runtime =
                typeof details.env === 'string' ? details.env : undefined
            return {
                type:
                    typeof service.type === 'string'
                        ? service.type
                        : 'web_service',
                name: typeof service.name === 'string' ? service.name : '',
                ...(typeof service.repo === 'string'
                    ? { repo: service.repo }
                    : {}),
                ...(typeof service.branch === 'string'
                    ? { branch: service.branch }
                    : {}),
                ...(runtime === undefined ? {} : { runtime }),
                ...(typeof envSpecific.dockerfilePath === 'string'
                    ? { dockerfilePath: envSpecific.dockerfilePath }
                    : {}),
                ...(typeof envSpecific.buildCommand === 'string'
                    ? { buildCommand: envSpecific.buildCommand }
                    : {}),
                ...(typeof envSpecific.startCommand === 'string'
                    ? { startCommand: envSpecific.startCommand }
                    : {}),
                ...(typeof details.healthCheckPath === 'string'
                    ? { healthCheckPath: details.healthCheckPath }
                    : {}),
                ...(typeof details.numInstances === 'number'
                    ? { numInstances: details.numInstances }
                    : {}),
                ...(imagePath === undefined
                    ? {}
                    : { image: { url: imagePath } }),
                envVars: envVarsOf(envPayload),
                ...(disksOf(diskPayload).length === 0
                    ? {}
                    : { disks: disksOf(diskPayload) }),
            }
        })
    )
    const blueprint = {
        services: services.filter(
            (service): service is NonNullable<typeof service> =>
                service !== null && service.name !== ''
        ),
    }
    const draft = mapRenderBlueprint(blueprint, {
        ...(appName === undefined || appName === ''
            ? {}
            : { projectName: appName, groupName: appName }),
    })
    for (const message of warnings) {
        draft.warnings.unshift({
            code: 'render/live-selection',
            path: '$.services',
            message,
        })
    }
    return liveResult(PROVIDER, draft, ctx.now())
}
