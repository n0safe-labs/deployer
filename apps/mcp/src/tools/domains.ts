import { BffError, describeBffError } from '../lib/errors'

import { encodeSegment, resolvedProjectId } from './args'
import {
    asRecord,
    numberOr,
    optionalArray,
    requireArray,
    requireRecord,
    stringOrNull,
} from './shapes'
import { ToolExecutionError, type ToolDefinition } from './types'

const PROJECT_PAGE_LIMIT = 100
const DETAIL_WAVE = 4

type ProjectRef = {
    readonly id: string
    readonly name: string | null
}

type NotCheckedProject = {
    readonly projectId: string
    readonly projectName: string | null
    readonly reason: string
}

/**
 * Project domains are read through the project detail, because the BFF has no
 * standalone domains route: `GET /projects/{projectId}` returns the project's
 * domains (and names the section when it could not be read). Unscoped, this
 * tool walks the visible projects in bounded waves and reports the ones it could
 * not read instead of returning a misleading empty list.
 */
export const domainsListTool: ToolDefinition = {
    name: 'domains.list',
    title: 'List domains',
    description:
        'List project domains, optionally scoped to one project. Uses DEPLOYER_PROJECT_ID when projectId is omitted; otherwise reads every visible project in bounded waves.',
    inputSchema: {
        type: 'object',
        properties: {
            projectId: {
                type: 'string',
                description:
                    'Project id to scope to. Defaults to DEPLOYER_PROJECT_ID when set.',
                minLength: 1,
                maxLength: 128,
            },
        },
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
    },
    async handler(args, { bff, config }) {
        const projectId = resolvedProjectId(args, config.projectId)
        if (projectId !== undefined) {
            const detail = await readProjectDetail(bff, projectId)
            return {
                domains: domainsOf(detail, projectId, null),
                projectsRead: 1,
                truncated: false,
                notChecked: [],
                sectionsNotChecked: optionalArray(detail.notChecked),
            }
        }

        const list = requireRecord(
            await bff.getJson('/projects', {
                limit: PROJECT_PAGE_LIMIT,
                offset: 0,
            }),
            'project list'
        )
        const items = requireArray(list.items, 'project list')
        const total = numberOr(list.total, items.length)
        const projects = items
            .map((item): ProjectRef | null => {
                const record = asRecord(item)
                const id = stringOrNull(record?.id)
                if (id === null) return null
                return { id, name: stringOrNull(record?.name) }
            })
            .filter((item): item is ProjectRef => item !== null)

        const domains: unknown[] = []
        const notChecked: NotCheckedProject[] = []
        for (let index = 0; index < projects.length; index += DETAIL_WAVE) {
            const wave = projects.slice(index, index + DETAIL_WAVE)
            await Promise.all(
                wave.map(async (project) => {
                    try {
                        const detail = await readProjectDetail(bff, project.id)
                        domains.push(
                            ...domainsOf(detail, project.id, project.name)
                        )
                    } catch (error) {
                        notChecked.push({
                            projectId: project.id,
                            projectName: project.name,
                            reason:
                                error instanceof BffError
                                    ? describeBffError(error)
                                    : 'Could not read the project domains.',
                        })
                    }
                })
            )
        }

        if (projects.length > 0 && notChecked.length === projects.length) {
            throw new ToolExecutionError(
                'Could not read any project domains: every project detail request failed.'
            )
        }

        return {
            domains,
            projectsRead: projects.length,
            truncated: total > PROJECT_PAGE_LIMIT,
            notChecked,
            sectionsNotChecked: [],
        }
    },
}

type BffClientLike = Parameters<ToolDefinition['handler']>[1]['bff']

async function readProjectDetail(
    bff: BffClientLike,
    projectId: string
): Promise<Record<string, unknown>> {
    return requireRecord(
        await bff.getJson(`/projects/${encodeSegment(projectId)}`),
        'project detail'
    )
}

function domainsOf(
    detail: Record<string, unknown>,
    projectId: string,
    projectName: string | null
): readonly unknown[] {
    return requireArray(detail.domains, 'project domains').map((domain) => {
        const record = asRecord(domain)
        return record === null ? domain : { ...record, projectId, projectName }
    })
}
