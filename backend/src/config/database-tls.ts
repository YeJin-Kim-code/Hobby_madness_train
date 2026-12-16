import { readFileSync } from "node:fs";

const LOCAL_HOSTS = new Set([
  "127.0.0.1",
  "localhost",
  "::1",
]);

const LOCAL_CA_PATH =
  "C:/ProgramData/MySQL/MySQL Server 8.0/Data/ca.pem";

export function resolveDatabaseTls(host: string) {
  const isLocal = LOCAL_HOSTS.has(
    host.trim().toLowerCase(),
  );

  const isProduction =
    process.env.NODE_ENV === "production";

  if (isProduction || !isLocal) {
    const caPath =
      process.env.DB_SSL_CA_PATH?.trim();

    if (!caPath) {
      throw new Error(
        "Database TLS CA configuration is required",
      );
    }

    return {
      ca: readFileSync(caPath),
      rejectUnauthorized: true,
      verifyIdentity: true,
      minVersion: "TLSv1.2" as const,
    };
  }

  return {
    ca: readFileSync(LOCAL_CA_PATH),
    rejectUnauthorized: true,
    verifyIdentity: false,
    minVersion: "TLSv1.2" as const,
  };
}
