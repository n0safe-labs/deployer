import { mapHerokuAppJson } from '../heroku'
import { isRecord } from '../util'

import { liveResult, requestContext, requestJson } from './http'
import { LiveImportError } from './types'

import type { LiveImportOptions, LiveImportResult } from './types'

const PROVIDER = 'heroku'
const API = 'https://api.heroku.com'
const ACCEPT = 'application/vnd.heroku+json; version=3'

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
 * Read one Heroku app through the Platform API and map it with the same
 * app.json mapper the file-first path uses. The API does not expose the source
 * repository, so the generated service is skipped with a warning unless the app
 * object carries one.
 */
export async function fetchHerokuLiveImport(
    options: LiveImportOptions
): Promise<LiveImportResult> {
    const ctx = requestContext(PROVIDER, options)
    const apps = records(await requestJson(ctx, `${API}/apps`, ACCEPT), 'apps')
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
                ? 'heroku: the token can read no app'
                : `heroku: no app named "${appName}" is visible to this token`
        )
    }
    const name = typeof selected.name === 'string' ? selected.name : ''
    if (name === '') {
        throw new LiveImportError(
            PROVIDER,
            null,
            'heroku: the selected app has no name'
        )
    }

    const { formation, configVars, addons } = await Promise.allKeyed({
        formation: requestJson(
            ctx,
            `${API}/apps/${encodeURIComponent(name)}/formation`,
            ACCEPT
        ),
        configVars: requestJson(
            ctx,
            `${API}/apps/${encodeURIComponent(name)}/config-vars`,
            ACCEPT
        ),
        addons: requestJson(
            ctx,
            `${API}/apps/${encodeURIComponent(name)}/addons`,
            ACCEPT
        ),
    })

    const formationEntries = records(formation, 'formation').map((entry) => ({
        process: typeof entry.type === 'string' ? entry.type : 'web',
        ...(typeof entry.quantity === 'number'
            ? { quantity: entry.quantity }
            : {}),
        ...(typeof entry.size === 'string' ? { size: entry.size } : {}),
    }))
    const configVarRecord = isRecord(configVars) ? configVars : {}
    const addonEntries = records(addons, 'addons').map((addon) => {
        const plan = isRecord(addon.plan) ? addon.plan : null
        const service = isRecord(addon.addon_service)
            ? addon.addon_service
            : null
        return (
            (typeof plan?.name === 'string' ? plan.name : undefined) ??
            (typeof service?.name === 'string' ? service.name : undefined) ??
            (typeof addon.name === 'string' ? addon.name : 'unknown add-on')
        )
    })
    const stack = isRecord(selected.stack)
        ? selected.stack.name
        : selected.stack

    const model: Record<string, unknown> = {
        name,
        ...(typeof selected.description === 'string'
            ? { description: selected.description }
            : {}),
        ...(typeof selected.repository === 'string'
            ? { repository: selected.repository }
            : {}),
        ...(typeof stack === 'string' ? { stack } : {}),
        ...(formationEntries.length === 0
            ? {}
            : { formation: formationEntries }),
        ...(Object.keys(configVarRecord).length === 0
            ? {}
            : { env: configVarRecord }),
        ...(addonEntries.length === 0 ? {} : { addons: addonEntries }),
    }

    const draft = mapHerokuAppJson(model, {
        projectName: name,
        groupName: name,
    })
    if (apps.length > 1 && (appName === undefined || appName === '')) {
        draft.warnings.unshift({
            code: 'heroku/live-multiple-apps',
            path: '$.apps',
            message: `the token can read ${String(apps.length)} apps; "${name}" was selected; pass an app name to choose another`,
        })
    }
    return liveResult(PROVIDER, draft, ctx.now())
}
