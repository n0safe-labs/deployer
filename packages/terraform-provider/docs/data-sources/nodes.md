---
page_title: "deployer_nodes Data Source"
description: |-
  Deployer fleet nodes.
---

# deployer_nodes

Without `node_id`, reads `GET /fleet/overview`. With `node_id`, reads the node
detail endpoint and returns the one node.

## Example

```hcl
data "deployer_nodes" "all" {}

output "workers" {
  value = [for node in data.deployer_nodes.all.nodes : node.name if node.role == "worker"]
}
```

## Schema

### Optional

- `node_id` (String)

### Read-Only

- `nodes` (List of Object) with:
  - `id`, `swarm_node_id`, `name`, `hostname`, `server_url`
  - `presence`, `scheduling`, `role`, `is_master`, `is_ingress`,
    `platform_role`, `labels`, `revoked`, `engine_state`, `last_seen_at`,
    `agent_version`
  - `cpu_usage`, `memory_usage`, `running_containers`
  - `ceiling_cpu_millicores`, `ceiling_memory_mb`,
    `committed_cpu_millicores`, `committed_memory_mb`, `committed_services`
