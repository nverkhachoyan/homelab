export interface UpsStatus {
  name: string;
  /** Whether the last poll succeeded. The readings are from the last one that did. */
  online: boolean;
  error?: string;
  statusTokens: string[];
  onBattery: boolean;
  lowBattery: boolean;
  replaceBattery: boolean;
  batteryPercent: number | null;
  loadPercent: number | null;
  runtimeSeconds: number | null;
  inputVoltage: number | null;
  model: string | null;
  updatedAt?: string;
}
