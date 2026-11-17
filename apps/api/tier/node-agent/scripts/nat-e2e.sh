#!/usr/bin/env bash
#
# NAT e2e for STUN candidate discovery (NET-099).
#
# Builds three real Linux network namespaces — `client`, `nat`, `wan` — with a veth pair each side of the NAT and
# two STUN servers in `wan`, then asks ONE client socket what public address it has from each server. What the NAT
# does to the mapping is the fact the agent's endpoint discovery depends on:
#
#   cone              endpoint-independent mapping  -> same mapped port for both servers
#   port-restricted   endpoint-independent mapping  -> same mapped port; filtering restricts who may send IN
#   symmetric         endpoint-dependent mapping    -> a DIFFERENT mapped port per destination
#
# The assertion is on the mapped PORT because that is what a peer has to dial; the filtering half (a stranger's
# unsolicited packet is dropped, and a relay is used when no direct path exists) is exercised by the opt-in mesh
# harness, which needs the agent's doors, not only its STUN client.
#
# Needs root (netns, iptables). Runnable by hand or from a nightly job; it is NOT part of the unit gate:
#
#   sudo NAT_PROFILE=all scripts/nat-e2e.sh
#   sudo NAT_PROFILE=symmetric scripts/nat-e2e.sh
#   NAT_E2E_REQUIRE_ROOT=1 sudo -E scripts/nat-e2e.sh   # exits non-zero instead of skipping without root
#
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER="$HERE/nat-stun-server.ts"
PROBE="$HERE/nat-probe.ts"
PROFILE="${NAT_PROFILE:-all}"

STUN_A="10.200.0.10:34780"
STUN_B="10.200.0.11:34781"
WAN_IP_A="10.200.0.10"
WAN_IP_B="10.200.0.11"
CLIENT_SUBNET="10.201.0.0/24"

if [ "$(id -u)" -ne 0 ]; then
    if [ "${NAT_E2E_REQUIRE_ROOT:-0}" = "1" ]; then
        echo "nat-e2e: needs root (netns + iptables)" >&2
        exit 78
    fi
    echo "nat-e2e: skipped (not root); set NAT_E2E_REQUIRE_ROOT=1 to make that a failure"
    exit 0
fi

SERVER_PIDS=()
cleanup() {
    for pid in "${SERVER_PIDS[@]:-}"; do
        kill "$pid" 2>/dev/null || true
    done
    for ns in client nat wan; do
        ip netns del "$ns" 2>/dev/null || true
    done
}
trap cleanup EXIT

setup_topology() {
    cleanup
    for ns in client nat wan; do
        ip netns add "$ns"
    done

    # nat <-> wan
    ip link add veth-n type veth peer name veth-w
    ip link set veth-n netns nat
    ip link set veth-w netns wan
    ip -n nat addr add 10.200.0.2/24 dev veth-n
    ip -n wan addr add "${WAN_IP_A}/24" dev veth-w
    ip -n wan addr add "${WAN_IP_B}/24" dev veth-w
    ip -n nat link set veth-n up
    ip -n wan link set veth-w up

    # client <-> nat
    ip link add veth-c type veth peer name veth-cl
    ip link set veth-c netns nat
    ip link set veth-cl netns client
    ip -n nat addr add 10.201.0.1/24 dev veth-c
    ip -n client addr add 10.201.0.2/24 dev veth-cl
    ip -n client link set lo up
    ip -n nat link set veth-c up
    ip -n client link set veth-cl up
    ip -n client route add default via 10.201.0.1

    ip netns exec nat sysctl -qw net.ipv4.ip_forward=1
    ip netns exec nat iptables -P FORWARD ACCEPT

    # Two ports on one WAN interface: the client reaches both addresses, which is all the mapping question needs.
    ip netns exec wan bun "$SERVER" 34780 >/dev/null 2>&1 &
    SERVER_PIDS+=("$!")
    ip netns exec wan bun "$SERVER" 34781 >/dev/null 2>&1 &
    SERVER_PIDS+=("$!")
    sleep 1
}

# `--random-fully` (nft) or `--random` (legacy): a per-flow source port, which is what a symmetric NAT looks like.
nat_mapping() {
    local mode="$1"
    ip netns exec nat iptables -t nat -F POSTROUTING
    case "$mode" in
        cone|port-restricted)
            ip netns exec nat iptables -t nat -A POSTROUTING -s "$CLIENT_SUBNET" -o veth-n -p udp -j MASQUERADE
            ;;
        symmetric)
            if ! ip netns exec nat iptables -t nat -A POSTROUTING -s "$CLIENT_SUBNET" -o veth-n -p udp -j MASQUERADE --random-fully 2>/dev/null; then
                ip netns exec nat iptables -t nat -A POSTROUTING -s "$CLIENT_SUBNET" -o veth-n -p udp -j MASQUERADE --random
            fi
            ;;
        *)
            echo "nat-e2e: unknown profile '$mode' (cone|port-restricted|symmetric|all)" >&2
            exit 2
            ;;
    esac
}

run_profile() {
    local profile="$1"
    setup_topology
    nat_mapping "$profile"

    local json
    json="$(ip netns exec client bun "$PROBE" "$STUN_A" "$STUN_B")"
    eval "$(J="$json" bun -e '
        const j = JSON.parse(process.env.J);
        console.log(`A_ADDR=${j.a.address} A_PORT=${j.a.port} B_PORT=${j.b.port}`);
    ')"

    echo "nat-e2e [$profile]: mapped ${A_ADDR} ports ${A_PORT}/${B_PORT}"

    # Both questions leave the same socket, so the address must always be the NAT's WAN address.
    if [ "$A_ADDR" != "10.200.0.2" ]; then
        echo "nat-e2e [$profile]: FAIL expected the NAT address 10.200.0.2, saw $A_ADDR" >&2
        exit 1
    fi

    case "$profile" in
        cone|port-restricted)
            if [ "$A_PORT" != "$B_PORT" ]; then
                echo "nat-e2e [$profile]: FAIL mapping is endpoint-dependent ($A_PORT vs $B_PORT)" >&2
                exit 1
            fi
            ;;
        symmetric)
            if [ "$A_PORT" = "$B_PORT" ]; then
                echo "nat-e2e [$profile]: FAIL two destinations shared one mapped port; this NAT is not symmetric here" >&2
                exit 1
            fi
            ;;
    esac
    echo "nat-e2e [$profile]: ok"
}

case "$PROFILE" in
    all)
        run_profile cone
        run_profile port-restricted
        run_profile symmetric
        ;;
    *)
        run_profile "$PROFILE"
        ;;
esac
