import { createRequire } from "node:module";
import { type Adapter, createBluetooth } from "node-ble";
import type { DiffuserSettingsPatch } from "./messages.js";
import {
  buildPowerPayload,
  buildSettingsPayload,
  buildStatusQueryPayload,
  framePayload,
  LOCAL_NOTIFY_UUID,
  LOCAL_SERVICE_UUID,
  LOCAL_WRITE_UUID,
  parseTlvPayload,
  type VangoghState,
} from "./protocol.js";

const require = createRequire(import.meta.url);
const buildTypedValue = require("node-ble/src/buildTypedValue") as (
  type: string,
  value: unknown,
) => unknown;

const ATTEMPT_TIMEOUT_MS = 40_000;
const MAX_ATTEMPTS = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function withTimeout<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

type ExchangeFn = (payload: Buffer, expectNotify: boolean) => Promise<VangoghState>;

export class VangoghBleClient {
  private destroyFn?: () => void;
  private adapter?: Adapter;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly mac: string) {}

  private async ensureAdapter(): Promise<Adapter> {
    if (!this.adapter) {
      const { bluetooth, destroy } = createBluetooth();
      this.destroyFn = destroy;
      this.adapter = await bluetooth.defaultAdapter();
    }
    return this.adapter;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => {});
    return next;
  }

  async queryStatus(): Promise<VangoghState> {
    return this.enqueue(() =>
      this.withRetries("queryStatus", () =>
        this.withSession((exchange) => exchange(buildStatusQueryPayload(), true)),
      ),
    );
  }

  async setPower(on: boolean): Promise<VangoghState> {
    return this.enqueue(() =>
      this.withRetries(`setPower(${on ? "on" : "off"})`, () =>
        this.withSession(async (exchange) => {
          const state = await exchange(buildPowerPayload(on), false);
          if (state.power === null) state.power = on;
          return state;
        }),
      ),
    );
  }

  async configure(patch: DiffuserSettingsPatch): Promise<VangoghState> {
    return this.enqueue(() =>
      this.withRetries("configure", () =>
        this.withSession(async (exchange) => {
          const needsCurrent =
            patch.deviceMode !== undefined ||
            patch.grade !== undefined ||
            patch.schedules !== undefined;
          const current = needsCurrent
            ? await exchange(buildStatusQueryPayload(), true)
            : undefined;
          const payload = buildSettingsPayload(patch, current);
          await exchange(payload, false);
          await sleep(300);
          return exchange(buildStatusQueryPayload(), true);
        }),
      ),
    );
  }

  destroy(): void {
    this.destroyFn?.();
    this.adapter = undefined;
    this.destroyFn = undefined;
  }

  private async withRetries<T>(label: string, fn: () => Promise<T>): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        return await withTimeout(fn(), ATTEMPT_TIMEOUT_MS, label);
      } catch (err) {
        lastErr = err;
        this.destroy();
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[ble] ${label} attempt ${attempt}/${MAX_ATTEMPTS} failed: ${msg}`);
        if (attempt < MAX_ATTEMPTS) {
          await sleep(1500 * attempt);
        }
      }
    }
    throw lastErr;
  }

  private async withSession<T>(fn: (exchange: ExchangeFn) => Promise<T>): Promise<T> {
    const adapter = await this.ensureAdapter();
    // node-ble refuses to start discovery while another D-Bus client is scanning, and that
    // client's scan may not include LE. Calling BlueZ directly registers our own LE session.
    const helper = (
      adapter as unknown as {
        helper?: { callMethod: (method: string, ...args: unknown[]) => Promise<unknown> };
      }
    ).helper;
    let startedOurScan = false;
    try {
      if (helper) {
        await helper.callMethod("SetDiscoveryFilter", {
          Transport: buildTypedValue("string", "le"),
        });
        await helper.callMethod("StartDiscovery");
        startedOurScan = true;
      } else if (!(await adapter.isDiscovering())) {
        await adapter.startDiscovery().catch(() => {});
        startedOurScan = true;
      }
    } catch (err) {
      console.warn("[ble] discovery not started, relying on an existing scan:", err);
    }

    let device: Awaited<ReturnType<Adapter["waitDevice"]>>;
    try {
      device = await adapter.waitDevice(this.mac, 12_000);
    } finally {
      if (startedOurScan) {
        if (helper) {
          await helper.callMethod("StopDiscovery").catch(() => {});
        } else {
          await adapter.stopDiscovery().catch(() => {});
        }
      }
    }
    await sleep(250);

    let notifyChar:
      | Awaited<
          ReturnType<
            Awaited<
              ReturnType<Awaited<ReturnType<typeof device.gatt>>["getPrimaryService"]>
            >["getCharacteristic"]
          >
        >
      | undefined;
    try {
      await device.connect();
      const gatt = await device.gatt();
      const svc = await gatt.getPrimaryService(LOCAL_SERVICE_UUID);
      notifyChar = await svc.getCharacteristic(LOCAL_NOTIFY_UUID);
      const writeChar = await svc.getCharacteristic(LOCAL_WRITE_UUID);

      await notifyChar.startNotifications();
      await sleep(150);

      const exchange: ExchangeFn = async (payload, expectNotify) => {
        const chunks: Buffer[] = [];
        let resolveDone!: () => void;
        let rejectDone!: (err: Error) => void;
        const done = new Promise<void>((res, rej) => {
          resolveDone = res;
          rejectDone = rej;
        });

        const timer = setTimeout(
          () => {
            if (chunks.length > 0 || !expectNotify) {
              resolveDone();
            } else {
              rejectDone(new Error("Timed out waiting for diffuser BLE response"));
            }
          },
          expectNotify ? 6000 : 2000,
        );

        const onChanged = (buf: Buffer) => {
          if (buf.length >= 2) {
            chunks.push(buf.subarray(2));
          }
          if (buf.length < 20) {
            clearTimeout(timer);
            resolveDone();
          }
        };

        notifyChar?.on("valuechanged", onChanged);
        try {
          for (const frame of framePayload(payload)) {
            await writeChar.writeValue(frame, { type: "request" });
            await sleep(80);
          }
          await done;
        } finally {
          clearTimeout(timer);
          notifyChar?.off("valuechanged", onChanged);
        }

        return parseTlvPayload(Buffer.concat(chunks));
      };

      return await fn(exchange);
    } finally {
      await notifyChar?.stopNotifications().catch(() => {});
      await device.disconnect().catch(() => {});
    }
  }
}
