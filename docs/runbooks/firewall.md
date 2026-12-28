# Runbook — firewall rules for the mesh and the `direct` edge (NET-046)

Deployer opens no port and changes no firewall on its own. This page is the
canonical list of what must be reachable, the exact command for each rule, and
what the preflight/doctor check reports when one is missing.

`scripts/install.sh` checks these rules, prints the command for each missing one
and never runs it. `scripts/install.sh --firewall-check` is the same check with a
verdict: exit `0` when every rule is present, non-zero otherwise. That is the
hook `deployer doctor` uses.

## Required rules

| Port | Proto | Scope | Needed by | Why it is closed-port fatal |
| --- | --- | --- | --- | --- |
| `51820` | udp | any | mesh (WireGuard) | peers cannot dial this node; a NATed node behind a closed port gets no link and no explanation |
| `3106` | tcp | `deployer-mesh` | mesh (peer door) | the agent's peer door is unreachable: no gossip, no relay, no cross-node call |
| `80` | tcp | any | `direct` edge | Traefik's public HTTP entrypoint is unreachable; ACME HTTP-01 also fails |
| `443` | tcp | any | `direct` edge | the public lane cannot serve HTTPS |
| `2377` | tcp | any | swarm manager | the swarm cannot form or accept a join |
| `7946` | tcp + udp | any | swarm gossip | nodes see each other as down |
| `4789` | udp | any | swarm overlay | overlay traffic is dropped |

The mesh and swarm rules apply to every node. The `80/443` pair applies only to
the `direct` edge: `cloudflare-tunnel` opens no inbound port, so it needs none of
them. Do not open `80/443` on a node that is not serving `direct`.

`3106/tcp` is scoped to the mesh interface on purpose. The agent binds **one**
address for its peer door (`NODE_AGENT_BIND_ADDRESS`, the overlay address when the
deployment uses WireGuard), so a rule that lets the port in on every interface
re-opens the exposure the bind closed. A node that still dials its peers over the
LAN substitutes that interface (`ufw allow in on eth0 to any port 3106 proto tcp`)
and must say so. Plaintext over the LAN is a development-only opt-in: the agent
refuses a non-loopback plaintext peer door unless both `NODE_ENV=development` and
`NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT=true` are set. Production, unset `NODE_ENV`
and any other environment refuse it even when the allow is `true`.

## ufw

```bash
ufw allow 51820/udp     # mesh
ufw allow in on deployer-mesh to any port 3106 proto tcp   # peer door, mesh only
ufw allow 80/tcp        # direct edge
ufw allow 443/tcp       # direct edge (TLS / ACME)
ufw allow 2377/tcp      # swarm
ufw allow 7946/tcp
ufw allow 7946/udp
ufw allow 4789/udp
```

Verify with `ufw status` (or `ufw status numbered`). A rule that lists a port
without a protocol is TCP, and one rule may cover several ports
(`80,443/tcp`). An interface-scoped rule prints as `3106/tcp on deployer-mesh`
and only satisfies the peer-door requirement when it names that interface; an
unscoped `3106/tcp` does **not**. App profiles (`Nginx Full`) are **not**
recognised by the check, because their contents are not printed by
`ufw status`; add the port rules.

`ufw` matches anywhere in the list; the check accepts an ALLOW for the port on
any source. Narrow a rule to the operator's networks if the dashboard should not
be world-readable (`ufw allow from 203.0.113.0/24 to any port 443 proto tcp`).

## nftables / iptables / cloud security groups

The check only reads `ufw`. On a host that uses something else, the preflight
says so instead of claiming the rules are missing, and the same ports must be
allowed in that firewall:

```bash
# nftables
nft add rule inet filter input udp dport 51820 accept
nft add rule inet filter input iifname "deployer-mesh" tcp dport 3106 accept
nft add rule inet filter input tcp dport { 80, 443 } accept

# iptables
iptables -A INPUT -p udp --dport 51820 -j ACCEPT
iptables -A INPUT -i deployer-mesh -p tcp --dport 3106 -j ACCEPT
iptables -A INPUT -p tcp -m multiport --dports 80,443 -j ACCEPT
```

A cloud provider's security group is a second firewall in front of the host:
opening the port in `ufw` alone does not make it reachable.

## Docker publishes around ufw

Docker inserts its own `DOCKER` chain and published container ports bypass ufw's
`INPUT` rules. For the `direct` edge Traefik publishes on the host network, so
the `80/443` rules above still apply — but a service published with
`-p 8080:8080` is reachable even with `ufw deny 8080`. Restrict that with the
`DOCKER-USER` chain or by binding the published port to `127.0.0.1`, not by
assuming ufw covers it.

## Plaintext peer door (development only)

The peer door carries the swarm credential and relayed caller cookies over
plaintext `ws://` unless it is bound to the WireGuard overlay. Loopback is always
allowed; the overlay (`10.88.0.0/16`) is allowed only with
`MESH_AGENT_DATAPLANE=wireguard`. Any other plaintext bind — LAN IP, hostname or
wildcard — requires **both** `NODE_ENV=development` **and**
`NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT=true`. Production, unset `NODE_ENV` and any
other environment refuse the bind at boot (and `parseNodeAgentEnv` rejects the
configuration first) even when `NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT=true`. A
missing `NODE_ENV` fails closed.

Secure production path: bind the WireGuard overlay and leave plaintext off:

```bash
MESH_AGENT_DATAPLANE=wireguard
NODE_AGENT_BIND_ADDRESS=10.88.x.y
# unset NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT or set it to false
```

The door then answers only on `deployer-mesh`, which the scoped `ufw` rule
matches. mTLS/TLS for the peer transport is not implemented yet; do not run a
production node on a plaintext peer door until it is.

Verify the exposure on the node:

```bash
scripts/install.sh --firewall-check        # fails if the 3106/deployer-mesh rule is missing
ufw status | grep -E '3106/tcp.*on deployer-mesh'  # must show the scoped ALLOW rule
ss -ltnp 'sport = :3106'                   # must bind loopback, the overlay, or (dev only) the pinned LAN IP
# from an authorized non-peer host, the port must be unreachable (timeout or refused):
nc -vz -w 3 <node-address> 3106
```

Be careful with `ufw`, `DOCKER-USER`, host-network containers and Docker
publishes: a published port (`-p 3106:3106`) bypasses ufw's `INPUT` rules, and a
cloud security group or firewall in front of the host is a second gate. Never
publish `3106`; the host-network agent must be reachable only through the
interface-scoped rule and the WireGuard overlay.

## What the checks report

`scripts/install.sh` (preflight) and `scripts/install.sh --firewall-check`
print one line per requirement:

```text
✓ udp/51820  open
✗ tcp/443    missing — run: ufw allow 443/tcp (the direct edge cannot serve HTTPS or pass the ACME challenge)
```

The preflight **warns and continues**: a single node runs without the mesh, and
the edge is not chosen until the wizard. `--firewall-check` **refuses** with a
non-zero exit, because the caller is asking whether this node can do the job.
Both use the same table (`scripts/lib/firewall.sh`), so they cannot disagree
about which command is correct.

A missing rule is never fixed automatically: opening a port is the operator's
decision, and an installer that silently widens the attack surface is worse than
one that asks for one command.

## NAT and `51820`

`51820/udp` must reach this node's WireGuard listener **on the same port**:
peers dial the endpoint this node advertises, and STUN discovers the address
from a random ephemeral socket (`endpoint-discovery.ts`), assuming the NAT
preserves the port. A cone NAT that keeps the mapping works; a symmetric NAT, or
one that rewrites the port, needs the declared address (`MESH_AGENT_DECLARED_ADDRESSES`)
or a relay. An open firewall does not fix a symmetric NAT, and a closed firewall
looks exactly like one — which is why the preflight names the rule instead of
leaving the operator to guess.
