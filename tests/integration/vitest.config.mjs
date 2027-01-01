import { fileURLToPath } from "node:url";
import appConfig from "../../vite.config.ts";

export default env => ({
  ...appConfig(env),
  resolve: { tsconfigPaths: true, alias: { "@": fileURLToPath(new URL("../../src", import.meta.url)) } },
  test: {
    pool: "forks",
    execArgv: ["--expose-gc"],
    environment: "node",
    include: ["tests/integration/**/*.test.mjs"],
    testTimeout: 240_000,
    hookTimeout: 900_000,
  },
});
