import { spawnSync } from "node:child_process";

const task = process.env.OPENCODE_TASK?.trim();
if (!task) {
  console.error("OPENCODE_TASK is required.");
  process.exit(2);
}

const model = process.env.OPENCODE_MODEL || "opencode/big-pickle";
const safeEnv = {};
const secretName = /(?:TOKEN|SECRET|PASSWORD|PRIVATE_KEY|KEYSTORE|CREDENTIAL|API_KEY|AUTH)/i;
for (const [key, value] of Object.entries(process.env)) {
  if (!secretName.test(key)) safeEnv[key] = value;
}

const result = spawnSync(
  "opencode",
  ["run", "--standalone", "--auto", "--agent", "build", "--model", model, task],
  {
    stdio: "inherit",
    env: {
      ...safeEnv,
      CI: "1",
      OPENCODE_NONINTERACTIVE: "1"
    },
    timeout: Number(process.env.OPENCODE_TIMEOUT_MS || 60 * 60 * 1000),
    killSignal: "SIGTERM"
  }
);

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
