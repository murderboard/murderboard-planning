import { ApiError } from './api';

/**
 * Run a change; if the API says a published beat is involved, ask the author and retry once with confirmation.
 * Returns undefined when the author declines.
 */
export async function withConfirm<T>(run: (confirmPublished: boolean) => Promise<T>): Promise<T | undefined> {
  try {
    return await run(false);
  } catch (err) {
    if (err instanceof ApiError && err.needsConfirmation) {
      if (window.confirm(`${err.message}\n\nContinue anyway?`)) return run(true);
      return undefined;
    }
    throw err;
  }
}
