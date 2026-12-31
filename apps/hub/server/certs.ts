import crypto from "node:crypto";
import fs from "node:fs";
import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";

const log = createLogger("certs");

const DAY_MS = 24 * 60 * 60_000;
const DEFAULT_WARN_DAYS = 30;
const PEM_BLOCK = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g;

export interface ParsedCert {
  name: string;
  expiresAtMs: number;
}

function certName(cert: crypto.X509Certificate): string {
  const cn = cert.subject
    .split("\n")
    .find((line) => line.startsWith("CN="))
    ?.slice(3)
    .trim();
  return cn || cert.subject.replace(/\n/g, ", ") || cert.fingerprint256.slice(0, 16);
}

export function parsePemCertificates(pem: string): ParsedCert[] {
  const blocks = pem.match(PEM_BLOCK) ?? [];
  return blocks.map((block) => {
    const cert = new crypto.X509Certificate(block);
    const expiresAtMs = Date.parse(cert.validTo);
    if (!Number.isFinite(expiresAtMs)) {
      throw new Error(`Invalid certificate expiration date: ${cert.validTo}`);
    }
    return { name: certName(cert), expiresAtMs };
  });
}

export function evaluateCertificates(
  certs: readonly ParsedCert[],
  options: { warnDays?: number; nowMs?: number } = {},
): string[] {
  const warnDays = options.warnDays ?? DEFAULT_WARN_DAYS;
  const nowMs = options.nowMs ?? Date.now();
  const alerts: string[] = [];

  for (const { name, expiresAtMs } of certs) {
    const date = new Date(expiresAtMs).toISOString().slice(0, 10);
    const remainingMs = expiresAtMs - nowMs;
    if (remainingMs <= 0) {
      alerts.push(`TLS certificate for ${name} expired on ${date}.`);
    } else if (remainingMs <= warnDays * DAY_MS) {
      const days = Math.ceil(remainingMs / DAY_MS);
      alerts.push(
        `TLS certificate for ${name} expires in ${days} ${days === 1 ? "day" : "days"} (${date}).`,
      );
    }
  }
  return alerts;
}

export function checkPemCertificates(
  pem: string,
  options: { warnDays?: number; nowMs?: number } = {},
): string[] {
  return evaluateCertificates(parsePemCertificates(pem), options);
}

/** Reads `NODE_EXTRA_CA_CERTS` once at startup and returns expiration alerts on demand. */
export function createCertMonitor(
  certFile: string | undefined = process.env.NODE_EXTRA_CA_CERTS,
  options: { warnDays?: number; now?: () => number } = {},
): () => string[] {
  const file = certFile?.trim();
  if (!file) return () => [];

  const warnDays = options.warnDays ?? DEFAULT_WARN_DAYS;
  const now = options.now ?? Date.now;
  try {
    const certs = parsePemCertificates(fs.readFileSync(file, "utf8"));
    if (certs.length === 0) {
      throw new Error("no PEM certificates found");
    }
    return () => evaluateCertificates(certs, { warnDays, nowMs: now() });
  } catch (err) {
    const reason = errorMessage(err);
    log.warn(`could not read ${file}: ${reason}`);
    return () => [`Could not read pinned TLS certificates (${file}): ${reason}.`];
  }
}
