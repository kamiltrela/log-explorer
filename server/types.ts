export type Level = "debug" | "info" | "warn" | "error";
export const LEVELS: Level[] = ["debug", "info", "warn", "error"];

export type LogEvent = {
  ts: number; // epoch ms
  service: string;
  level: Level;
  message: string;
  fields: Record<string, unknown> | null;
};

export type StoredLog = LogEvent & { id: number };
