/** The MCP revision this server implements. */
export const MCP_PROTOCOL_VERSION = '2025-11-25'

/**
 * Versions a client may ask for. The handshake echoes a supported request and
 * otherwise answers with `MCP_PROTOCOL_VERSION`.
 */
export const SUPPORTED_PROTOCOL_VERSIONS: readonly string[] = [
    '2025-11-25',
    '2025-06-18',
    '2025-03-26',
    '2024-11-05',
]

export const MCP_SERVER_NAME = 'deployer-mcp'
export const MCP_SERVER_VERSION = '0.3.0'
