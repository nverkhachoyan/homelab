export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFormat = "text" | "json";
export type LogMeta = Record<string, unknown>;

export interface Logger {
  debug(message: string, meta?: LogMeta): void;
  info(message: string, meta?: LogMeta): void;
  warn(message: string, meta?: LogMeta): void;
  error(message: string, meta?: LogMeta): void;
}

export interface LoggerOptions {
  level?: LogLevel;
  format?: LogFormat;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
}

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export function parseLogLevel(raw: string | undefined): LogLevel {
  const normalized = raw?.trim().toLowerCase();
  if (
    normalized === "debug" ||
    normalized === "info" ||
    normalized === "warn" ||
    normalized === "error"
  ) {
    return normalized;
  }
  return "info";
}

export function parseLogFormat(raw: string | undefined): LogFormat {
  return raw?.trim().toLowerCase() === "json" ? "json" : "text";
}

function formatLine(
  timestamp: string,
  level: LogLevel,
  name: string,
  message: string,
  format: LogFormat,
  meta?: LogMeta,
): string {
  const hasMeta = Boolean(meta && Object.keys(meta).length > 0);
  if (format === "json") {
    return JSON.stringify({
      ...(hasMeta ? meta : {}),
      time: timestamp,
      level,
      component: name,
      msg: message,
    });
  }
  const base = `${timestamp} ${level.toUpperCase()} [${name}] ${message}`;
  return hasMeta ? `${base} ${JSON.stringify(meta)}` : base;
}

export function createLogger(name: string, options: LoggerOptions = {}): Logger {
  const getEnv = () => options.env ?? process.env;
  const getNow = () => (options.now ? options.now() : new Date());

  const write = (level: LogLevel, message: string, meta?: LogMeta) => {
    const env = getEnv();
    const minLevel = options.level ?? parseLogLevel(env.LOG_LEVEL);
    if (LEVEL_RANK[level] < LEVEL_RANK[minLevel]) return;

    const format = options.format ?? parseLogFormat(env.LOG_FORMAT);
    const line = formatLine(getNow().toISOString(), level, name, message, format, meta);
    if (level === "debug") console.debug(line);
    else if (level === "info") console.log(line);
    else if (level === "warn") console.warn(line);
    else console.error(line);
  };

  return {
    debug: (message, meta) => write("debug", message, meta),
    info: (message, meta) => write("info", message, meta),
    warn: (message, meta) => write("warn", message, meta),
    error: (message, meta) => write("error", message, meta),
  };
}
