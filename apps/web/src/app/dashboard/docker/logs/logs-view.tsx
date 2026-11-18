'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
    LogConsole,
    parseLogSearchState,
    serialiseLogSearchState,
    type LogSearchState,
} from '@/components/console'
import { EmptyState } from '@/components/dashboard'
import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { PageError } from '@/components/dashboard/PageStates'
import { useDockerContainerList } from '@/domains/docker/hooks'
import { useDockerLiveRefetch } from '@/domains/docker/use-docker-live'
import { AuthDashboardDockerContainers } from '@/routes'

import { useDockerNode } from '../_components/docker-node-context'
import { shortId } from '../_utils/format'

import { LogsTarget } from './_components/logs-target'
import {
    useContainerLogSource,
    type ContainerLogTarget,
} from './_hooks/use-container-log-source'

/** Same input as `page.tsx`'s prefetch: one container read, hydrated on first paint. */
const CONTAINER_LIST_INPUT = { query: { limit: 100, offset: 0 } } as const

const URL_WRITE_DELAY_MS = 250

function toIso(value: string | null): string | null {
    if (value === null || value === '') return null
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null
}

function errorReason(error: unknown): string | undefined {
    return error instanceof Error && error.message !== ''
        ? error.message
        : undefined
}

/**
 * Engine logs — one console, one source.
 *
 * `?container=` picks the target (absent → a picker, never a silent fallback to
 * another container); `?q=`, `?levels=`, `?only=`, `?follow=`, `?wrap=` and
 * `?time=` are the console's view state, written back through the console's own
 * serialiser so a reload, Back or a shared link restores the exact view;
 * `?since=`/`?until=` seed the stream window for inbound links. Everything
 * visible is the wave-1 `LogConsole`: stripe + level word, highlight-first
 * search, bounded buffer with a disclosed cap, scoped copy.
 */
export function DockerLogsView() {
    const { nodeName } = useDockerNode()
    const searchParams = useSearchParams()
    const router = useRouter()
    const pathname = usePathname()

    const containerListQuery = useDockerContainerList(CONTAINER_LIST_INPUT)
    const { refetch } = containerListQuery
    const handleLiveUpdate = useCallback(() => {
        void refetch()
    }, [refetch])
    useDockerLiveRefetch({
        on: {
            container: [
                'create',
                'update',
                'destroy',
                'die',
                'start',
                'stop',
                'restart',
            ],
        },
        onData: handleLiveUpdate,
        debounceMs: 900,
    })

    const containers = useMemo<ContainerLogTarget[]>(
        () =>
            (containerListQuery.data?.data ?? [])
                .map((container) => ({
                    id: container.id,
                    name: container.name,
                    status: container.status,
                }))
                .sort((a, b) => a.name.localeCompare(b.name)),
        [containerListQuery.data]
    )
    const total = containerListQuery.data?.meta.total ?? containers.length

    const requestedId = searchParams.get('container') ?? ''
    const selected = useMemo<ContainerLogTarget | null>(() => {
        if (requestedId === '') return null
        return (
            containers.find((container) => container.id === requestedId) ?? {
                id: requestedId,
                name: shortId(requestedId, 12),
                status: 'unknown',
            }
        )
    }, [containers, requestedId])
    const targets = useMemo(
        () =>
            selected !== null &&
            !containers.some((container) => container.id === selected.id)
                ? [selected, ...containers]
                : containers,
        [containers, selected]
    )

    const since = toIso(searchParams.get('since'))
    const until = toIso(searchParams.get('until'))
    const source = useContainerLogSource(selected, nodeName, { since, until })

    // The URL is the owner; `draft` only keeps typing responsive until the
    // debounced write lands, and is dropped the moment the URL moves elsewhere
    // (Back, a shared link, a container switch).
    const urlState = useMemo(
        () => parseLogSearchState(searchParams),
        [searchParams]
    )
    const [draft, setDraft] = useState<{
        base: string
        state: LogSearchState
    } | null>(null)
    const base = searchParams.toString()
    const state = draft !== null && draft.base === base ? draft.state : urlState

    const pending = useRef<LogSearchState | null>(null)
    const timer = useRef<number | null>(null)

    const flush = useCallback(() => {
        if (timer.current !== null) {
            window.clearTimeout(timer.current)
            timer.current = null
        }
        const queued = pending.current
        pending.current = null
        if (queued === null) return null
        return serialiseLogSearchState(queued, window.location.search)
    }, [])

    const write = (next: LogSearchState) => {
        setDraft({ base, state: next })
        pending.current = next
        if (timer.current !== null) window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => {
            timer.current = null
            const query = flush()
            if (query === null) return
            router.replace(
                query === ''
                    ? window.location.pathname
                    : `${window.location.pathname}?${query}`,
                { scroll: false }
            )
        }, URL_WRITE_DELAY_MS)
    }

    useEffect(
        () => () => {
            if (timer.current !== null) window.clearTimeout(timer.current)
        },
        []
    )

    /** A target change is a navigation: Back walks the containers you read. */
    const selectContainer = (id: string) => {
        const params = new URLSearchParams(flush() ?? base)
        if (id === '') params.delete('container')
        else params.set('container', id)
        params.delete('since')
        params.delete('until')
        const query = params.toString()
        router.push(query === '' ? pathname : `${pathname}?${query}`, {
            scroll: false,
        })
    }

    const clearWindow = () => {
        const params = new URLSearchParams(base)
        params.delete('since')
        params.delete('until')
        const query = params.toString()
        router.replace(query === '' ? pathname : `${pathname}?${query}`, {
            scroll: false,
        })
    }

    if (containerListQuery.isPending) {
        return <DeferredLoading busy shape="detail" rows={2} />
    }

    if (containerListQuery.isError && containers.length === 0) {
        return (
            <PageError
                title={`Could not load containers on ${nodeName}`}
                details={errorReason(containerListQuery.error)}
                message="The log source picker reads the container list. Nothing is streaming until it answers."
                onRetry={() => {
                    void refetch()
                }}
            />
        )
    }

    if (containers.length === 0) {
        return (
            <EmptyState
                title={`No containers on ${nodeName}`}
                reason="Logs stream from one container at a time. Deploy a service or start a container and it will appear here."
                action={{
                    label: 'Open Containers',
                    href: AuthDashboardDockerContainers(),
                }}
            />
        )
    }

    return (
        <div className="space-y-3">
            {source.status === 'error' && source.error !== null ? (
                <p className="text-muted-foreground text-sm">
                    Stream disconnected: {source.error}
                </p>
            ) : null}

            <LogConsole
                source={source}
                state={state}
                onStateChange={write}
                label={
                    selected !== null
                        ? `${selected.name} on ${nodeName}`
                        : `container logs on ${nodeName}`
                }
                target={
                    <LogsTarget
                        targets={targets}
                        selectedId={selected?.id ?? ''}
                        total={total}
                        since={since}
                        until={until}
                        onSelect={selectContainer}
                        onClearWindow={clearWindow}
                    />
                }
                height="calc(100dvh - 21rem)"
                className="min-h-[24rem]"
            />
        </div>
    )
}
