import {
    apiServiceName,
    apiServicePort,
    type ApiServiceName,
} from '@deployer/env'

/**
 * Origin for an API service, using the same prefixed service name the Swarm
 * provisioner creates (`svc-<name>` or `svc-<name>-<prefix>`).
 */
export function serviceOrigin(name: ApiServiceName): string {
    const prefix = process.env.DEPLOYER_PREFIX?.trim()
    return `http://${apiServiceName(name, prefix)}:${String(apiServicePort(name))}`
}
