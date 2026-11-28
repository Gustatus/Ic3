import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": r("./src"),
      "server-only": r("./test/server-only-stub.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // One shared test database — run files one at a time.
    fileParallelism: false,
    testTimeout: 20_000,
    env: {
      DATABASE_URL:
        process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/ic3_test",
      PAYMENT_PROVIDER: "dev",
      SHIPPING_MODE: "simulated",
      NEXT_PUBLIC_SITE_URL: "https://ic3sweden.test",
      RESEND_API_KEY: "",
      EMAIL_FROM: "",
      POSTNORD_API_KEY: "",
      MOLLIE_API_KEY: "",
    },
  },
});
