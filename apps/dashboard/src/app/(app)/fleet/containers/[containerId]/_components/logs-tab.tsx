'use client'

import { RefreshCw } from 'lucide-react'
import { useState } from 'react'

import {
    Button,
    LogViewer,
    Panel,
    ReadError,
    SearchInput,
} from '@deployer/ui/dashboard'

import { useFleetContainerLogs } from '@/domains/fleet/hooks'

import { formatLogTime } from '../../../../../../domains/fleet/log-time'

/** The container's logs, read on open and on Refresh; there is no log stream in this contract. */
export function LogsTab({
    containerId,
    name,
}: {
    containerId: string
    name: string
}) {
    const [query, setQuery] = useState('')
    const logs = useFleetContainerLogs(containerId, 500)
    const data = logs.data
    const unread = (logs.isError && !data) || data?.notChecked.includes('logs')

    return (
        <Panel
            title="Logs"
            meta={
                data && !unread
                    ? `${String(data.lines.length)} lines`
                    : undefined
            }
            actions={
                <>
                    <SearchInput
                        className="w-56"
                        aria-label="Search the logs"
                        placeholder="Search the logs"
                        value={query}
                        onValueChange={setQuery}
                        debounceMs={200}
                    />
                    <Button
                        size="sm"
                        variant="secondary"
                        loading={logs.isFetching}
                        onClick={() => void logs.refetch()}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                </>
            }
        >
            {unread ? (
                <ReadError
                    what="the container logs"
                    onRetry={() => void logs.refetch()}
                />
            ) : (
                <LogViewer
                    label={`Logs for ${name}`}
                    lines={(data?.lines ?? []).map((line) => ({
                        id: line.id,
                        text: line.text,
                        at: formatLogTime(line.at),
                        level: line.level,
                    }))}
                    query={query}
                    lineNumbers
                    height="28rem"
                    emptyLabel={
                        logs.isPending
                            ? 'Reading the logs'
                            : 'This container has written no logs.'
                    }
                    className="rounded-none border-0"
                />
            )}
        </Panel>
    )
}
