'use client'


import {
    AuthDashboardDocker,
    AuthDashboardDockerActivity,
    AuthDashboardDockerContainers,
    AuthDashboardDockerImages,
    AuthDashboardDockerLogs,
    AuthDashboardDockerStorage,
} from '@/routes'

import { useUrlPathname } from '@/components/dashboard/use-url-pathname'

import { DockerPageHeader } from './docker-page-header'

interface HeaderCopy {
    href: string
    title: string
    description: string
}

// Most specific first; the overview is matched exactly.
const HEADERS: readonly HeaderCopy[] = [
    {
        href: AuthDashboardDockerContainers(),
        title: 'Containers',
        description:
            "Every container on this node's Docker engine, running or stopped. Start, stop, inspect and open a shell. Application deployments live in Projects, swarm services in Cluster.",
    },
    {
        href: AuthDashboardDockerLogs(),
        title: 'Container logs',
        description:
            'Live and recent output of containers on this node. Follow a stream, search it, and download what you see.',
    },
    {
        href: AuthDashboardDockerImages(),
        title: 'Images',
        description:
            "Images stored on this node's engine. Removing an image frees disk space but containers using it keep running until recreated.",
    },
    {
        href: AuthDashboardDockerStorage(),
        title: 'Storage',
        description:
            'Docker networks and the containers attached to them, and the persistent volumes on this node. Mesh (WireGuard) networking is under Network; removing a volume deletes the data it holds.',
    },
    {
        href: AuthDashboardDockerActivity(),
        title: 'Activity',
        description:
            'Live feed of what the Docker engine on this node is doing: containers starting, dying, images pulled, networks created.',
    },
]

const OVERVIEW: Omit<HeaderCopy, 'href'> = {
    title: 'Docker engine',
    description:
        "Containers, images, networks and volumes on this node's Docker engine. This is the engine-level view: swarm services are in Cluster and application deployments are in Projects.",
}

const OVERVIEW_HREF = AuthDashboardDocker()

export function DockerSectionHeader() {
    const pathname = useUrlPathname()
    // The landing owns its own header (static `h1`, real actions); rendering one
    // here as well would put two `h1`s on the page.
    if (pathname === OVERVIEW_HREF) return null
    const match = HEADERS.find(
        (h) => pathname === h.href || pathname.startsWith(`${h.href}/`)
    )
    const copy = match ?? OVERVIEW
    return (
        <DockerPageHeader title={copy.title} description={copy.description} />
    )
}
