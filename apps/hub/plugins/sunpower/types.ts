export interface SolarArrayStatus {
  id: "sunpower" | "enphase";
  name: string;
  online: boolean;
  error?: string;
  productionKw: number | null;
  todayKwh: number | null;
  lifetimeKwh: number | null;
  panelCount: number;
  activePanels: number;
  updatedAt?: string;
}

export interface SolarStatus {
  online: boolean;
  error?: string;
  productionKw: number | null;
  todayKwh: number | null;
  lifetimeKwh: number | null;
  /** Net grid power in kW: positive imports from the grid, negative exports to it. */
  houseMeterKw: number | null;
  panelCount: number;
  activePanels: number;
  arrays?: SolarArrayStatus[];
  updatedAt?: string;
}

export interface SolarHistoryDay {
  date: string;
  kwh: number;
  complete: boolean;
}

export interface SolarHistoryResponse {
  samples: Array<{ at: string; productionKw: number | null; houseMeterKw: number | null }>;
  days: SolarHistoryDay[];
}
