#!/usr/bin/env bun
import { createInterface } from 'node:readline'

import { McpConfigError, readMcpConfig } from './config/config'
import { McpServer } from './server/server'

/**
 * stdio is the protocol: stdout carries JSON-RPC lines and nothing else, and
 * every human-facing message goes to stderr. A missing token or a bad URL is
 * reported here, before the first request, instead of surfacing as a confusing
 * tool failure later.
 */
function main(): void {
    let server: McpServer
    try {
        server = new McpServer({ config: readMcpConfig() })
    } catch (error) {
        const message =
            error instanceof McpConfigError
                ? error.message
                : 'could not start: invalid configuration.'
        process.stderr.write(`deployer-mcp: ${message}\n`)
        process.exitCode = 1
        return
    }

    // A client that closes the pipe must not turn a late write into an uncaught EPIPE.
    process.stdout.on('error', () => {
        process.exitCode = 0
    })

    const input = createInterface({
        input: process.stdin,
        crlfDelay: Infinity,
        terminal: false,
    })

    let queue = Promise.resolve()
    input.on('line', (line) => {
        queue = queue.then(async () => {
            const response = await server.handleLine(line)
            if (response !== null) {
                process.stdout.write(`${response}\n`)
            }
        })
        queue = queue.catch(() => {
            process.stderr.write('deployer-mcp: failed to handle a message.\n')
        })
    })
}

main()
