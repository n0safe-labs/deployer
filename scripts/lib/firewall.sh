#!/usr/bin/env bash
# Firewall requirements for a Deployer node (NET-046, F-04).
#
# ONE table, consumed by the installer's preflight and by `scripts/install.sh
# --firewall-check` (the hook `deployer doctor` will call). Docs:
# docs/runbooks/firewall.md.
#
# Deliberately pure: every function here reads `ufw status` output and prints a
# report or the exact missing rules. Nothing touches the host and nothing opens
# a port — the operator's firewall is not ours to change mid-install.
#
# Scope selects which requirements apply:
#   mesh    udp/51820 (WireGuard) and tcp/3106 on the mesh interface (peer door)
#   direct  tcp/80, tcp/443 — the `direct` edge publishes Traefik itself
#   swarm   tcp/2377, tcp/udp/7946, udp/4789 — a multi-node swarm
#   all     every set above (default)
#
# A missing rule is a `warn` during install (a single node still runs; the mesh
# or the public lane degrades) and a `refuse` for `--firewall-check` (the caller
# asked whether this node can do the job). Same table, same commands, two exit
# policies.

# port <TAB> proto <TAB> iface <TAB> scope <TAB> why it matters <TAB> exact command
#
# `iface` is `-` for any interface, or the interface the rule must name. The peer
# door rule is scoped because the agent binds one address (F-04): a rule that
# lets 3106 in on every interface re-opens the exposure the bind just closed.
_firewall_rows() {
    printf '51820\tudp\t-\tmesh\tmesh peers cannot reach this node (WireGuard)\tufw allow 51820/udp\n'
    printf '3106\ttcp\tdeployer-mesh\tmesh\tthe peer door cannot be reached over the mesh\tufw allow in on deployer-mesh to any port 3106 proto tcp\n'
    printf '80\ttcp\t-\tdirect\tthe direct edge does not answer over HTTP\tufw allow 80/tcp\n'
    printf '443\ttcp\t-\tdirect\tthe direct edge cannot serve HTTPS or pass the ACME challenge\tufw allow 443/tcp\n'
    printf '2377\ttcp\t-\tswarm\tthe swarm cannot form or accept a join\tufw allow 2377/tcp\n'
    printf '7946\ttcp\t-\tswarm\tswarm gossip cannot reach this node\tufw allow 7946/tcp\n'
    printf '7946\tudp\t-\tswarm\tswarm gossip cannot reach this node\tufw allow 7946/udp\n'
    printf '4789\tudp\t-\tswarm\toverlay network traffic is dropped\tufw allow 4789/udp\n'
}

# The requirements for a scope, one per line, as the table above.
firewall_requirements() {
    case "${1:-all}" in
        all) _firewall_rows ;;
        mesh | direct | swarm)
            _firewall_rows | awk -F'\t' -v want="$1" '$4 == want'
            ;;
        *)
            printf 'unknown firewall scope: %s (want mesh, direct, swarm or all)\n' "$1" >&2
            return 2
            ;;
    esac
}

# 0 when `ufw status` text contains an ALLOW rule for port/proto, scoped to `iface` when one is given.
#
# A ufw rule may cover one port (`80`), several (`80,443/tcp`) or omit the
# protocol (tcp is implied), and an interface-scoped rule prints as
# `3106/tcp on deployer-mesh  ALLOW  Anywhere`. A named app profile
# (`Nginx Full`) is NOT matched: this reads ports, and a profile's contents are
# not in `ufw status`.
#
# `iface` `-` means "any interface": an unscoped rule satisfies it. A rule scoped
# to one interface does NOT satisfy a requirement that names that interface on
# another one.
firewall_rule_present() {
    local status=$1 port=$2 proto=$3 iface=${4:--}
    printf '%s\n' "$status" | awk -v want_port="$port" -v want_proto="$proto" -v want_iface="$iface" '
        /^[[:space:]]*(--|To)[[:space:]]/ { next }
        {
            if ($0 !~ /ALLOW/) next
            to = $0
            sub(/[[:space:]]+ALLOW.*$/, "", to)
            sub(/^[[:space:]]+/, "", to)
            # `ufw status` prints a rule once per address family; the IPv6 copy carries `(v6)` before the interface.
            sub(/[[:space:]]*\(v6\)/, "", to)
            rule_iface = "-"
            if (to ~ / on /) {
                split(to, parts, " on ")
                to = parts[1]
                rule_iface = parts[2]
                sub(/[[:space:]].*$/, "", rule_iface)
            }
            if (want_iface != "-" && rule_iface != want_iface) next
            n = split(to, items, ",")
            for (i = 1; i <= n; i++) {
                item = items[i]
                gsub(/[[:space:]]/, "", item)
                rule_proto = "tcp"
                if (index(item, "/") > 0) {
                    split(item, pair, "/")
                    item = pair[1]
                    rule_proto = pair[2]
                }
                if (item == want_port && rule_proto == want_proto) found = 1
            }
        }
        END { exit(found ? 0 : 1) }
    '
}

# Print the missing requirements for a scope: port <TAB> proto <TAB> command <TAB> why.
firewall_missing_rules() {
    local status scope=${1:-all} port proto iface tagged reason command
    status=$(cat)
    while IFS=$'\t' read -r port proto iface tagged reason command; do
        firewall_rule_present "$status" "$port" "$proto" "$iface" ||
            printf '%s\t%s\t%s\t%s\n' "$port" "$proto" "$command" "$reason"
    done < <(firewall_requirements "$scope")
}

# Operator-facing report on stdin (`ufw status` output). Returns 1 when a rule
# is missing, 0 when every requirement in the scope is satisfied.
firewall_report() {
    local scope=${1:-all} port proto iface tagged reason command missing=0 status label
    status=$(cat)
    while IFS=$'\t' read -r port proto iface tagged reason command; do
        label="${proto}/${port}"
        if [ "$iface" != "-" ]; then label="${label} on ${iface}"; fi
        if firewall_rule_present "$status" "$port" "$proto" "$iface"; then
            printf '✓ %-28s open\n' "$label"
        else
            printf '✗ %-28s missing — run: %s (%s)\n' "$label" "$command" "$reason"
            missing=1
        fi
    done < <(firewall_requirements "$scope")
    return "$missing"
}
