import { monotonicFactory } from 'ulid';

const ulid = monotonicFactory();

/** New stable, sortable text id. Monotonic, so ids made in the same millisecond still sort in creation order. */
export const newId = (): string => ulid();
