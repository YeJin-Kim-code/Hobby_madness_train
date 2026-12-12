import { readFileSync } from "node:fs";

const LOCAL_HOSTS = new Set([
  "127.0.0.1",
  "localhost",
  "::1",
]);

const LOCAL_CA_PATH =
  "C:/ProgramData/MySQL/MySQL Server 8.0/Data/ca.pem";

export function resolveDatabaseTls(host: string) {
  if (
    process.env.NODE_ENV === "production" ||
    !LOCAL_HOSTS.has(host)
  ) {
    return undefined;
  }

  return {
    ca: readFileSync(LOCAL_CA_PATH),
    rejectUnauthorized: true,
    verifyIdentity: false,
    minVersion: "TLSv1.2" as const,
  };
}