import { randomBytes } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { Client } from "pg";

// This runner always creates its own loopback PostgreSQL cluster. It never
// connects to DATABASE_URL, KYBO_LOCAL_DB or an existing test database.
const root = resolve(import.meta.dirname, "..");
process.chdir(root);
const requestedPort = process.env.E2E_COUNT_PORT
  ? Number(process.env.E2E_COUNT_PORT)
  : null;
if (
  requestedPort !== null &&
  (!Number.isInteger(requestedPort) ||
    requestedPort < 1024 ||
    requestedPort > 65535)
)
  throw new Error("E2E_COUNT_PORT must be an unprivileged local port.");
const spec =
  process.env.E2E_COUNT_SPEC ?? "tests/e2e/daily-inventory-control.spec.ts";
if (!/^tests\/e2e\/[a-z0-9-]+\.spec\.ts$/.test(spec))
  throw new Error("E2E_COUNT_SPEC must name one test file under tests/e2e.");
const appLog: string[] = [];
let clusterStarted = false;
let server: ChildProcess | undefined;
const children = new Set<ChildProcess>();
const stopping = new WeakMap<ChildProcess, Promise<void>>();
const interrupted = new AbortController();
let interruption: "SIGINT" | "SIGTERM" | null = null;
let finishing = false;
let cleanupPromise: Promise<void> | undefined;

function checkInterrupted() {
  if (interruption)
    throw new Error(`Count E2E interrupted by ${interruption}.`);
}
function signalChild(child: ChildProcess, signal: NodeJS.Signals) {
  if (!child.pid) return;
  try {
    // Each child owns a fresh process group on POSIX, including its Next or
    // Playwright descendants. Never signal a shared shell or unrelated process.
    if (process.platform === "win32") child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}
function stopChild(child: ChildProcess) {
  const existing = stopping.get(child);
  if (existing) return existing;
  const result = (async () => {
    signalChild(child, "SIGTERM");
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise<void>((accept) => {
        const done = () => {
          clearTimeout(timer);
          child.removeListener("exit", done);
          accept();
        };
        const timer = setTimeout(done, 5000);
        child.once("exit", done);
      });
    }
    // The parent may have exited before a worker. The group is exclusively
    // runner-owned, so a final kill also removes any surviving descendants.
    signalChild(child, "SIGKILL");
  })();
  stopping.set(child, result);
  return result;
}
function interrupt(signal: "SIGINT" | "SIGTERM") {
  if (interruption) return;
  interruption = signal;
  process.exitCode = signal === "SIGINT" ? 130 : 143;
  interrupted.abort();
  if (!finishing)
    for (const child of children)
      void stopChild(child).catch(() => {
        process.exitCode = 1;
      });
}
const onSigint = () => interrupt("SIGINT");
const onSigterm = () => interrupt("SIGTERM");
// Install before the first asynchronous resource allocation, including initdb.
process.on("SIGINT", onSigint);
process.on("SIGTERM", onSigterm);

const directory = await mkdtemp(join(tmpdir(), "kybo-count-e2e-"));
const dataDirectory = join(directory, "postgres");
const buildDirectory = join(".next-e2e", basename(directory));
const evidenceDirectory = resolve(".next-e2e/inventory-counts");
const originalNextEnv = await readFile("next-env.d.ts", "utf8");
const originalTsconfig = await readFile("tsconfig.json", "utf8");
const binaries = process.env.KYBO_TEST_POSTGRES_BIN;
const postgres = (name: string) => (binaries ? join(binaries, name) : name);
const postgresLog = join(directory, "postgres.log");

async function freePort() {
  const probe = createServer();
  await new Promise<void>((accept, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", accept);
  });
  const address = probe.address();
  if (!address || typeof address === "string")
    throw new Error("No local port.");
  await new Promise<void>((accept, reject) =>
    probe.close((error) => (error ? reject(error) : accept())),
  );
  return address.port;
}

async function run(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  quiet = false,
  cleanup = false,
) {
  if (!cleanup) checkInterrupted();
  const child = spawn(command, args, {
    env,
    stdio: quiet ? "ignore" : "inherit",
    detached: process.platform !== "win32",
  });
  if (!cleanup) children.add(child);
  let code: number;
  try {
    code = await new Promise<number>((accept, reject) => {
      child.once("error", reject);
      child.once("exit", (value) => accept(value ?? 1));
    });
  } finally {
    children.delete(child);
  }
  if (!cleanup) checkInterrupted();
  if (code) throw new Error(`Disposable test process failed (exit ${code}).`);
}

const postgresPort = await freePort();
const appPort = requestedPort ?? (await freePort());
const databaseName = `kybo_test_inventory_counts_${randomBytes(6).toString("hex")}`;
const testUrl = `postgresql://inventory_test_admin@127.0.0.1:${postgresPort}/${databaseName}`;
const baseURL = `http://127.0.0.1:${appPort}`;
const env = {
  ...process.env,
  DATABASE_URL: "",
  KYBO_LOCAL_DB: "",
  KYBO_TEST_DATABASE_URL: testUrl,
  KYBO_ALLOW_TEST_MIGRATIONS: "disposable-only",
  NODE_ENV: "development" as const,
  BETTER_AUTH_URL: baseURL,
  BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
  E2E_PASSWORD: randomBytes(24).toString("hex"),
  E2E_COUNT_FIXTURE_FILE: join(directory, "fixture.json"),
  E2E_MANAGED: "1",
  E2E_BUILD_DIR: buildDirectory,
  PLAYWRIGHT_BASE_URL: baseURL,
  NEXT_TELEMETRY_DISABLED: "1",
};
delete (env as NodeJS.ProcessEnv).BETTER_AUTH_TRUSTED_ORIGINS;
try {
  await mkdir(evidenceDirectory, { recursive: true });
  await run(
    postgres("initdb"),
    [
      "-D",
      dataDirectory,
      "-A",
      "trust",
      "-U",
      "inventory_test_admin",
      "--encoding=UTF8",
      "--locale=C",
    ],
    env,
    true,
  );
  await writeFile(
    join(dataDirectory, "postgresql.conf"),
    `listen_addresses='127.0.0.1'\nport=${postgresPort}\nunix_socket_directories=''\nmax_connections=32\nshared_buffers='32MB'\ntimezone='UTC'\nlog_timezone='UTC'\n`,
    { flag: "a" },
  );
  await run(
    postgres("pg_ctl"),
    ["-D", dataDirectory, "-l", postgresLog, "-w", "-t", "20", "start"],
    env,
    true,
  );
  clusterStarted = true;
  const client = new Client({
    connectionString: testUrl.replace(`/${databaseName}`, "/postgres"),
    connectionTimeoutMillis: 5000,
    statement_timeout: 5000,
  });
  try {
    checkInterrupted();
    await client.connect();
    checkInterrupted();
    // Name consists only of our constant prefix and random hexadecimal bytes.
    await client.query(`CREATE DATABASE ${databaseName}`);
  } finally {
    await client.end();
  }
  await run(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "scripts/e2e-inventory-counts-seed.ts",
    ],
    env,
  );
  const appEnv = { ...env, DATABASE_URL: testUrl };
  checkInterrupted();
  server = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "dev",
      "--port",
      String(appPort),
      "--hostname",
      "127.0.0.1",
    ],
    {
      env: appEnv,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    },
  );
  children.add(server);
  for (const stream of [server.stdout, server.stderr])
    stream?.on("data", (chunk) => {
      appLog.push(String(chunk));
      if (appLog.length > 1500) appLog.shift();
    });
  let ready = false;
  const deadline = Date.now() + 150_000;
  while (Date.now() < deadline) {
    checkInterrupted();
    if (server.exitCode !== null)
      throw new Error("The disposable Next app exited before readiness.");
    try {
      const response = await fetch(`${baseURL}/login`, {
        signal: AbortSignal.any([
          interrupted.signal,
          AbortSignal.timeout(15_000),
        ]),
      });
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      /* The first request compiles the login page. */
    }
    await new Promise((accept) => setTimeout(accept, 500));
  }
  if (!ready) throw new Error("The disposable Next app did not become ready.");
  console.log(
    "Disposable PostgreSQL and Next app ready for authenticated count tests.",
  );
  const arguments_ = process.argv.slice(2).filter((value) => value !== "--");
  await run(
    process.execPath,
    [
      "node_modules/@playwright/test/cli.js",
      "test",
      spec,
      "--reporter=list",
      ...arguments_,
    ],
    appEnv,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : "Count E2E failed.");
  console.error(
    "See .next-e2e/inventory-counts/app.log for the disposable app output.",
  );
  process.exitCode =
    interruption === "SIGINT" ? 130 : interruption === "SIGTERM" ? 143 : 1;
} finally {
  await cleanup();
}

function cleanup() {
  if (cleanupPromise) return cleanupPromise;
  finishing = true;
  cleanupPromise = (async () => {
    const stopped = await Promise.allSettled([...children].map(stopChild));
    if (stopped.some((result) => result.status === "rejected"))
      process.exitCode = 1;
    // pg_ctl can be interrupted after spawning PostgreSQL but before returning.
    const postgresPid = await readFile(
      join(dataDirectory, "postmaster.pid"),
      "utf8",
    ).catch(() => "");
    if (clusterStarted || postgresPid) {
      try {
        await run(
          postgres("pg_ctl"),
          ["-D", dataDirectory, "-m", "fast", "-w", "-t", "20", "stop"],
          env,
          true,
          true,
        );
      } catch {
        process.exitCode = 1;
      }
    }
    try {
      const redact = (text: string) =>
        [env.E2E_PASSWORD, env.BETTER_AUTH_SECRET, testUrl].reduce(
          (value, secret) => value.replaceAll(secret, "[redacted]"),
          text,
        );
      await writeFile(
        join(evidenceDirectory, "app.log"),
        redact(appLog.join("")),
      );
      try {
        await writeFile(
          join(evidenceDirectory, "postgres.log"),
          redact(await readFile(postgresLog, "utf8")),
        );
      } catch {
        /* initdb may have failed */
      }
    } finally {
      // Restoring files and removing the fixture must not depend on log writing.
      const restored = await Promise.allSettled([
        writeFile("next-env.d.ts", originalNextEnv),
        writeFile("tsconfig.json", originalTsconfig),
        rm(buildDirectory, { recursive: true, force: true }),
        rm(directory, { recursive: true, force: true }),
      ]);
      if (restored.some((result) => result.status === "rejected"))
        process.exitCode = 1;
      process.removeListener("SIGINT", onSigint);
      process.removeListener("SIGTERM", onSigterm);
    }
  })();
  return cleanupPromise;
}
