import { beforeEach } from "vitest";

import { resetProviderCache } from "../src/providers/http.js";

// Provider responses are cached in memory. Clear them so one test's mock never leaks into another.
beforeEach(() => {
  resetProviderCache();
});
