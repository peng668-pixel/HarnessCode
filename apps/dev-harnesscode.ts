const processes = [
  Bun.spawn(["bun", "--hot", "apps/server/index.ts"], {
    stdout: "inherit",
    stderr: "inherit",
    stdin: "inherit",
  }),
  Bun.spawn(["bun", "--hot", "--port", "5173", "apps/web/index.html"], {
    stdout: "inherit",
    stderr: "inherit",
    stdin: "inherit",
  }),
];

console.info("Harnesscode dev servers starting: server http://localhost:8787, web http://localhost:5173");

const stop = () => {
  for (const proc of processes) {
    proc.kill();
  }
};

process.on("SIGINT", () => {
  stop();
  process.exit(0);
});

process.on("SIGTERM", () => {
  stop();
  process.exit(0);
});

await Promise.race(processes.map((proc) => proc.exited));
stop();
