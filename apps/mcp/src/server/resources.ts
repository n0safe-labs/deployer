import { ResourceTemplate } from '@modelcontextprotocol/server'

import type { JsonValue } from '@deployer/agent-contracts'

import { GATEWAY_TOOLS } from './gateway-tools'

import type { AgentClient } from '../client/agent-client'
import type {
    McpServer,
    ReadResourceResult,
} from '@modelcontextprotocol/server'

type CapabilityArguments = Record<string, JsonValue>

const MIME_TYPE = 'application/json'

function jsonContents(uri: URL, value: unknown): ReadResourceResult {
    return {
        contents: [
            {
                uri: uri.href,
                mimeType: MIME_TYPE,
                text: JSON.stringify(value, null, 2),
            },
        ],
    }
}

function requireVariable(
    variables: Readonly<Record<string, string | string[] | undefined>>,
    key: string
): string {
    const raw = variables[key]
    const value = Array.isArray(raw) ? raw[0] : raw
    if (typeof value === 'string') {
        const trimmed = value.trim()
        if (trimmed.length > 0) return trimmed
    }
    throw new Error(`Resource variable ${key} is required.`)
}

async function invokeReadCapability(
    client: AgentClient,
    capabilityId: string,
    args: CapabilityArguments
): Promise<Record<string, JsonValue>> {
    const output = await client.capabilities.invoke({
        capabilityId,
        arguments: args,
    })
    if (output.status === 'completed') return output.result
    throw new Error(
        `Capability ${capabilityId} returned a plan instead of a result; review and approve it through deployer.invoke.`
    )
}

/**
 * Registers the read-only `deployer://` resources. Every resource reads through
 * the typed Agent client; a missing or unauthorized answer surfaces as an MCP
 * error rather than an invented empty snapshot.
 */
export function registerResources(
    server: McpServer,
    client: AgentClient
): void {
    server.registerResource(
        'projects',
        'deployer://projects',
        {
            title: 'Projects',
            description:
                'The projects the configured token can see, read through the projects.list Agent capability.',
            mimeType: MIME_TYPE,
        },
        async (uri) =>
            jsonContents(
                uri,
                await invokeReadCapability(client, 'projects.list', {})
            )
    )

    server.registerResource(
        'platform-health',
        'deployer://platform/health',
        {
            title: 'Platform health',
            description:
                'The platform readiness roll-up, read through the platform.health Agent capability.',
            mimeType: MIME_TYPE,
        },
        async (uri) =>
            jsonContents(
                uri,
                await invokeReadCapability(client, 'platform.health', {})
            )
    )

    server.registerResource(
        'pending-approvals',
        'deployer://approvals',
        {
            title: 'Pending approvals',
            description:
                'Entries waiting for an approval decision, read through the approvals.list Agent capability. Reading this resource never decides one.',
            mimeType: MIME_TYPE,
        },
        async (uri) =>
            jsonContents(
                uri,
                await invokeReadCapability(client, 'approvals.list', {})
            )
    )

    server.registerResource(
        'tool-catalog',
        'deployer://tools',
        {
            title: 'MCP tool catalog',
            description:
                'The gateway tools this server advertises, with their descriptions and annotations.',
            mimeType: MIME_TYPE,
        },
        (uri) => Promise.resolve(jsonContents(uri, GATEWAY_TOOLS))
    )

    server.registerResource(
        'project',
        new ResourceTemplate('deployer://projects/{projectId}', {
            list: undefined,
        }),
        {
            title: 'One project',
            description:
                'A project inspected across domain services, with its services, environments and recent deployments.',
            mimeType: MIME_TYPE,
        },
        async (uri, variables) => {
            const projectId = requireVariable(variables, 'projectId')
            const project = await client.workflows.inspectProject({
                projectId,
            })
            return jsonContents(uri, project)
        }
    )

    server.registerResource(
        'release',
        new ResourceTemplate('deployer://releases/{releaseId}', {
            list: undefined,
        }),
        {
            title: 'One release',
            description:
                'A deployment (release) by id, read through the deployments.get Agent capability.',
            mimeType: MIME_TYPE,
        },
        async (uri, variables) => {
            const releaseId = requireVariable(variables, 'releaseId')
            return jsonContents(
                uri,
                await invokeReadCapability(client, 'deployments.get', {
                    deploymentId: releaseId,
                })
            )
        }
    )

    server.registerResource(
        'release-set',
        new ResourceTemplate('deployer://release-sets/{releaseSetId}', {
            list: undefined,
        }),
        {
            title: 'One release set',
            description:
                'A release set by id, read through the releaseSets.get Agent capability.',
            mimeType: MIME_TYPE,
        },
        async (uri, variables) => {
            const releaseSetId = requireVariable(variables, 'releaseSetId')
            return jsonContents(
                uri,
                await invokeReadCapability(client, 'releaseSets.get', {
                    releaseSetId,
                })
            )
        }
    )

    server.registerResource(
        'database',
        new ResourceTemplate('deployer://databases/{databaseId}', {
            list: undefined,
        }),
        {
            title: 'One managed database',
            description:
                'A managed database by id, read through the databases.get Agent capability. The one-time connection string is never included.',
            mimeType: MIME_TYPE,
        },
        async (uri, variables) => {
            const databaseId = requireVariable(variables, 'databaseId')
            return jsonContents(
                uri,
                await invokeReadCapability(client, 'databases.get', {
                    databaseId,
                })
            )
        }
    )
}
