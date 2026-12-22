/**
 * Visible copy for the persisted OTLP trace explorer. Kept in a `.ts` module so
 * the TSX contains expressions only and all wording stays here.
 */
export const tracesCopy = {
    panelTitle: 'Traces',
    panelDescription:
        'Search persisted native OTLP spans sent by workloads to /observability/otlp/v1/traces.',
    storeAvailable: 'Persisted OTLP store available',
    storeUnavailable: 'Persisted OTLP store unavailable',
    storeUnknown: 'Trace store status not checked',
    checkedAt: (value: string) => `Checked ${value}`,
    refresh: 'Refresh',
    searchTitle: 'Search traces',
    serviceFilterLabel: 'Service name',
    serviceFilterPlaceholder: 'checkout-api',
    attributeKeyFilterLabel: 'Attribute key',
    attributeKeyFilterPlaceholder: 'http.method',
    attributeValueFilterLabel: 'Attribute value',
    attributeValueFilterPlaceholder: 'GET',
    traceIdFilterLabel: 'Trace id',
    traceIdFilterPlaceholder: '32 hexadecimal characters',
    clearFilters: 'Clear',
    loading: 'Loading traces…',
    listEmptyTitle: 'No traces found',
    listEmptyHint:
        'The persisted store answered, but no trace matched the filters in this window.',
    storeUnavailableTitle: 'Trace store unavailable',
    storeUnavailableHint: (error: string) =>
        `The persisted trace store could not be read: ${error}. This is not an empty result.`,
    listErrorTitle: 'Could not read traces',
    listErrorHint:
        'The trace list request failed. Retry, and check the API if it keeps failing.',
    searchResultMeta: (count: number, truncated: boolean) =>
        truncated
            ? `${String(count)} traces (more may match)`
            : `${String(count)} traces`,
    traceRowMeta: (spans: number, errors: number) =>
        `${String(spans)} spans · ${String(errors)} errors`,
    detailTitle: 'Trace detail',
    detailSelectTraceTitle: 'Choose a trace',
    detailSelectTraceHint:
        'Select a trace from the list to read its spans and attributes.',
    detailNotFoundTitle: 'No spans for this trace',
    detailNotFoundHint:
        'The persisted store answered, but this trace has no stored spans in this organization.',
    detailErrorTitle: 'Could not read trace detail',
    detailErrorHint:
        'The trace detail request failed. This is not the same as an empty trace.',
    detailStoreUnavailableHint: (error: string) =>
        `The persisted trace store could not be read: ${error}. This is not an empty trace.`,
    waterfallTitle: 'Waterfall',
    waterfallMeta: (spans: number, duration: string) =>
        `${String(spans)} spans · ${duration}`,
    servicesLine: (services: readonly string[]) => services.join(', '),
    attributesTitle: 'Span attributes',
    attributesEmpty: 'This span has no attributes.',
    attributesFilterLabel: 'Filter attributes',
    attributesFilterPlaceholder: 'key or value',
    readWhat: 'persisted traces',
    spanStatus: {
        ok: 'Ok',
        error: 'Error',
        unset: 'Unset',
    },
    spanKind: {
        internal: 'Internal',
        server: 'Server',
        client: 'Client',
        producer: 'Producer',
        consumer: 'Consumer',
        unknown: 'Unknown',
    },
    errorFallback: 'unavailable',
} as const
