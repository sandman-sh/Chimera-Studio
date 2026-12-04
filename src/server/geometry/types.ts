import type { FitReport } from "../../shared/fit.ts";
import type { BBox, Scene } from "../../shared/scene.ts";

export type PartStats = {
  partId: string;
  volume: number;
  bbox: BBox;
  watertight: boolean;
  nonManifoldEdges: number;
  triangles: number;
};

export type GeometryFailure = {
  code: "geometry_failed" | "geometry_timeout" | "geometry_too_large";
  message: string;
  stepLabel: string | null;
  partId: string | null;
};

export type BuildJob = { kind: "build"; scene: Scene; fit: boolean };
export type ExportFormat = "stl" | "3mf" | "glb";
export type ExportJob = { kind: "export"; scene: Scene; format: ExportFormat; bodyName: string };
export type GeometryJob = BuildJob | ExportJob;

export type BuildOutput = {
  ok: true;
  glb: Uint8Array | null;
  parts: PartStats[];
  fit: FitReport | null;
  elapsedMs: number;
};
export type ExportOutput = { ok: true; bytes: Uint8Array; merged: boolean; elapsedMs: number };
export type JobFailure = { ok: false; error: GeometryFailure };
