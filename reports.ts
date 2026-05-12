import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./api";
import { logActivity } from "./activity-log";

export type ReportType =
  | "General Report"
  | "Position Report"
  | "Arrival Report"
  | "Loading Report"
  | "Incident Report";

export interface Report {
  id: number;
  vessel_id: number;
  vessel_name: string;
  voyage_number: string;
  type: ReportType;
  title: string;
  content: string;
  report_date: string | null;
  company: string;
  activity_summary: string;
  persons: string;
  persons_list: string[];
  attachment_url: string | null;
  attachment_name: string;
  created_at: string;
  updated_at: string;
}

export interface ReportPayload {
  vessel_id: number;
  voyage_number: string;
  type: ReportType;
  title: string;
  content: string;
  report_date?: string | null;
  company?: string;
  activity_summary?: string;
  persons?: string;
  attachment?: File | null;
  attachment_clear?: boolean;
}

function buildReportBody(payload: ReportPayload) {
  if (!payload.attachment && !payload.attachment_clear) {
    return JSON.stringify(payload);
  }

  const formData = new FormData();
  formData.append("vessel_id", String(payload.vessel_id));
  formData.append("voyage_number", payload.voyage_number);
  formData.append("type", payload.type);
  formData.append("title", payload.title);
  formData.append("content", payload.content);

  if (payload.report_date) formData.append("report_date", payload.report_date);
  if (payload.company) formData.append("company", payload.company);
  if (payload.activity_summary) formData.append("activity_summary", payload.activity_summary);
  if (payload.persons) formData.append("persons", payload.persons);
  if (payload.attachment) formData.append("attachment", payload.attachment);
  if (payload.attachment_clear) formData.append("attachment_clear", "true");

  return formData;
}

function fmtDate(date: Date) {
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = date.getFullYear();
  return `${day}/${month}/${year}`;
}

function fmtTime(date: Date) {
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${hour}:${minute} LT`;
}

export function generateTemplate(type: ReportType, vesselName: string, voyage = "VYG-XXX") {
  const date = new Date();
  const today = fmtDate(date);
  const time = fmtTime(date);

  switch (type) {
    case "General Report":
      return "";
    case "Position Report":
      return `Dear Team KP,

${vesselName}
Voyage : ${voyage}
Date   : ${today}
Time   : ${time}

POSITION REPORT
---------------
Lat        : 
Long       : 
Course     : 
Speed      : 
Distance   : 

WEATHER
-------
Wind       : 
Sea state  : 
Visibility : 

VOYAGE
------
ETA next port : 
Remaining     : 
ROB FO        : 
ROB DO        : 
ROB FW        : 

Remarks:

Best regards,
Master`;

    case "Arrival Report":
      return `Dear Team KP,

${vesselName}
Voyage : ${voyage}
Date   : ${today}

ARRIVAL / BERTHING REPORT
-------------------------
Port           : 
Berth / Anchor : 
EOSP           : 
NOR Tendered   : 
Pilot On Board : 
First Line     : 
All Fast       : 
Gangway Down   : 

Remarks:

Best regards,
Master`;

    case "Loading Report":
      return `Dear Team KP,

${vesselName}
Voyage : ${voyage}
Date   : ${today}
Time   : ${time}

LOADING / CARGO REPORT
----------------------
Port        : 
Cargo       : 
Commenced   : 
Completed   : 

QUANTITY
--------
Planned     : 
Loaded      : 
Remaining   : 
Loading rate: 

Remarks:

Best regards,
Master`;

    case "Incident Report":
      return `Dear Team KP,

${vesselName}
Voyage : ${voyage}
Date   : ${today}
Time   : ${time}

INCIDENT REPORT
---------------
Type        : 
Severity    : 
Position    : 
Description :

Action taken:

Status      : Ongoing
Assistance  : Required / Not required

Best regards,
Master`;
  }
}

export function useReports() {
  return useQuery({
    queryKey: ["reports"],
    queryFn: () => apiFetch<Report[]>("/api/reports/"),
  });
}

export function useCreateReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: ReportPayload) =>
      apiFetch<Report>("/api/reports/", {
        method: "POST",
        body: buildReportBody(payload),
      }),
    onSuccess: (report) => {
      queryClient.invalidateQueries({ queryKey: ["reports"] });
      logActivity({
        category: "report",
        action: "create",
        message: `New ${report.type}: "${report.title}"`,
        vessel_name: report.vessel_name,
      });
    },
  });
}

export function useUpdateReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: ReportPayload }) =>
      apiFetch<Report>(`/api/reports/${id}/`, {
        method: "PUT",
        body: buildReportBody(payload),
      }),
    onSuccess: (report) => {
      queryClient.invalidateQueries({ queryKey: ["reports"] });
      logActivity({
        category: "report",
        action: "update",
        message: `Updated report "${report.title}"`,
        vessel_name: report.vessel_name,
      });
    },
  });
}

export function useDeleteReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (report: Report) =>
      apiFetch(`/api/reports/${report.id}/`, {
        method: "DELETE",
      }).then(() => report),
    onSuccess: (report) => {
      queryClient.invalidateQueries({ queryKey: ["reports"] });
      logActivity({
        category: "report",
        action: "delete",
        message: `Deleted report "${report.title}"`,
        vessel_name: report.vessel_name,
      });
    },
  });
}

export const reportTypeIcon: Record<ReportType, string> = {
  "General Report": "General",
  "Position Report": "Position",
  "Arrival Report": "Arrival",
  "Loading Report": "Loading",
  "Incident Report": "Incident",
};

export const reportTypeColor: Record<ReportType, string> = {
  "General Report": "bg-sky-100 text-sky-700 border-sky-300",
  "Position Report": "bg-primary/10 text-primary border-primary/30",
  "Arrival Report": "bg-success/15 text-success border-success/30",
  "Loading Report": "bg-warning/15 text-warning-foreground border-warning/30",
  "Incident Report": "bg-destructive/15 text-destructive border-destructive/30",
};

export function formatRelative(iso: string) {
  const date = new Date(iso);
  const diff = Date.now() - date.getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString();
}

export function formatFull(iso: string) {
  const date = new Date(iso);
  return `${fmtDate(date)} ${fmtTime(date)}`;
}
