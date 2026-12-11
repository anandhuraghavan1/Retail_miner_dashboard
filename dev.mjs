import { spawn } from "node:child_process";

const backend = spawn("npm", ["--prefix", "backend", "run", "dev"], {
  stdio: "inherit",
  shell: true,
});

const frontend = spawn("npm", ["--prefix", "manager-dashboard", "run", "dev"], {
  stdio: "inherit",
  shell: true,
});

function shutdown() {
  backend.kill();
  frontend.kill();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
