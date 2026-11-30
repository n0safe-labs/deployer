/**
 * The handoff of the edge connector to a deployment that owns the process (compose).
 *
 * In a compose stack the platform does NOT schedule the connector: the supervisor host has no Docker socket by
 * design and a swarm task cannot join the bridge network Traefik answers on. The deployment runs a small
 * launcher instead, and the supervisor tells it WHAT to run by publishing one file: this one. Present means "run
 * this connector", absent means "run none". The launcher owns starting, replacing and removing the container.
 *
 * The format is line-oriented so a POSIX shell can read it without `jq` or any parser, and one line is one
 * value, so a value that holds a line break cannot be represented and is refused (it could otherwise smuggle a
 * second line, such as an extra `env:` entry, into the launcher).
 *
 *     image:cloudflare/cloudflared:2025.10.0
 *     entrypoint:cloudflared
 *     arg:tunnel
 *     arg:--no-autoupdate
 *     arg:run
 *     env:TUNNEL_TOKEN=...
 *
 * Replicas are not carried: the launcher runs one container, and a second would only multiply the connections
 * the provider tracks on one host.
 */
import type { EdgeConnectorProcess } from './edge-connector-supervisor'

export const EDGE_CONNECTOR_HANDOFF_FILE = 'edge-connector.spec'

const refuseLineBreak = (field: string, value: string): void => {
    if (/[\r\n]/.test(value))
        throw new Error(
            `Edge connector ${field} holds a line break and cannot be handed to the deployment`
        )
}

/** The file's content for a connector the deployment must run. Throws on a value the format cannot hold. */
export function encodeConnectorHandoff(spec: EdgeConnectorProcess): string {
    if (spec.image.trim() === '')
        throw new Error('Edge connector has no image to hand over')
    refuseLineBreak('image', spec.image)
    const [entrypoint, ...rest] = spec.command
    const lines = [`image:${spec.image}`]
    if (entrypoint !== undefined) {
        refuseLineBreak('entrypoint', entrypoint)
        lines.push(`entrypoint:${entrypoint}`)
    }
    for (const arg of [...rest, ...spec.args]) {
        refuseLineBreak('argument', arg)
        lines.push(`arg:${arg}`)
    }
    for (const entry of spec.env) {
        refuseLineBreak('environment entry', entry)
        if (!entry.includes('='))
            throw new Error(
                'Edge connector environment entry is not KEY=value'
            )
        lines.push(`env:${entry}`)
    }
    return `${lines.join('\n')}\n`
}
