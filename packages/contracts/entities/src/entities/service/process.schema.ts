import z from 'zod/v4'

/**
 * PROJ-048: a service may run MORE THAN ONE process from the same build
 * (Procfile / Kamal roles / Render workers). Each process names a role, an
 * optional command override and its own replicas/resources; exactly one
 * `web` process is the PRIMARY (the one routed to and health-checked).
 *
 * A service with no `processes` keeps the single implicit process it always
 * had, so this is additive and every stored service stays valid.
 */
export const SERVICE_PROCESS_ROLES = ['web', 'worker'] as const

export const serviceProcessRoleSchema = z.enum(SERVICE_PROCESS_ROLES)

export type ServiceProcessRole = z.infer<typeof serviceProcessRoleSchema>

export const serviceProcessSchema = z
    .object({
        /** Unique within the service; the Procfile process type. */
        name: z
            .string()
            .regex(
                /^[a-z][a-z0-9_-]*$/,
                'Process names are lowercase letters, digits, "-" and "_", starting with a letter'
            ),
        role: serviceProcessRoleSchema,
        /** Overrides the runner's start command for this process only. */
        command: z.string().min(1).optional(),
        /**
         * Extra environment for THIS process. A duplicate key overrides the
         * service map for this process only, so a worker can receive a queue
         * name or a role flag without changing what web sees.
         */
        environmentVariables: z.record(z.string(), z.string()).optional(),
        /**
         * A Docker healthcheck for this process (workers included). The primary
         * web process keeps the service-level probe when it declares none.
         */
        healthCheck: z
            .object({
                command: z.string().min(1),
                intervalSeconds: z.int().positive().optional(),
                timeoutSeconds: z.int().positive().optional(),
                retries: z.int().nonnegative().optional(),
                startPeriodSeconds: z.int().nonnegative().optional(),
            })
            .strict()
            .optional(),
        replicas: z.int().positive().default(1),
        resourceLimits: z
            .object({
                memory: z.string().min(1).optional(),
                cpu: z.string().min(1).optional(),
            })
            .strict()
            .optional(),
    })
    .strict()

export const serviceProcessesSchema = z.array(serviceProcessSchema)

export type ServiceProcess = z.infer<typeof serviceProcessSchema>

/**
 * An EXTRA published port (Dokploy "ports"). `port` on the service stays the
 * primary container port; these add container ports and, optionally, a host
 * port mapping. Protocol defaults to tcp.
 */
export const servicePortMappingSchema = z
    .object({
        /** Unique within the service, when named. */
        name: z.string().min(1).optional(),
        containerPort: z.int().positive().max(65535),
        hostPort: z.int().positive().max(65535).optional(),
        protocol: z.enum(['tcp', 'udp']).default('tcp'),
    })
    .strict()

export const servicePortMappingsSchema = z.array(servicePortMappingSchema)

export type ServicePortMapping = z.infer<typeof servicePortMappingSchema>

export type ServiceTopologyIssue = {
    field: 'processes' | 'portMappings'
    message: string
}

/**
 * Cross-entry validation the zod shapes cannot express: names are unique, a
 * port is published once per protocol, and a declared process list has EXACTLY
 * one primary (`web`) process. Shared by the contract refinement and the
 * svc-project write path so both reject the same input.
 */
export function serviceTopologyIssues(input: {
    processes?: readonly ServiceProcess[] | null
    portMappings?: readonly ServicePortMapping[] | null
}): ServiceTopologyIssue[] {
    const issues: ServiceTopologyIssue[] = []

    const processes = input.processes ?? []
    const processNames = new Set<string>()
    for (const process of processes) {
        if (processNames.has(process.name)) {
            issues.push({
                field: 'processes',
                message: `process name '${process.name}' is used twice`,
            })
        }
        processNames.add(process.name)
    }
    const primaries = processes.filter(
        (process) => process.role === 'web'
    ).length
    if (processes.length > 0 && primaries !== 1) {
        issues.push({
            field: 'processes',
            message: `exactly one 'web' (primary) process is required when processes are declared; found ${String(primaries)}`,
        })
    }

    const portMappings = input.portMappings ?? []
    const mappingNames = new Set<string>()
    const containerPorts = new Set<string>()
    const hostPorts = new Set<string>()
    for (const mapping of portMappings) {
        if (mapping.name) {
            if (mappingNames.has(mapping.name)) {
                issues.push({
                    field: 'portMappings',
                    message: `port name '${mapping.name}' is used twice`,
                })
            }
            mappingNames.add(mapping.name)
        }
        const containerKey = `${mapping.protocol}/${String(mapping.containerPort)}`
        if (containerPorts.has(containerKey)) {
            issues.push({
                field: 'portMappings',
                message: `container port ${String(mapping.containerPort)}/${mapping.protocol} is mapped twice`,
            })
        }
        containerPorts.add(containerKey)
        if (mapping.hostPort !== undefined) {
            const hostKey = `${mapping.protocol}/${String(mapping.hostPort)}`
            if (hostPorts.has(hostKey)) {
                issues.push({
                    field: 'portMappings',
                    message: `host port ${String(mapping.hostPort)}/${mapping.protocol} is mapped twice`,
                })
            }
            hostPorts.add(hostKey)
        }
    }

    return issues
}
