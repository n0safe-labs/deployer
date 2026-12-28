/**
 * WHO OWNS THE LOCAL (SQLite) TABLES.
 *
 * ── WHY THIS IS NOT A PER-SERVICE SPLIT ────────────────────────────────────
 * The local database is NODE state, not domain data: the node identity, the
 * persisted database URL, the mesh/cluster membership and the setup/upgrade
 * journals. Every tier app on the node must read the SAME `node_config` row; a
 * per-service copy is the split-brain that made a service unable to find its own
 * session. Splitting it per service would therefore be a regression, not a
 * boundary.
 *
 * The per-service ownership rule applies to the GLOBAL Postgres domain tables.
 * This registry exists so a LOCAL table cannot quietly acquire a service owner:
 * a service-owned local table is a new fact and must be designed (own file,
 * own migrations), not inferred.
 */
export type LocalTableOwner = 'node'

/**
 * Every local SQLite table, and the one owner: the node.
 *
 * Keys are the SQL table names, because that is what appears in a migration,
 * a query plan and an error message.
 */
export const LOCAL_TABLE_OWNERSHIP: Readonly<Record<string, LocalTableOwner>> = {
    node_config: 'node',
    node_mesh_config: 'node',
    cluster_node: 'node',
    cluster_nodes: 'node',
    cluster_master_history: 'node',
    platform_settings: 'node',
    setup_run: 'node',
    setup_run_step: 'node',
    setup_run_operation: 'node',
    upgrade_run: 'node',
    deployed_release: 'node',
}
