import { spawn, spawnSync } from "node:child_process";

const tscBin = process.platform === "win32" ? "tsc.cmd" : "tsc";

const initialBuild = spawnSync(tscBin, ["-p", "tsconfig.server.json"], { stdio: "inherit" });
if (initialBuild.status !== 0) {
  process.exit(initialBuild.status ?? 1);
}

const compiler = spawn(tscBin, ["-p", "tsconfig.server.json", "--watch", "--preserveWatchOutput"], {
  stdio: "inherit",
});

const server = spawn(
  process.execPath,
  [
    "--watch",
    "--watch-preserve-output",
    "--watch-path=dist/server",
    "--watch-path=dist/plugins",
    "dist/server/index.js",
  ],
  { stdio: "inherit" },
);

let exiting = false;
function stop(code = 0) {
  if (exiting) return;
  exiting = true;
  compiler.kill("SIGTERM");
  server.kill("SIGTERM");
  process.exit(code);
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
compiler.on("exit", (code) => stop(code ?? 0));
server.on("exit", (code) => stop(code ?? 0));
