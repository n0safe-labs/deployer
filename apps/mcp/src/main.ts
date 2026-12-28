#!/usr/bin/env bun
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'

import { McpConfigError, readMcpConfig, type McpConfig } from './config/config'
import { createMcpServer } from './server/server'

/**
 * stdio is the protocol: stdout carries MCP messages and nothing else, and
 * every human-facing message goes to stderr. A missing token or a bad URL is
 * reported before connecting; other startup failures stay generic so a
 * credential or stack trace can never reach the terminal.
 */
async function main(): Promise<void> {
    let config: McpConfig
    try {
        config = readMcpConfig()
    } catch (error) {
        const message =
            error instanceof McpConfigError
                ? error.message
                : 'invalid configuration.'
        process.stderr.write(`deployer-mcp: ${message}\n`)
        process.exitCode = 1
        return
    }

    try {
        const server = await createMcpServer({ config })
        const transport = new StdioServerTransport()
        await server.connect(transport)
    } catch {
        process.stderr.write('deployer-mcp: failed to start.\n')
        process.exitCode = 1
    }
}

main().catch(() => {
    process.stderr.write('deployer-mcp: failed to start.\n')
    process.exitCode = 1
})
