/**
 * How much of each list one page reads.
 *
 * Both lists are inventories: `docker.volumes.list` caps at 100 and
 * `docker.networks.list` at 500, and the read is the whole list, because the
 * server-side `name` filter is a no-op (`getFilterEntry` reads `filter.key`
 * rather than the field it is asked for, so searching through the contract
 * silently returns every row). Reading the inventory once and filtering it here
 * is the only shape where the search box narrows what the operator can see.
 *
 * The count line discloses the cap when `meta.total` exceeds these numbers.
 */
export const VOLUME_READ_LIMIT = 100
export const NETWORK_READ_LIMIT = 500
