import { ulid } from 'ulid';

/** New stable, sortable text id. */
export const newId = (): string => ulid();
