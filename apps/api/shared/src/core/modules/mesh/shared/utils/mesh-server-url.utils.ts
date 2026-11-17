import { AppError } from '@n0safe-labs/errors'

import type { EnvService } from '../../../../../config/env/env.module'

/** Only an unset `APP_URL` may fall back to the local default; a malformed one must fail loudly. */
const LOCAL_FALLBACK_URL = 'http://localhost:3001'

/**
 * Résout l'URL publique du serveur local.
 *
 * Priorité :
 *  1. `APP_URL` via EnvService (si fourni)
 *  2. `APP_URL` depuis process.env directement
 *  3. Fallback `http://localhost:3001` (uniquement si `APP_URL` est absent)
 *
 * Un `APP_URL` configuré mais invalide lève une erreur nommant la variable : retomber
 * silencieusement sur `localhost` enregistrerait ce nœud, dans l'annuaire mesh, à une
 * adresse qui résout vers le pair lui-même.
 *
 * Utilisé par :
 *  - MeshClusterSyncService (enregistrement du nœud local)
 *  - MeshTopicResourceIndexService (indexation des topics)
 *  - MeshResourceQueryBuilder.autoRegister()
 */
export function resolveLocalServerUrl(envService?: EnvService): string {
    const fromEnvService = envService?.get('APP_URL')
    const candidate =
        fromEnvService !== undefined && fromEnvService !== null
            ? String(fromEnvService).trim()
            : (process.env.APP_URL ?? '').trim()

    if (candidate.length === 0) {
        return LOCAL_FALLBACK_URL
    }

    try {
        const parsed = new URL(candidate)
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            throw new Error(`unsupported protocol ${parsed.protocol}`)
        }
        return parsed.origin
    } catch (cause) {
        throw new AppError(
            `Invalid APP_URL "${candidate}": expected an absolute URL (for example https://api.example.com)`,
            'VALIDATION_ERROR',
            { envVar: 'APP_URL', value: candidate, cause }
        )
    }
}

/**
 * Convertit une URL HTTP(S) en URL WebSocket mesh.
 *
 * Utilisé par :
 *  - MeshClusterSyncService.toMeshEndpointUrl()
 *
 * @example
 * toMeshWebSocketUrl("https://api.example.com/v1")
 * // → "wss://api.example.com/v1/mesh"
 */
export function toMeshWebSocketUrl(serverUrl: string): string {
    try {
        const parsed = new URL(serverUrl)
        const protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:'
        const pathname = parsed.pathname.endsWith('/')
            ? `${parsed.pathname}mesh`
            : `${parsed.pathname}/mesh`
        return `${protocol}//${parsed.host}${pathname}`
    } catch {
        return serverUrl
    }
}
