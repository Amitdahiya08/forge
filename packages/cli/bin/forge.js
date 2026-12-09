#!/usr/bin/env node
// Forge is TypeScript end to end with no build step; tsx loads the sources.
import { register } from "tsx/esm/api";
register();
await import("../src/main.ts");
