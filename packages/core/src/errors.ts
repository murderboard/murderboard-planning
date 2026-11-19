/** Input was invalid (maps to HTTP 400). */
export class ValidationError extends Error {
  override name = 'ValidationError';
}

/** Something referenced does not exist (maps to HTTP 404). */
export class NotFoundError extends Error {
  override name = 'NotFoundError';
}

/**
 * The change touches a beat the reader has already seen (status "published").
 * Retry with `confirmPublished: true` to go ahead (maps to HTTP 409).
 */
export class ConfirmationRequiredError extends Error {
  override name = 'ConfirmationRequiredError';
}

export function assertOneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  label: string,
): asserts value is T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new ValidationError(`"${label}" must be one of: ${allowed.join(', ')}.`);
  }
}

export function requireText(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ValidationError(`"${label}" is required.`);
  }
  return value.trim();
}
