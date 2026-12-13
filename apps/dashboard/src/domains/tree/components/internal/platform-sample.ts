import {
    describeInternal,
    linksFor,
    PLATFORM_LINKS,
    roleOf,
    type InternalProcess,
    type InternalService,
} from '@/domains/topology/detect-match/internal'

/**
 * A made-up platform for when the engine reports none (a development setup without engine
 * access, for example). It uses the real service names and the real links from the platform's
 * compose definitions, so the map has its true shape; every figure is invented and the screen
 * labels it as a sample.
 */

const PORTS: Record<string, number> = {
    traefik: 80,
    'bff-v2': 3001,
    dashboard: 3100,
    'setup-v2': 3200,
    'svc-orchestrator': 3005,
    'svc-fleet': 3007,
    'svc-identity': 3008,
    'svc-project': 3009,
    'svc-runtime': 3010,
    'global-db': 5432,
    'services-redis': 6379,
    'node-agent': 3030,
    'drizzle-gateway': 4983,
}

function process(
    name: string,
    index: number,
    state: 'ok' | 'unhealthy' | 'exited'
): InternalProcess {
    return {
        id: `sample-${name}-${String(index)}`,
        containerName: `${name}-${String(index + 1)}`,
        status: state === 'exited' ? 'exited' : 'running',
        health: state === 'unhealthy' ? 'unhealthy' : 'healthy',
        image: `deployer/${name}:sample`,
        ports: [],
        cpuPercent:
            state === 'exited'
                ? null
                : 4 + ((name.length * 7 + index * 5) % 30),
        memoryPercent:
            state === 'exited'
                ? null
                : 10 + ((name.length * 11 + index * 3) % 40),
        restartCount: state === 'unhealthy' ? 3 : 0,
        startedAt: state === 'exited' ? null : '2026-11-26T08:00:00.000Z',
    }
}

export function sampleServices(): InternalService[] {
    const names = [
        ...new Set(PLATFORM_LINKS.flatMap((link) => [link.from, link.to])),
    ]
    const services = names.map((name): InternalService => {
        const layout: ('ok' | 'unhealthy' | 'exited')[] =
            name === 'svc-fleet'
                ? ['ok', 'unhealthy']
                : name === 'drizzle-gateway'
                  ? ['exited']
                  : name === 'svc-runtime'
                    ? ['ok', 'ok']
                    : ['ok']
        const processes = layout.map((state, index) =>
            process(name, index, state)
        )
        const port = PORTS[name]
        return {
            name,
            role: roleOf(name),
            description: describeInternal(name),
            processes,
            ports:
                port === undefined
                    ? []
                    : [
                          {
                              container: port,
                              published: null,
                              protocol: 'tcp',
                              raw: `${String(port)}/tcp`,
                          },
                      ],
            running: processes.filter((entry) => entry.status === 'running')
                .length,
            healthy: processes.filter(
                (entry) =>
                    entry.status === 'running' && entry.health !== 'unhealthy'
            ).length,
        }
    })
    return services.sort(
        (a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name)
    )
}

export const SAMPLE_LINKS = (services: readonly InternalService[]) =>
    linksFor(services)
