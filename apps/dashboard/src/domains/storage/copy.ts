/** Visible copy for the H08 object browser and measure-sweep history (kept out of JSX literals). */
export const storageCopy = {
    tabs: {
        objects: 'Objects',
        sweeps: 'Measure sweeps',
    },
    objectBrowser: {
        title: 'Objects',
        description:
            'Browse the bucket one page at a time with prefix and delimiter pagination. Every list, stat, download and upload is a real backend call through the runtime; a provider failure is shown as a failure, never as an empty bucket.',
        prefixLabel: 'Prefix',
        prefixHint:
            'Relative to the bucket prefix. Empty means the bucket root; folders end with a slash.',
        prefixPlaceholder: 'reports/2026/',
        applyPrefix: 'Open prefix',
        root: 'Bucket root',
        reload: 'Reload',
        nextPage: 'Next page',
        firstPage: 'First page',
        folders: 'Folders',
        objects: 'Objects',
        empty: 'No objects under this prefix.',
        emptyHint:
            'This is a real empty listing from the object store. Choose another prefix or upload an object.',
        columns: {
            key: 'Object',
            size: 'Size',
            etag: 'ETag',
            actions: 'Actions',
        },
        actions: {
            stat: 'Metadata',
            download: 'Download',
            presignGet: 'Sign download',
            delete: 'Delete…',
        },
        metadataTitle: 'Object metadata',
        metadataHint:
            'The runtime faces the bucket with the bucket credential and returns metadata only; the credential is never returned.',
        selectHint: 'Select an object row to read its metadata.',
        readError: 'Could not read objects',
        unavailableTitle: 'Object storage is not configured',
        unavailableBody:
            'Set OBJECT_STORAGE_ENDPOINT, OBJECT_STORAGE_ACCESS_KEY_ID and OBJECT_STORAGE_SECRET_ACCESS_KEY on the runtime, or manage the bucket out of band.',
        forbiddenTitle: 'This account cannot read this bucket',
        forbiddenBody:
            'Ask a project owner or maintainer for access, or use an operator account for platform buckets.',
        listErrorTitle: 'Could not list objects',
        uploadTitle: 'Upload object',
        uploadDescription:
            'Inline uploads are bounded; larger objects use a presigned PUT URL. The runtime rejects oversized or malformed bodies.',
        uploadKeyLabel: 'Object key',
        uploadKeyHint:
            'Relative to the bucket prefix. No leading slash or .. segment.',
        uploadKeyPlaceholder: 'uploads/report.txt',
        uploadFileLabel: 'File',
        uploadFileHint: (maxBytes: string) =>
            `Files up to ${maxBytes} bytes can be uploaded inline; larger files need a presigned PUT URL.`,
        uploadContentTypeLabel: 'Content type',
        uploadContentTypePlaceholder: 'text/plain',
        uploadSubmit: 'Upload object',
        uploadDone: (key: string) => `Uploaded ${key}`,
        uploadTooLarge: (maxBytes: string) =>
            `The selected file is larger than the ${maxBytes} byte inline upload limit. Use a presigned upload URL instead.`,
        uploadNoFile:
            'Choose a file to upload, or use a presigned PUT URL for a larger object.',
        uploadReadError: 'The selected file could not be read as base64.',
        downloadTitle: 'Download object',
        downloadDescription:
            'Inline downloads are bounded; larger objects use a presigned GET URL. The screen shows the recorded bytes and never fabricates a body.',
        downloadSubmit: 'Download inline',
        downloadDone: (key: string, bytes: string) =>
            `Downloaded ${key} (${bytes} bytes)`,
        downloadTooLarge: (maxBytes: string) =>
            `This object is above the ${maxBytes} byte inline download limit. Use a presigned download URL instead.`,
        downloadResultTitle: 'Downloaded object',
        presignTitle: 'Signed links',
        presignDescription:
            'The runtime signs a capability URL against the configured object-storage endpoint. It is shown once and never stored by this screen.',
        presignExpiryLabel: 'Expires in seconds',
        presignGet: 'Sign download URL',
        presignPut: 'Sign upload URL',
        presignWarning:
            'A presigned URL is a capability: anyone holding it can use it until it expires. Treat it like a password.',
        presignedUrlLabel: 'Signed URL',
        copySignedUrl: 'signed URL',
        methodLabel: 'Method',
        expiresLabel: 'Expires',
        deleteTitle: 'Delete object',
        deleteDescription:
            'Deletion is a real backend delete with explicit confirmation. Supply the ETag you saw to refuse deleting an object that changed since it was read.',
        deleteConfirmLabel:
            'I understand this permanently deletes the selected object',
        deleteEtagLabel: 'Expected ETag (optional guard)',
        deleteEtagHint:
            'Leave empty to delete the current version; fill from the metadata to guard against a concurrent change.',
        deleteSubmit: 'Delete object',
        deleteDone: (key: string) => `Deleted ${key}`,
        uploadResultTitle: 'Uploaded object',
        notReported: 'Not reported',
    },
    usage: {
        neverMeasured: 'Not measured yet',
        lowerBound:
            'The latest measurement stopped at the listing cap; totals are a lower bound.',
        truncatedSample: 'Lower bound',
    },
    measureRuns: {
        title: 'Measure sweeps',
        description:
            'Every measure-all sweep is persisted with its lease, outcome and per-bucket failures. A live lease refuses a second sweep; an expired lease can be taken over.',
        runNow: 'Measure all buckets',
        refresh: 'Refresh',
        readError: 'Could not read measure sweeps',
        forbiddenTitle: 'Sweep history is operator-only',
        forbiddenBody:
            'The measure-all ledger is global across projects. Use a platform operator account to read runs and failures.',
        activeLeaseTitle: 'A sweep is running',
        activeLeaseBody: (owner: string, expiresAt: string) =>
            `Lease ${owner} expires at ${expiresAt}. A second sweep is refused with a conflict until then.`,
        latestTitle: 'Latest run',
        latestEmpty: 'No measure-all sweep has run yet.',
        failuresTitle: 'Recorded failures',
        failuresEmpty: 'The latest run recorded no per-bucket failures.',
        columns: {
            status: 'Status',
            trigger: 'Trigger',
            started: 'Started',
            finished: 'Finished',
            measured: 'Measured',
            failed: 'Failed',
            error: 'Error',
        },
        trigger: {
            manual: 'Manual',
            scheduled: 'Scheduled',
        },
        inProgress: 'In progress',
        runDone: (status: string, measured: string, failed: string) =>
            `Sweep finished: ${status}, ${measured} measured, ${failed} failed`,
        conflictTitle: 'A sweep is already running',
        errorColumnEmpty: 'None',
        notReported: 'Not reported',
    },
} as const
