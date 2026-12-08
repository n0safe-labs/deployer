#!/usr/bin/env bash
#
# NAT e2e for endpoint discovery, link planning and relay selection (NET-099).
#
# Builds real Linux network namespaces — `client`, `nat`, `wan` — with a veth pair each side of the NAT, a STUN server
# and a UDP echo peer in `wan`, and runs the same client socket through three NAT behaviours:
#
#   cone              endpoint-independent mapping + endpoint-independent filtering (a stranger may reach the mapping)
#   port-restricted   endpoint-independent mapping + filtering restricted to destinations the client contacted
#   symmetric         endpoint-dependent mapping (a DIFFERENT mapped port per destination) + restricted filtering
#
# What is asserted, per profile:
#
#   1. STUN          from ONE socket bound to the WireGuard listen port: the mapped address is the NAT's; the mapped
#                    port is the listen port for cone/port-restricted and a different port per destination for
#                    symmetric. That is the "candidate port" fact the agent's endpoint discovery depends on.
#   2. link planning the agent's own `chooseEndpoint`/`chooseRelay`/`relayedEndpoint` (nat-plan.ts) are fed the
#                    observed mapping: the advertised endpoint, the relay choice (no chains, target is not a relay,
#                    deterministic), migration back to direct when the target is reachable, and the island case where
#                    no member is fresh to both sides.
#   3. filtering     a stranger in `wan` probes the mapped endpoint. It is answered on cone only; port-restricted and
#                    symmetric drop it. The client's own outbound mapping always works.
#   4. relay         the client reaches a relay's UDP port in `wan` on every profile — the path a symmetric- or
#                    port-restricted-NATed pair falls back to when direct is impossible.
#
# Needs root (netns, iptables). Not part of the unit gate. Runnable by hand or from the `nat-e2e` CI job:
#
#   sudo env NAT_PROFILE=all scripts/nat-e2e.sh
#   sudo env NAT_PROFILE=symmetric scripts/nat-e2e.sh
#   sudo env NAT_E2E_REQUIRE_ROOT=1 scripts/nat-e2e.sh   # exit non-zero instead of skipping without root
#
# Env: NAT_PROFILE (cone|port-restricted|symmetric|all, default all), NAT_E2E_REQUIRE_ROOT=1,
#      NAT_WG_PORT (default 51820 — the agent's DEFAULT_WIREGUARD_PORT, which the socket binds), BUN (bun binary,
#      default from PATH; `sudo` may reset PATH, so pass `sudo env "PATH=$PATH"` or BUN=/path/to/bun).
#
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER="$HERE/nat-stun-server.ts"
PROBE="$HERE/nat-probe.ts"
ECHO="$HERE/nat-echo.ts"
PLAN="$HERE/nat-plan.ts"
PROFILE="${NAT_PROFILE:-all}"
WG_PORT="${NAT_WG_PORT:-51820}"

NAT_IP="10.200.0.2"
CLIENT_IP="10.201.0.2"
STUN_A="10.200.0.10:34780"
STUN_B="10.200.0.11:34781"
ECHO_PEER="10.200.0.10:34782"
RELAY="10.200.0.12:34790"
CLIENT_SUBNET="10.201.0.0/24"

if [ "$(id -u)" -ne 0 ]; then
    if [ "${NAT_E2E_REQUIRE_ROOT:-0}" = "1" ]; then
        echo "nat-e2e: needs root (netns + iptables)" >&2
        exit 78
    fi
    echo "nat-e2e: skipped (not root); set NAT_E2E_REQUIRE_ROOT=1 to make that a failure"
    exit 0
fi

# `sudo` resets PATH on most hosts: resolve bun explicitly so netns children inherit a usable binary path.
BUN="${BUN:-$(command -v bun || true)}"
if [ -z "$BUN" ]; then
    echo "nat-e2e: bun not found; run 'sudo env \"PATH=\$PATH\" scripts/nat-e2e.sh' or set BUN=/path/to/bun" >&2
    exit 78
fi

SERVER_PIDS=()
TMP_DIR="$(mktemp -d)"
teardown_topology() {
    for pid in "${SERVER_PIDS[@]:-}"; do
        kill "$pid" 2>/dev/null || true
    done
    SERVER_PIDS=()
    for ns in client nat wan; do
        ip netns del "$ns" 2>/dev/null || true
    done
}
cleanup() {
    teardown_topology
    rm -rf "$TMP_DIR"
}
trap cleanup EXIT

# Read a field out of a JSON line: `json_get '<json>' a.port`, `json_get '<json>' unsolicited`.
json_get() {
    J="$1" K="$2" "$BUN" -e '
        const read = (value, path) =>
            path.split(".").reduce((at, key) => (at == null ? at : at[key]), value);
        const value = read(JSON.parse(process.env.J), process.env.K);
        console.log(Array.isArray(value) ? JSON.stringify(value) : String(value ?? ""));
    '
}

setup_topology() {
    teardown_topology
    for ns in client nat wan; do
        ip netns add "$ns"
    done

    # nat <-> wan
    ip link add veth-n type veth peer name veth-w
    ip link set veth-n netns nat
    ip link set veth-w netns wan
    ip -n nat addr add "$NAT_IP/24" dev veth-n
    ip -n wan addr add 10.200.0.10/24 dev veth-w
    ip -n wan addr add 10.200.0.11/24 dev veth-w
    ip -n wan addr add 10.200.0.12/24 dev veth-w
    ip -n nat link set veth-n up
    ip -n wan link set veth-w up

    # client <-> nat
    ip link add veth-c type veth peer name veth-cl
    ip link set veth-c netns nat
    ip link set veth-cl netns client
    ip -n nat addr add 10.201.0.1/24 dev veth-c
    ip -n client addr add "$CLIENT_IP/24" dev veth-cl
    ip -n client link set lo up
    ip -n nat link set veth-c up
    ip -n client link set veth-cl up
    ip -n client route add default via 10.201.0.1

    ip netns exec nat sysctl -qw net.ipv4.ip_forward=1
    ip netns exec nat iptables -P FORWARD ACCEPT

    # Two STUN servers on one WAN interface: the client reaches both, which is all the mapping question needs. The
    # echo peer and the relay are separate processes/ports so a stranger's datagram is distinguishable from a peer's.
    ip netns exec wan "$BUN" "$SERVER" 34780 10.200.0.10 >/dev/null 2>&1 &
    SERVER_PIDS+=("$!")
    ip netns exec wan "$BUN" "$SERVER" 34781 10.200.0.11 >/dev/null 2>&1 &
    SERVER_PIDS+=("$!")
    ip netns exec wan "$BUN" "$ECHO" server 10.200.0.10 34782 >/dev/null 2>&1 &
    SERVER_PIDS+=("$!")
    ip netns exec wan "$BUN" "$ECHO" server 10.200.0.12 34790 >/dev/null 2>&1 &
    SERVER_PIDS+=("$!")
    sleep 1.5
}

# The mapping (SNAT) half. `--random-fully` (nft) or `--random` (legacy) is a per-flow source port, i.e. a symmetric NAT.
nat_mapping() {
    local mode="$1"
    ip netns exec nat iptables -t nat -F POSTROUTING
    ip netns exec nat iptables -t nat -F PREROUTING
    ip netns exec nat iptables -t filter -F FORWARD
    ip netns exec nat iptables -t filter -P FORWARD ACCEPT
    case "$mode" in
        cone)
            ip netns exec nat iptables -t nat -A POSTROUTING -s "$CLIENT_SUBNET" -o veth-n -p udp -j MASQUERADE
            # A full-cone NAT forwards a stranger's datagram to the mapping. MASQUERADE
            # only rewrites outbound traffic, so add the DNAT half explicitly. The
            # filtering profiles below keep their FORWARD DROP, which rejects the
            # stranger while conntrack still admits replies from contacted peers.
            ip netns exec nat iptables -t nat -A PREROUTING -i veth-n -p udp --dport "$WG_PORT" \
                -j DNAT --to-destination "${CLIENT_IP}:${WG_PORT}"
            ;;
        port-restricted|symmetric)
            if [ "$mode" = "symmetric" ]; then
                if ! ip netns exec nat iptables -t nat -A POSTROUTING -s "$CLIENT_SUBNET" -o veth-n -p udp -j MASQUERADE --random-fully 2>/dev/null; then
                    ip netns exec nat iptables -t nat -A POSTROUTING -s "$CLIENT_SUBNET" -o veth-n -p udp -j MASQUERADE --random
                fi
            else
                ip netns exec nat iptables -t nat -A POSTROUTING -s "$CLIENT_SUBNET" -o veth-n -p udp -j MASQUERADE
            fi
            # Outbound is always allowed; only a destination the client already contacted may send in.
            ip netns exec nat iptables -t filter -A FORWARD -i veth-c -j ACCEPT
            ip netns exec nat iptables -t filter -A FORWARD -i veth-n -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
            ip netns exec nat iptables -t filter -A FORWARD -j DROP
            ;;
        *)
            echo "nat-e2e: unknown profile '$mode' (cone|port-restricted|symmetric|all)" >&2
            exit 2
            ;;
    esac
}

fail() {
    echo "nat-e2e [$1]: FAIL $2" >&2
    exit 1
}

run_profile() {
    local profile="$1"
    setup_topology
    nat_mapping "$profile"

    # 1. STUN from the WireGuard listen port: the mapping the agent would publish.
    local stun_json a_addr a_port b_port
    stun_json="$(ip netns exec client "$BUN" "$PROBE" "$STUN_A" "$STUN_B" "$WG_PORT")"
    a_addr="$(json_get "$stun_json" a.address)"
    a_port="$(json_get "$stun_json" a.port)"
    b_port="$(json_get "$stun_json" b.port)"
    echo "nat-e2e [$profile]: reflexive ${a_addr}:${a_port} (second destination ${b_port}, source port ${WG_PORT})"

    [ "$a_addr" = "$NAT_IP" ] || fail "$profile" "expected the NAT address $NAT_IP, saw $a_addr"

    case "$profile" in
        cone|port-restricted)
            [ "$a_port" = "$WG_PORT" ] || fail "$profile" "mapping did not preserve the WireGuard port ($a_port != $WG_PORT)"
            [ "$b_port" = "$WG_PORT" ] || fail "$profile" "mapping is endpoint-dependent ($a_port vs $b_port)"
            ;;
        symmetric)
            [ "$a_port" != "$b_port" ] || fail "$profile" "two destinations shared one mapped port; this NAT is not symmetric here"
            ;;
    esac

    # 2. Link planning and relay selection over the observed facts (the agent's own planners).
    NAT_PROBE_JSON="$stun_json" "$BUN" "$PLAN" "$profile" "$WG_PORT" \
        || fail "$profile" "link/relay planning assertions failed"

    # 3. Filtering: a stranger in `wan` probes the mapping while the client's socket holds it open.
    local bind_json="$TMP_DIR/bind-$profile.json" ready_file="$TMP_DIR/ready-$profile" bind_pid
    local inject_json inject_reply unsolicited
    rm -f "$ready_file"
    ip netns exec client "$BUN" "$ECHO" bind "$WG_PORT" "$ECHO_PEER" 4000 "$ready_file" >"$bind_json" &
    bind_pid="$!"
    for _ in $(seq 1 50); do
        [ -f "$ready_file" ] && break
        sleep 0.1
    done
    [ -f "$ready_file" ] || fail "$profile" "the client never established its outbound mapping"
    inject_json="$(ip netns exec wan "$BUN" "$ECHO" send "${NAT_IP}:${WG_PORT}" 1200)"
    wait "$bind_pid" || true

    [ -s "$bind_json" ] || fail "$profile" "the client never reported its mapping probe"
    [ "$(json_get "$(cat "$bind_json")" replyFromPeer)" != "" ] \
        || fail "$profile" "the client could not reach the echo peer through the NAT"
    inject_reply="$(json_get "$inject_json" reply)"
    unsolicited="$(json_get "$(cat "$bind_json")" unsolicited)"

    case "$profile" in
        cone)
            [ "$inject_reply" != "" ] || fail "$profile" "a stranger could not reach a full-cone mapping"
            [ "$unsolicited" != "[]" ] || fail "$profile" "the client saw no unsolicited datagram on a full-cone NAT"
            ;;
        *)
            [ "$inject_reply" = "" ] || fail "$profile" "a stranger reached the mapping; this NAT does not filter"
            [ "$unsolicited" = "[]" ] || fail "$profile" "the client accepted unsolicited traffic through a filtering NAT"
            ;;
    esac

    # 4. Relay fallback: the relay is contacted outbound, so every NAT type can use it.
    local relay_json
    relay_json="$(ip netns exec client "$BUN" "$ECHO" send "$RELAY" 1200)"
    [ "$(json_get "$relay_json" reply)" != "" ] || fail "$profile" "the relay was not reachable"

    echo "nat-e2e [$profile]: ok (filtering=$([ "$inject_reply" != "" ] && echo open || echo restricted), relay=reachable)"
}

case "$PROFILE" in
    all)
        run_profile cone
        run_profile port-restricted
        run_profile symmetric
        ;;
    cone|port-restricted|symmetric)
        run_profile "$PROFILE"
        ;;
    *)
        echo "nat-e2e: unknown NAT_PROFILE '$PROFILE' (cone|port-restricted|symmetric|all)" >&2
        exit 2
        ;;
esac
