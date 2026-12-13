import type { PlannedComponent, SplitPlan } from '../compose/compose'
import type { ServiceTopology } from '../core/types'

/**
 * The plan that turns a composite service back into one service per component, in the same
 * `SplitPlan` shape the import wizard uses, so `applySplitPlan` creates them. Ports keep the
 * exposure they have now. Bindings are not carried over: a binding names ONE service, and which
 * of the new ones it belongs to is the operator's call.
 */
export function planFromService(service: ServiceTopology): SplitPlan {
    const used = new Set<string>()
    const services = service.components.map((component) => {
        const processes = service.processes.filter(
            (process) => process.componentId === component.id
        )
        const processIds = new Set(processes.map((process) => process.id))
        const base = component.composeService ?? component.name
        let name = base
        for (let n = 2; used.has(name); n += 1) name = `${base}-${String(n)}`
        used.add(name)
        const planned: PlannedComponent = {
            name,
            primitive: component.primitive,
            image: component.image,
            build: null,
            dockerfile: null,
            command: processes[0]?.command ?? null,
            replicas: component.placement.replicas,
            ports: service.ports
                .filter((port) => processIds.has(port.processId))
                .map((port) => ({
                    number: port.number,
                    name: port.name,
                    protocol: port.protocol,
                    exposure: port.exposure,
                    publishedAs: port.publishedAs,
                    why: 'Kept as it is on the combined service.',
                })),
            composeService: component.composeService ?? name,
            stateful: component.placement.mode === 'stateful',
            volumes: (component.runner?.volumes ?? []).map((volume) => ({
                source: '',
                target: volume.mountPath,
                named: volume.persistent,
                readOnly: false,
            })),
            environment: {},
            healthcheck:
                component.runner?.health.type === 'exec'
                    ? {
                          test: `CMD-SHELL ${component.runner.health.command}`,
                          intervalSeconds:
                              component.runner.health.intervalSeconds,
                          timeoutSeconds:
                              component.runner.health.timeoutSeconds,
                          retries: component.runner.health.failureThreshold,
                          startPeriodSeconds:
                              component.runner.health.startPeriodSeconds,
                          disabled: false,
                      }
                    : null,
        }
        return { name, components: [planned] }
    })
    return { services, bindings: [], warnings: [] }
}
