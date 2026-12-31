import fs from "node:fs";
import path from "node:path";
import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";

const log = createLogger("store");

export interface Store<T> {
  read(): T | undefined;
  write(value: T): void;
}

export function createFileStore<T>(file: string): Store<T> {
  return {
    read() {
      if (!fs.existsSync(file)) return undefined;
      try {
        return JSON.parse(fs.readFileSync(file, "utf8")) as T;
      } catch (err) {
        log.warn(`failed reading ${file}: ${errorMessage(err)}`);
        return undefined;
      }
    },
    write(value) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2), { mode: 0o600 });
        fs.renameSync(`${file}.tmp`, file);
      } catch (err) {
        log.error(`failed saving ${file}: ${errorMessage(err)}`);
      }
    },
  };
}

export function createMemoryStore<T>(value?: T): Store<T> {
  return {
    read: () => value,
    write: (next) => {
      value = next;
    },
  };
}
