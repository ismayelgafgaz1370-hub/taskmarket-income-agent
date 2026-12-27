import { spawnSync } from "node:child_process";

const task = process.env.OPENCODE_TASK?.trim();
if (!task) {
  console.error("OPENCODE_TASK is required.");
  process.exit(2);
}

const model = process.env.OPENCODE_MODEL || "opencode/big-pickle";

const result = spawnSync(
  "opencode",
  ["run", "--model", model, task],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      CI: "1",
      OPENCODE_NONINTERACTIVE: "1"
    },
    timeout: Number(process.env.OPENCODE_TIMEOUT_MS || 8 * 60 * 1000),
    killSignal: "SIGTERM"
  }
);

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
