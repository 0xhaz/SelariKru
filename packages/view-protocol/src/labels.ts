/**
 * Worker execution: where the coding worker's sandbox runs. Model route: where its model calls go. A local worker may call a cloud model, so neither implies the other.
 */
export const EXECUTION_LABELS = { local: 'Local sandbox', cloud: 'Cloud sandbox', unknown: 'Execution unknown' } as const;
export const MODEL_ROUTE_LABELS = { device: 'Model on device', cloud: 'Model in cloud', unknown: 'Model route unknown', none: 'No model' } as const;
