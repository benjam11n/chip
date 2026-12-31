import { expect, test } from "vite-plus/test";

import { normalizeCode } from "./code.ts";

test("codes survive lower case, spaces and extra characters", () => {
  expect(normalizeCode(" ab-2 c3 ")).toBe("AB2C3");
  expect(normalizeCode("AB2C3XYZ")).toBe("AB2C3");
});
