import { spawn } from "node:child_process";

const procs = [
  spawn("npm", ["run", "dev:bff"], { stdio: "inherit", shell: true }),
  spawn("npm", ["run", "dev:web"], { stdio: "inherit", shell: true }),
];

function shutdown(signal) {
  for (const child of procs) {
    if (!child.killed) child.kill(signal);
  }
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
