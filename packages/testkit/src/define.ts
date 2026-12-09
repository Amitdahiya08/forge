import type { StageTestContext } from "./context.ts";

export type StageTestFn = (t: StageTestContext) => Promise<void>;
export interface StageTest {
  readonly __forge: "stage-test";
  readonly fn: StageTestFn;
}

/** Each stage's test.ts default-exports the result of this call (spec 8.2). */
export function defineStageTest(fn: StageTestFn): StageTest {
  return { __forge: "stage-test", fn };
}

export function isStageTest(x: unknown): x is StageTest {
  return typeof x === "object" && x !== null && (x as StageTest).__forge === "stage-test" && typeof (x as StageTest).fn === "function";
}
