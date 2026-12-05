# Cloud node provisioning

> **Status:** implemented for Hetzner Cloud and DigitalOcean.
> **Scope:** provider accounts, server create/destroy, the swarm join path, reconciliation and the
> limits of the current implementation.

Provisioning lets an operator create a node in a cloud provider from the Fleet screen. The
platform stores the provider account, asks the provider for its regions/sizes/images, creates the
machine, and gives the machine a cloud-init document that installs Docker, joins the swarm and
starts the node agent.

The screens are `/fleet/provision` (dashboard) and `fleet.cloud.*` (service contract). The BFF
exposes the same actions as `provisioning.*` and composes the overview the page renders.

## Providers and accounts

One `cloud_accounts` row holds:

| Column      | Meaning                                                 |
| ----------- | ------------------------------------------------------- |
| `provider`  | `hetzner` or `digitalocean`                             |
| `label`     | the operator's name for the account                     |
| `api_token` | encrypted at rest by the schema's `encryptedText` codec |
| `is_active` | whether provisioning may use the account                |

`(provider, label)` is unique. A create validates the token against the provider **before** the
row is written; a bad credential never becomes a stored account. `validate` runs the same probe on
a stored account and reports `{ valid, detail, checkedAt }` instead of failing the page.

The read model has no credential field. `CloudAccountsService` is the only code that maps a row to
a response, and that mapper omits `apiToken`.

Account deletion is refused while any `cloud_servers` row still references the account. The
foreign key is `ON DELETE RESTRICT` on purpose: the server rows are the only record of what the
platform owns, and deleting the account would orphan it.

## The `CLOUD_NODE_*` environment block

The join path is configuration of the **fleet**, not of one account. It is read where a create
builds its cloud-init, so a missing value stops the create before a provider call.

| Variable                           | Required | Meaning                                                                                                      |
| ---------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------ |
| `CLOUD_NODE_CONTROL_PLANE_ADDRESS` | yes      | One or more public `host:2377` swarm manager addresses, comma separated.                                     |
| `CLOUD_NODE_AGENT_IMAGE`           | yes      | A pinned node-agent image. A floating tag (`:latest`, `:dev`) is refused.                                    |
| `CLOUD_NODE_MESH_SEEDS`            | yes      | One or more `ws://` or `wss://` mesh seed URLs, comma separated.                                             |
| `CLOUD_NODE_AGENT_PORT`            | no       | Peer-door port, default `3106`. Used to derive the advertised mesh URL.                                      |
| `CLOUD_NODE_MESH_ADVERTISE_URL`    | no       | Overrides the advertised mesh URL. Unset derives `ws://<public IPv4>:<port>/mesh/ws` from provider metadata. |

`joinReadiness` returns the gaps by key and environment variable. A gap includes the swarm manager
when `swarmInspect` answers no worker token; that is not an environment variable, and the message
names the manager requirement instead. The worker token itself is never part of a response.

## Create flow and cloud-init

1. The service reads the join prerequisites and refuses with `FleetInvalid` when any is missing.
   No provider call and no server row are created in that case.
2. The server row is inserted as `requested`, then changed to `creating`. If the process dies
   between these points, the row is still visible to an operator.
3. The manager's `swarmInspect` supplies the worker join token (via `SwarmCluster.getJoinTokens`).
4. The cloud-init is built:
    - installs Docker from `https://get.docker.com` when `docker` is absent;
    - writes `/etc/deployer/cloud-node.env` with mode `0600`;
    - runs `docker swarm join --token "$DEPLOYER_SWARM_WORKER_TOKEN" $DEPLOYER_CONTROL_PLANE_ADDRS`;
    - starts the node agent as a host-network container with `MESH_AGENT_DATAPLANE=wireguard`,
      the mesh seeds, and the advertised mesh URL;
    - mounts the Docker socket and the agent's data/run/admin volumes.
5. The provider create call receives the name, region, size, image, SSH keys, ownership labels and
   the cloud-init as `user_data`.
6. The row becomes `running` (or `creating`, depending on the provider's state) with the provider
   server id and IPv4/IPv6 addresses. A failure becomes `failed` with `lastError`, and the provider
   error is rethrown as a fleet error.

`buildCloudInit` refuses an empty token, address, image or mesh seed on its own. The readiness
check is therefore an earlier, more useful refusal, and the builder is the last line of defence
that makes a blank-token script impossible to emit.

## Ownership, list and reconcile

Every create sends three labels/tags:

- `deployer-managed=true`
- `deployer-server-<local row id>=true`
- `deployer-account-<local account id>=true`

DigitalOcean has tags without values; the adapter sends the same keys as tag names, and reads them
back as `{ tag: 'true' }` so both providers answer in the same ownership shape.

- **List** reads only the platform's own `cloud_servers` rows. It is the page's table.
- **Reconcile** lists machines from each active account's provider API. A machine is considered
  only when it carries `deployer-managed`; it is updated only when the exact server-id label matches
  a local row. A managed-looking machine with no matching row is counted as `unowned` and is never
  adopted. A machine without the managed label is ignored, not counted.
- **Destroy** requires `confirm: true`, then reads the provider machine and requires both ownership
  labels for that row. A machine a human created in the provider console is refused with
  `FleetConflict`; the row stays and records the refusal in `lastError`. A provider `404` is treated
  as already destroyed.

Reconcile reports per-account failures in `failures` and still reconciles the accounts that
answered. It does not mark a local row missing from a provider list as failed, because a bounded
list is not proof that the machine is gone.

## Limitations

- **The worker token is visible in cloud-init.** Instance user-data is readable from the provider
  metadata service, and a Docker worker token is long-lived. The document writes it to a mode-0600
  file and never puts it on a command line, but anyone who can read the instance metadata or the
  provider console can read it. Rotate the swarm worker token after provisioning if that exposure
  is unacceptable. A short-lived token broker is not implemented.
- **Plaintext peer door.** The emitted agent runs with `NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT=true`
  and binds the public IPv4 (or `0.0.0.0` when an explicit advertise URL is configured) so agents on
  different clouds can reach it. The peer door carries the swarm credential and relayed caller
  cookies. Put the node behind WireGuard/TLS and set `CLOUD_NODE_MESH_ADVERTISE_URL` when a deployment
  has a private transport; the default is not safe on an untrusted network. If instance metadata
  answers no public IPv4 and no explicit URL is configured, the cloud-init refuses to start the agent.
- **Provider firewall/ports.** The node needs manager `2377/tcp`, Swarm gossip `7946/tcp` and
  `7946/udp`, overlay `4789/udp`, WireGuard `51820/udp`, and the node-agent peer port (`3106/tcp` by
  default). The platform does not create provider firewall rules.
- **Only workers are provisioned.** The cloud-init always joins with the worker token. Promoting a
  node is an explicit cluster operation after it joins.
- **Listings are bounded.** The adapters read 100–200 provider records per request and do not page
  through a larger fleet. A reconcile over more machines than the bound sees only the first page.
- **No automatic reconcile loop.** Reconcile is an operator action; there is no timer that would
  hide a stale row behind a background job.
- **No provider adoption.** A machine created outside the platform is never imported.
- **Account deletion keeps history.** A destroyed server row still references its account, so the
  account cannot be deleted while any history remains. Removing history is not implemented.
- **Provider price and availability fields are display data.** Sizes are filtered by region where
  the provider reports a region list; the platform does not check quota or account limits.
- **SSH keys are passed through.** The UI accepts provider key ids/names/fingerprints; there is no
  key inventory or key creation flow.

## Related files

| Area              | Path                                             |
| ----------------- | ------------------------------------------------ |
| schema            | `packages/nest/schema/src/global/fleet/cloud.ts` |
| service contracts | `packages/contracts/fleet/modules/cloud`         |
| fleet module      | `apps/api/tier/fleet/src/modules/cloud`          |
| BFF screen        | `apps/api/tier/bff/src/modules/provisioning`     |
| dashboard         | `apps/dashboard/src/app/(app)/fleet/provision`   |
