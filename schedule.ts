import { useQuery } from "@tanstack/react-query";

const SCHEDULE_API_BASE_URL = import.meta.env.VITE_SCHEDULE_API_BASE_URL ?? "http://127.0.0.1:3001";

export type VesselScheduleStatus = "Planned" | "Sailing" | "Anchored" | "Port Call" | "Completed";
export type VesselSegmentType = "Anchored" | "Port Call" | "Sailing";

export interface VesselScheduleItem {
  id: string;
  vessel: string;
  vessel_code: string;
  voyage_number: string;
  port: string;
  destination: string;
  activity: string;
  planned_departure: string | null;
  planned_arrival: string | null;
  etd: string | null;
  atd: string | null;
  eta: string | null;
  ata: string | null;
  actual_berthed: string | null;
  estimated_berthed: string | null;
  status: VesselScheduleStatus;
  segment_type: VesselSegmentType;
  start: string;
  end: string;
  label: string;
  delay_days: number;
  is_delayed: boolean;
  segment_duration_hours: number;
  duration: {
    anchor: string;
    port: string;
    sailing: string;
  };
  voyage_duration_days: string;
  remarks: string;
  source_sheet: string;
}

export interface RawSheetVessel {
  vessel: string;
  sheet: string;
  headerRows: string[][];
  colMap: {
    ata: number; actualBerthed: number; atd: number;
    eta: number; estimatedBerthed: number; etd: number;
    durationAnchor: number; durationPort: number; durationSailing: number;
    voyageDays: number; remarks: number;
  };
  rows: string[][];
}

// ── Vessel schedule (calendar) ─────────────────────────────────────────────────
async function fetchSchedule(): Promise<VesselScheduleItem[]> {
  const response = await fetch(`${SCHEDULE_API_BASE_URL}/voyages`);
  if (!response.ok) throw new Error("Failed to load vessel schedule");
  return response.json() as Promise<VesselScheduleItem[]>;
}

export function useVesselSchedule() {
  return useQuery({
    queryKey: ["vessel-schedule"],
    queryFn: fetchSchedule,
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

// ── Raw sheet data (movement table) ───────────────────────────────────────────
async function fetchSheetData(): Promise<RawSheetVessel[]> {
  const response = await fetch(`${SCHEDULE_API_BASE_URL}/sheet-data`);
  if (!response.ok) throw new Error("Failed to load sheet data");
  return response.json() as Promise<RawSheetVessel[]>;
}

export function useRawSheetData() {
  return useQuery({
    queryKey: ["sheet-data"],
    queryFn: fetchSheetData,
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}