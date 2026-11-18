/**
 * The two reads the Logs page shares: this service's deployments and its
 * containers. Filtering server-side keeps a busy workspace from pushing this
 * service out of a global window (the page then said "no deployment").
 */

const EQ = 'eq' as const

export function serviceDeploymentsInput(serviceId: string) {
    return {
        query: {
            limit: 100,
            offset: 0,
            filter: { serviceId: { operator: EQ, value: serviceId } },
        },
    }
}

export function serviceContainersInput(projectId: string, serviceId: string) {
    return {
        query: {
            limit: 300,
            offset: 0,
            filter: {
                projectId: { operator: EQ, value: projectId },
                serviceId: { operator: EQ, value: serviceId },
            },
        },
    }
}
