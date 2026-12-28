import { mapFlyModel } from '../fly'
import { isRecord } from '../util'

import { liveResult, requestContext, requestJson } from './http'
import { LiveImportError } from './types'

import type { TomlTable } from '../toml/toml'
import type { LiveImportOptions, LiveImportResult } from './types'

const PROVIDER = 'fly'
const API = 'https://api.machines.dev/v1'

function records(value: unknown, key: string): Record<string, unknown>[] {
    const list = Array.isArray(value)
        ? value
        : isRecord(value) && Array.isArray(value[key])
          ? value[key]
          : []
    return list.filter((entry): entry is Record<string, unknown> =>
        isRecord(entry)
    )
}

/**
 * Read one Fly app's machines and secret names, then map them with the same
 * `fly.toml` mapper the file-first path uses. Fly never returns secret values;
 * only their names become placeholders + needs-value entries.
 */
export async function fetchFlyLiveImport(
    options: LiveImportOptions
): Promise<LiveImportResult> {
    const ctx = requestContext(PROVIDER, options)
    const apps = records(await requestJson(ctx, `${API}/apps`), 'apps')
    const appName = options.appName?.trim()
    const selected =
        appName === undefined || appName === ''
            ? apps[0]
            : apps.find((app) => app.name === appName)
    if (selected === undefined) {
        throw new LiveImportError(
            PROVIDER,
            null,
            appName === undefined
                ? 'fly: the token can read no app'
                : `fly: no app named "${appName}" is visible to this token`
        )
    }
    const name = typeof selected.name === 'string' ? selected.name : ''
    if (name === '') {
        throw new LiveImportError(
            PROVIDER,
            null,
            'fly: the selected app has no name'
        )
    }

    const { machinesPayload, secretsPayload } = await Promise.allKeyed({
        machinesPayload: requestJson(
            ctx,
            `${API}/apps/${encodeURIComponent(name)}/machines`
        ),
        secretsPayload: requestJson(
            ctx,
            `${API}/apps/${encodeURIComponent(name)}/secrets`
        ),
    })
    const machines = records(machinesPayload, 'machines')
    const first = machines[0]
    const config =
        first !== undefined && isRecord(first.config) ? first.config : {}
    const image = typeof config.image === 'string' ? config.image : undefined
    const env = isRecord(config.env) ? config.env : {}
    const services = Array.isArray(config.services)
        ? config.services.filter((entry): entry is Record<string, unknown> =>
              isRecord(entry)
          )
        : []
    const mounts = Array.isArray(config.mounts)
        ? config.mounts.flatMap((entry) => {
              if (!isRecord(entry)) return []
              const volume =
                  typeof entry.volume === 'string' ? entry.volume : undefined
              const path =
                  typeof entry.path === 'string' ? entry.path : undefined
              if (volume === undefined && path === undefined) return []
              return [
                  {
                      ...(volume === undefined ? {} : { source: volume }),
                      ...(path === undefined ? {} : { destination: path }),
                  },
              ]
          })
        : []
    const guest = isRecord(config.guest) ? config.guest : {}
    const region = typeof first?.region === 'string' ? first.region : undefined
    const secretNames = records(secretsPayload, 'secrets')
        .map((secret) => (typeof secret.name === 'string' ? secret.name : null))
        .filter((secret): secret is string => secret !== null)
    const envStrings = Object.fromEntries(
        Object.entries(env).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string'
        )
    )
    const servicesToml = services.map(
        (service) => service as unknown as TomlTable
    )
    const mountsToml = mounts.map((mount) => mount as unknown as TomlTable)

    const root: TomlTable = {
        app: name,
        ...(region === undefined ? {} : { primary_region: region }),
        ...(image === undefined ? {} : { build: { image } }),
        ...(Object.keys(envStrings).length === 0 ? {} : { env: envStrings }),
        ...(servicesToml.length === 0 ? {} : { services: servicesToml }),
        ...(mountsToml.length === 0 ? {} : { mounts: mountsToml }),
        ...(Object.keys(guest).length === 0
            ? {}
            : {
                  vm: {
                      ...(typeof guest.memory_mb === 'number'
                          ? { memory_mb: guest.memory_mb }
                          : {}),
                      ...(typeof guest.cpus === 'number'
                          ? { cpus: guest.cpus }
                          : {}),
                      ...(typeof guest.cpu_kind === 'string'
                          ? { cpu_kind: guest.cpu_kind }
                          : {}),
                  },
              }),
    }
    const draft = mapFlyModel(
        root,
        { projectName: name, groupName: name },
        {
            app: name,
            ...(region === undefined ? {} : { region }),
            ...(image === undefined ? {} : { image }),
            env: Object.fromEntries(
                Object.entries(env).filter(
                    (entry): entry is [string, string] =>
                        typeof entry[1] === 'string'
                )
            ),
            secretNames,
            replicas: machines.length,
        }
    )
    if (machines.length === 0) {
        draft.warnings.unshift({
            code: 'fly/live-no-machines',
            path: '$.machines',
            message:
                'the app has no machine; no image or port could be read and the service was not created',
        })
    }
    if (apps.length > 1 && (appName === undefined || appName === '')) {
        draft.warnings.unshift({
            code: 'fly/live-multiple-apps',
            path: '$.apps',
            message: `the token can read ${String(apps.length)} apps; "${name}" was selected; pass an app name to choose another`,
        })
    }
    return liveResult(PROVIDER, draft, ctx.now())
}
