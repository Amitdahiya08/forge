import type { HttpExchange } from "@forge/shared";

/**
 * Thrown when the learner's service did not behave as the brief requires.
 * Branded rather than relying on instanceof, because the runner and the test
 * file may load separate copies of this module.
 */
export class ExpectationError extends Error {
  readonly isForgeExpectation = true;
  constructor(
    message: string,
    public exchange?: HttpExchange,
  ) {
    super(message);
    this.name = "ExpectationError";
  }
}

export function isExpectationError(e: unknown): e is ExpectationError {
  return typeof e === "object" && e !== null && (e as ExpectationError).isForgeExpectation === true;
}
