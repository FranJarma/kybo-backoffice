/** Private, read-only diagnostic. Invocation requires the server-only condition:
 * node --conditions=react-server --import tsx scripts/inventory-count-readiness.ts
 *   --branch <uuid> --admin <known-personal-user-id>
 * No .env file is loaded and no fallback/test database is selected. */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "../src/db/schema";
import { AppError } from "../src/lib/errors";
import { getInventoryCountReadiness } from "../src/modules/inventory-counts/readiness";

async function main() {
  let pool: Pool | undefined;
  try {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === "--help") {
      console.log(
        "Uso: node --conditions=react-server --import tsx scripts/inventory-count-readiness.ts --branch <uuid> --admin <usuario-personal>. Sólo lectura; DATABASE_URL debe estar definida explícitamente. El informe contiene información privada de administración.",
      );
      return;
    }
    const values = new Map<string, string>();
    for (let index = 0; index < args.length; index += 2) {
      if (
        !["--branch", "--admin"].includes(args[index]) ||
        values.has(args[index]) ||
        !args[index + 1] ||
        args[index + 1].startsWith("--")
      )
        throw new AppError(
          "READINESS_ARGUMENT",
          "Indicá una sucursal y una cuenta personal de administrador con --branch y --admin; no se admiten otros argumentos.",
          400,
        );
      values.set(args[index], args[index + 1]);
    }
    const branchId = values.get("--branch"),
      id = values.get("--admin");
    if (
      !branchId ||
      !id ||
      !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(branchId)
    )
      throw new AppError(
        "READINESS_ARGUMENT",
        "Faltan --branch <uuid> y --admin <usuario-personal> válidos.",
        400,
      );
    if (!process.env.DATABASE_URL)
      throw new AppError(
        "READINESS_DATABASE_REQUIRED",
        "Falta DATABASE_URL explícita. No se carga .env ni se usa otra base como respaldo.",
        400,
      );
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 15000,
      max: 1,
    });
    const report = await getInventoryCountReadiness(
      drizzle({ client: pool, schema }),
      { id, branchId, role: "admin", accountKind: "personal" },
    );
    console.log(JSON.stringify(report, null, 2));
    if (!report.structurallySafe) process.exitCode = 2;
  } catch (error) {
    console.error(
      JSON.stringify(
        error instanceof AppError
          ? { error: error.code, message: error.message }
          : {
              error: "READINESS_FAILED",
              message:
                "No se pudo completar el diagnóstico. Revisá conexión, permisos y migraciones en el entorno autorizado; no se muestran credenciales ni datos.",
            },
      ),
    );
    process.exitCode = 1;
  } finally {
    await pool?.end();
  }
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
)
  await main();
