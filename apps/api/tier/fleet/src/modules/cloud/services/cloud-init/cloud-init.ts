import type { CloudProviderKind } from '../../providers/cloud-provider.types'

/**
 * Everything a cloud-init needs to join the fleet.
 *
 * `workerToken` is the swarm worker token read from the manager's `swarmInspect` and is the one
 * secret in the document. It is written to a mode-0600 file, never interpolated into a command
 * line and never logged.
 */
export type CloudInitInput = {
    readonly provider: CloudProviderKind
    readonly workerToken: string
    readonly controlPlaneAddresses: readonly string[]
    readonly agentImage: string
    readonly meshSeeds: readonly string[]
    readonly agentPort: number
    /** An explicit advertised mesh URL; otherwise cloud-init derives one from instance metadata. */
    readonly meshAdvertiseUrl: string | null
}

/** A value the document cannot be emitted without. */
export class CloudInitIncomplete extends Error {
    constructor(readonly field: string) {
        super(`Cloud-init cannot be emitted: ${field} is empty`)
        this.name = 'CloudInitIncomplete'
    }
}

/** POSIX single-quote a value, so a token never becomes shell syntax. */
function shellQuote(value: string): string {
    return `'${value.replaceAll("'", `'\\''`)}'`
}

function oneLine(value: string, field: string): string {
    if (value.includes('\n') || value.includes('\r')) {
        throw new CloudInitIncomplete(field)
    }
    return value
}

function requireNonEmpty(value: string, field: string): string {
    if (value.trim().length === 0) throw new CloudInitIncomplete(field)
    return oneLine(value.trim(), field)
}

/** The instance metadata endpoint that answers this provider's public IPv4 as plain text. */
function metadataUrl(provider: CloudProviderKind): string {
    return provider === 'hetzner'
        ? 'http://169.254.169.254/hetzner/v1/metadata/public-ipv4'
        : 'http://169.254.169.254/metadata/v1/interfaces/public/0/ipv4/address'
}

/**
 * Build the `#cloud-config` document.
 *
 * It refuses to emit a blank token or a blank join address, so a caller that skipped the
 * readiness check cannot accidentally provision a node that boots without joining. The
 * returned string is handed to the provider as `user_data`; it is never persisted by this
 * platform and is never part of an API response.
 */
export function buildCloudInit(input: CloudInitInput): string {
    const workerToken = requireNonEmpty(input.workerToken, 'swarm worker token')
    const agentImage = requireNonEmpty(input.agentImage, 'node-agent image')
    if (input.controlPlaneAddresses.length === 0) {
        throw new CloudInitIncomplete('control-plane address')
    }
    if (input.meshSeeds.length === 0) {
        throw new CloudInitIncomplete('mesh seed')
    }
    const addresses = input.controlPlaneAddresses
        .map((address) => requireNonEmpty(address, 'control-plane address'))
        .join(' ')
    const seeds = input.meshSeeds
        .map((seed) => requireNonEmpty(seed, 'mesh seed'))
        .join(',')
    const advertise = input.meshAdvertiseUrl
        ? requireNonEmpty(input.meshAdvertiseUrl, 'mesh advertise URL')
        : ''

    const envFile = [
        `DEPLOYER_CLOUD_PROVIDER=${shellQuote(input.provider)}`,
        `DEPLOYER_SWARM_WORKER_TOKEN=${shellQuote(workerToken)}`,
        `DEPLOYER_CONTROL_PLANE_ADDRS=${shellQuote(addresses)}`,
        `DEPLOYER_NODE_AGENT_IMAGE=${shellQuote(agentImage)}`,
        `DEPLOYER_MESH_SEEDS=${shellQuote(seeds)}`,
        `DEPLOYER_MESH_ADVERTISE_URL=${shellQuote(advertise)}`,
        `DEPLOYER_AGENT_PORT=${shellQuote(String(input.agentPort))}`,
    ]
        .map((line) => `      ${line}`)
        .join('\n')

    // A cloud-init `runcmd` entry is a `/bin/sh` script. `set -eu` is POSIX; no `pipefail`.
    const script = `set -eu
export DEBIAN_FRONTEND=noninteractive
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
  systemctl enable --now docker
fi
. /etc/deployer/cloud-node.env
if [ -z "$DEPLOYER_SWARM_WORKER_TOKEN" ]; then
  echo "deployer: refusing to join, no swarm worker token" >&2
  exit 1
fi
SWARM_STATE="$(docker info --format '{{.Swarm.LocalNodeState}}' 2>/dev/null || true)"
if [ "$SWARM_STATE" != "active" ]; then
  # The token is read from the 0600 env file, never placed on this command line.
  docker swarm join --token "$DEPLOYER_SWARM_WORKER_TOKEN" $DEPLOYER_CONTROL_PLANE_ADDRS
fi
PUBLIC_IP=""
if [ -z "$DEPLOYER_MESH_ADVERTISE_URL" ]; then
  PUBLIC_IP="$(curl -fsS ${metadataUrl(input.provider)} 2>/dev/null || true)"
  if [ -z "$PUBLIC_IP" ]; then
    echo "deployer: no public IPv4 from instance metadata; refusing to start the agent without an advertised mesh URL" >&2
    exit 1
  fi
  DEPLOYER_MESH_ADVERTISE_URL="ws://$PUBLIC_IP:$DEPLOYER_AGENT_PORT/mesh/ws"
fi
# Production never accepts a plaintext peer door: unset binds loopback until the
# node's WireGuard overlay address is configured. See docs/runbooks/firewall.md.
BIND_ADDRESS="127.0.0.1"
docker rm -f deployer-node-agent >/dev/null 2>&1 || true
# The agent is a host-network container: it owns WireGuard and must exist before Swarm
# schedules anything on this node. Its capability set is the minimum the overlay needs.
docker run -d \\
  --name deployer-node-agent \\
  --restart unless-stopped \\
  --network host \\
  --user 0 \\
  --cap-drop ALL \\
  --cap-add NET_ADMIN \\
  --cap-add NET_BIND_SERVICE \\
  --cap-add DAC_OVERRIDE \\
  --cap-add CHOWN \\
  --cap-add FOWNER \\
  --security-opt no-new-privileges=true \\
  --read-only \\
  --tmpfs /tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777 \\
  -v deployer-node-agent-data:/var/lib/deployer/node-agent \\
  -v deployer-node-agent-run:/run/deployer-node \\
  -v deployer-node-agent-admin:/run/deployer-node-admin \\
  -v /var/run/docker.sock:/var/run/docker.sock \\
  -e NODE_ENV=production \\
  -e HOME=/tmp \\
  -e NODE_AGENT_DATA_DIR=/var/lib/deployer/node-agent \\
  -e NODE_AGENT_SOCKET=/run/deployer-node/agent.sock \\
  -e NODE_AGENT_ADMIN_SOCKET=/run/deployer-node-admin/admin.sock \\
  -e MESH_AGENT_DATAPLANE=wireguard \\
  -e MESH_WIREGUARD_PORT=51820 \\
  -e MESH_SEEDS="$DEPLOYER_MESH_SEEDS" \\
  -e MESH_ADVERTISE_URL="$DEPLOYER_MESH_ADVERTISE_URL" \\
  -e NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT=false \\
  -e NODE_AGENT_BIND_ADDRESS="$BIND_ADDRESS" \\
  "$DEPLOYER_NODE_AGENT_IMAGE"
`

    return `#cloud-config
# Generated by Deployer for one node. The worker token is in a 0600 file; this
# user-data is readable from the instance metadata service, so rotate the swarm
# worker token after provisioning if that exposure is unacceptable.
write_files:
  - path: /etc/deployer/cloud-node.env
    permissions: '0600'
    owner: root:root
    content: |
${envFile}
runcmd:
  - |
${script
    .split('\n')
    .map((line) => (line.length === 0 ? '' : `    ${line}`))
    .join('\n')}`
}
