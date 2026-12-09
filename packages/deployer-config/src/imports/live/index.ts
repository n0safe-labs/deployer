import { fetchFlyLiveImport } from './fly'
import { fetchHerokuLiveImport } from './heroku'
import { fetchRenderLiveImport } from './render'
import { fetchVercelLiveImport } from './vercel'

import type { LiveImportOptions, LiveImportResult, LiveProvider } from './types'

export { fetchFlyLiveImport } from './fly'
export { fetchHerokuLiveImport } from './heroku'
export { fetchRenderLiveImport } from './render'
export { fetchVercelLiveImport } from './vercel'
export { LiveImportError } from './types'
export type {
    LiveFetch,
    LiveFetchInit,
    LiveFetchResponse,
    LiveImportOptions,
    LiveImportResult,
    LiveProvider,
} from './types'

/** Dispatch to the provider client. Every client is bounded and token-redacting. */
export async function fetchLiveImport(
    provider: LiveProvider,
    options: LiveImportOptions
): Promise<LiveImportResult> {
    switch (provider) {
        case 'heroku':
            return fetchHerokuLiveImport(options)
        case 'render':
            return fetchRenderLiveImport(options)
        case 'vercel':
            return fetchVercelLiveImport(options)
        case 'fly':
            return fetchFlyLiveImport(options)
        default: {
            const exhaustive: never = provider
            throw new Error(
                `unknown live import provider ${String(exhaustive)}`
            )
        }
    }
}
