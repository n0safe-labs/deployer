import { createObservableQueryUtils } from '@deployer/orpc-utils/observable/tanstack-query'

import { orpcClient } from '../orpc'

/**
 * The query helpers with the observable-query methods attached.
 *
 * Kept out of `orpc` on purpose: only a live screen subscribes, so a page that reads a
 * durable snapshot does not pull the stream helper into its bundle.
 *
 * `experimental_liveObservableOptions` subscribes one SSE/observable output and keeps the
 * latest event; `experimental_streamedObservableOptions` accumulates a stream and reconnects
 * through TanStack's own retry when the connection drops. Both replace `refetchInterval`:
 * the server pushes, the tab holds one connection, and no timer reads in the background.
 * Building from the same client as `orpc` keeps the query keys and cache entries aligned.
 */
export const liveOrpc = createObservableQueryUtils(orpcClient)
