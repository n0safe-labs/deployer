'use client'

import { useState } from 'react'

import { DATABASE_IMPORT_MAX_BYTES } from '@deployer/bff-contracts/modules/databases'
import type { ManagedDatabase } from '@deployer/contracts-entities'
import {
    Button,
    Checkbox,
    errorMessage,
    FileDrop,
    InlineAlert,
    Sheet,
    SheetContent,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import {
    useDatabaseImportProgress,
    useDatabaseImports,
    useImportDatabaseDump,
} from '@/domains/databases/hooks'
import {
    base64FromBytes,
    databaseImportAccept,
    databaseImportUnavailableReason,
    formatImportSize,
    importModeLabel,
    importStatus,
    validateDatabaseImportFile,
} from '@/domains/databases/models/import-model'

/**
 * Import a SQL dump (or a mongodump archive) into a running managed database.
 *
 * The sheet reads the file in the browser, enforces the same limits the runtime
 * enforces, and sends base64 over the existing oRPC JSON link. The runtime
 * accepts the dump as a job and returns the `running` ledger row; the sheet
 * follows that row on the execution stream (no polling) and re-reads the
 * ledger when it becomes terminal. A replacement is a second, explicit
 * acknowledgement.
 */
export function ImportDumpSheet({
    database,
    open,
    onOpenChange,
}: {
    database: Pick<ManagedDatabase, 'id' | 'name' | 'engine' | 'status'>
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const run = useImportDatabaseDump(database.id)
    const history = useDatabaseImports(database.id, open)
    const [file, setFile] = useState<File | null>(null)
    const [replace, setReplace] = useState(false)
    const [confirm, setConfirm] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    const [executionId, setExecutionId] = useState<string | null>(null)
    // A retry key for this chosen file: a resend after a network failure returns the
    // first ledger row instead of starting a second Docker load.
    const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null)
    // A running row from the ledger is followed too, so reopening the sheet
    // reattaches to an import this tab accepted earlier.
    const runningId =
        history.data?.data.find((row) => row.status === 'running')?.id ?? null
    const progress = useDatabaseImportProgress(
        database.id,
        executionId ?? runningId
    )

    const unavailable = databaseImportUnavailableReason(database)

    function close(): void {
        if (run.pending) return
        setFile(null)
        setReplace(false)
        setConfirm(false)
        setProblem(null)
        setExecutionId(null)
        setIdempotencyKey(null)
        run.reset()
        onOpenChange(false)
    }

    function choose(candidate: File): void {
        const check = validateDatabaseImportFile(
            { name: candidate.name, size: candidate.size },
            database.engine
        )
        if (!check.ok) {
            setFile(null)
            setProblem(check.problem)
            return
        }
        setFile(candidate)
        setIdempotencyKey(crypto.randomUUID())
        setProblem(null)
    }

    function submit(): void {
        if (unavailable !== null || file === null) return
        const check = validateDatabaseImportFile(
            { name: file.name, size: file.size },
            database.engine
        )
        if (!check.ok) {
            setProblem(check.problem)
            return
        }
        if (replace && !confirm) {
            setProblem(
                'Tick the confirmation before replacing the existing data.'
            )
            return
        }
        setProblem(null)
        void file.arrayBuffer().then(
            (buffer) => {
                run.mutate(
                    {
                        filename: file.name,
                        content: base64FromBytes(new Uint8Array(buffer)),
                        replace,
                        confirm,
                        ...(idempotencyKey === null ? {} : { idempotencyKey }),
                    },
                    {
                        onSuccess: (execution) => {
                            setExecutionId(execution.id)
                            setFile(null)
                            setIdempotencyKey(null)
                            setReplace(false)
                            setConfirm(false)
                        },
                    }
                )
            },
            (cause: unknown) => {
                setProblem(errorMessage(cause))
            }
        )
    }

    return (
        <Sheet
            open={open}
            onOpenChange={(next) => {
                if (!next) close()
            }}
        >
            <SheetContent
                title={`Import into ${database.name}`}
                description="The dump is loaded into the existing database. Nothing is dropped unless you explicitly choose a replacement."
                size="xl"
                footer={
                    <>
                        <Button
                            variant="secondary"
                            onClick={close}
                            disabled={run.pending}
                        >
                            Close
                        </Button>
                        <Button
                            variant={replace ? 'danger' : 'primary'}
                            loading={run.pending}
                            disabled={
                                unavailable !== null ||
                                file === null ||
                                (replace && !confirm)
                            }
                            onClick={submit}
                        >
                            {run.pending
                                ? 'Importing…'
                                : replace
                                  ? 'Replace database'
                                  : 'Import dump'}
                        </Button>
                    </>
                }
            >
                <div className="space-y-4">
                    {unavailable === null ? null : (
                        <InlineAlert
                            tone="warn"
                            title="This database cannot import a dump"
                        >
                            {unavailable}
                        </InlineAlert>
                    )}

                    {problem === null ? null : (
                        <InlineAlert
                            tone="warn"
                            title="That file cannot be used"
                        >
                            {problem}
                        </InlineAlert>
                    )}

                    {run.isError ? (
                        <InlineAlert
                            tone="danger"
                            title="The runtime did not apply the dump"
                        >
                            {errorMessage(run.error)}
                        </InlineAlert>
                    ) : null}

                    {progress.execution?.status === 'running' ? (
                        <InlineAlert tone="info" title="The import is running">
                            The runtime accepted the dump and is loading it in a
                            one-shot container. You can close this sheet; the
                            recent-imports list will show the result.
                        </InlineAlert>
                    ) : null}

                    {progress.execution?.status === 'failed' ? (
                        <InlineAlert tone="danger" title="The import failed">
                            {progress.execution.error ??
                                'The runtime recorded the import as failed without a reason.'}
                        </InlineAlert>
                    ) : null}

                    {progress.error === null ? null : (
                        <InlineAlert
                            tone="warn"
                            title="The import progress was lost"
                        >
                            {progress.error}
                        </InlineAlert>
                    )}

                    <FileDrop
                        accept={databaseImportAccept(database.engine)}
                        label="Choose a dump or drop it here"
                        hint={
                            database.engine === 'mongodb'
                                ? `A mongodump archive (.archive or .gz), up to ${formatImportSize(DATABASE_IMPORT_MAX_BYTES)}. The archive restores the namespaces it contains.`
                                : `A text SQL dump (.sql), up to ${formatImportSize(DATABASE_IMPORT_MAX_BYTES)}. The file is read in your browser and sent to the runtime; it is never stored.`
                        }
                        disabled={unavailable !== null || run.pending}
                        onFiles={(files) => {
                            const candidate = files[0]
                            if (candidate !== undefined) choose(candidate)
                        }}
                    />

                    {file === null ? null : (
                        <p className="text-sm" role="status">
                            Selected:{' '}
                            <span className="font-mono">{file.name}</span>{' '}
                            <span className="text-muted-foreground">
                                · {formatImportSize(file.size)}
                            </span>
                        </p>
                    )}

                    <div className="space-y-3 rounded-lg border p-4">
                        <Checkbox
                            checked={replace}
                            disabled={unavailable !== null || run.pending}
                            onCheckedChange={(checked) => {
                                setReplace(checked)
                                if (!checked) setConfirm(false)
                            }}
                            label="Replace the existing data first"
                            description={
                                database.engine === 'postgres'
                                    ? "Drops the database's existing objects before the dump is loaded. Without this, the dump is applied on top and Postgres runs it in one transaction, so a failure leaves nothing behind."
                                    : "Drops the database's existing objects before the dump is loaded. Without this, the dump is applied on top; MySQL/MariaDB DDL is not transactional, so an append that fails can leave the statements it already ran."
                            }
                        />
                        {replace ? (
                            <>
                                <InlineAlert
                                    tone="danger"
                                    title="This destroys the current data"
                                >
                                    The runtime drops the existing objects
                                    before importing. There is no automatic
                                    restore if the dump then fails.
                                </InlineAlert>
                                <Checkbox
                                    checked={confirm}
                                    disabled={run.pending}
                                    onCheckedChange={setConfirm}
                                    label={`I understand ${database.name} will be replaced`}
                                    description="This is the explicit confirmation the runtime requires for a replacement."
                                />
                            </>
                        ) : null}
                    </div>

                    <div className="space-y-2">
                        <h3 className="text-sm font-medium">Recent imports</h3>
                        {history.isPending ? (
                            <p
                                className="text-muted-foreground text-sm"
                                role="status"
                            >
                                Reading the import history…
                            </p>
                        ) : history.isError ? (
                            <p className="text-muted-foreground text-sm">
                                {errorMessage(history.error)}
                            </p>
                        ) : history.data.data.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                No import has been recorded for this database
                                yet.
                            </p>
                        ) : (
                            <ul className="space-y-2">
                                {history.data.data.map((execution) => (
                                    <li
                                        key={execution.id}
                                        className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
                                    >
                                        <StatusMark
                                            {...importStatus(execution.status)}
                                        />
                                        <span className="font-mono">
                                            {execution.filename}
                                        </span>
                                        <span className="text-muted-foreground">
                                            {formatImportSize(
                                                execution.sizeBytes
                                            )}{' '}
                                            · {importModeLabel(execution.mode)}
                                        </span>
                                        <span className="text-muted-foreground">
                                            <Time value={execution.startedAt} />
                                        </span>
                                        {execution.error === null ? null : (
                                            <span className="text-fault basis-full">
                                                {execution.error}
                                            </span>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>

                    <p className="text-muted-foreground text-xs">
                        The runtime runs the engine&apos;s own client in a
                        one-shot container on the database network, then removes
                        the container and its temp volume. The dump and the
                        password are never logged.
                    </p>
                </div>
            </SheetContent>
        </Sheet>
    )
}
