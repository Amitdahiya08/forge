import type { ErrorCode } from "@forge/shared";

/** A harness problem: the run cannot proceed and the result is "error" with a fix. */
export class RunFailure extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public fix: string,
  ) {
    super(message);
  }
}
