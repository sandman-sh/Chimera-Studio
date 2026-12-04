// Fit Lab result types and the rules that turn per-pair measurements into statuses.
import type { BBox, ReferenceKind, ReferenceVolume, Vec3 } from "./scene.ts";
import { mm } from "./scene.ts";

/**
 * Geometric contact tolerance. Distances and overlap extents at or below this are contact, not collision. This is an
 * internal modelling tolerance; it is not the printing gap a user wants (see requiredClearance).
 */
export const FIT_TOLERANCE_MM = 0.05;

/** Forma reports distances to 4 decimals; a requirement is met when measured + this ≥ required. */
export const REQUIREMENT_EPSILON_MM = 0.001;

/** Extra margin a proposed cutout adds on top of a volume's required clearance. */
export const REPAIR_MARGIN_MM = 0.5;

/** Upper bound for a user-set required clearance. */
export const MAX_REQUIRED_CLEARANCE_MM = 50;

/** Ordered from best to worst. "too_close" = no contact, but the gap is below the volume's required clearance. */
export type FitStatus = "clear" | "too_close" | "touching" | "blocked";

export type FitPair = {
  partId: string;
  partName: string;
  referenceId: string;
  referenceName: string;
  referenceKind: ReferenceKind;
  status: FitStatus;
  /** Minimum surface distance between the built solids, measured by Forma clearance() (0 when touching/overlapping). */
  minDistance: number;
  /** The volume's required clearance in mm (0 = no requirement beyond "no overlap, no contact"). Missing in old reports. */
  requiredClearance?: number;
  /** true/false when the volume has a requirement; null when it has none. Missing in old reports. */
  requirementMet?: boolean | null;
  /**
   * Shared solid computed by Forma intersect(), present when blocked. `approximate` is set only when intersect() failed
   * and the bounding-box overlap is shown instead; the UI must say so.
   */
  overlap: { bbox: BBox; size: Vec3; volume: number; approximate?: boolean } | null;
  message: string;
};

export type FitReport = {
  status: FitStatus;
  toleranceMm: number;
  method: string;
  pairs: FitPair[];
};

export const FIT_METHOD =
  "Forma clearance() gives the minimum distance between the built solids for every part/volume pair; intersect() measures shared volume for pairs within tolerance; the distance is compared with each volume's required clearance.";

/** The required clearance stored on a volume. Old scenes and reference objects have none (0). */
export function requiredClearanceOf(ref: Pick<ReferenceVolume, "kind" | "requiredClearance">): number {
  if (ref.kind !== "clearance") return 0;
  const v = ref.requiredClearance;
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
}

/** Margin for a proposed cutout: the requirement plus REPAIR_MARGIN_MM. */
export function repairMargin(ref: Pick<ReferenceVolume, "kind" | "requiredClearance">): number {
  return Math.round((requiredClearanceOf(ref) + REPAIR_MARGIN_MM) * 1000) / 1000;
}

export function meetsRequirement(minDistance: number, required: number): boolean {
  return minDistance + REQUIREMENT_EPSILON_MM >= required;
}

export function classify(minDistance: number, overlapSize: Vec3 | null, requiredClearance = 0): FitStatus {
  if (overlapSize && overlapSize.x > FIT_TOLERANCE_MM && overlapSize.y > FIT_TOLERANCE_MM && overlapSize.z > FIT_TOLERANCE_MM) {
    return "blocked";
  }
  if (minDistance <= FIT_TOLERANCE_MM) return "touching";
  if (requiredClearance > 0 && !meetsRequirement(minDistance, requiredClearance)) return "too_close";
  return "clear";
}

export function pairMessage(p: Omit<FitPair, "message">): string {
  const req = p.requiredClearance ?? 0;
  if (p.status === "blocked" && p.overlap) {
    const s = p.overlap.size;
    const approx = p.overlap.approximate ? " (approximate: bounding-box overlap)" : "";
    return `${p.partName} blocks ${p.referenceName}: ${mm(s.x)} × ${mm(s.y)} × ${mm(s.z)} mm overlap${p.overlap.approximate ? "" : ` (${mm(p.overlap.volume)} mm³)`}${approx}`;
  }
  if (p.status === "touching") {
    return p.referenceKind === "object"
      ? `${p.partName} touches ${p.referenceName} (contact, no overlap)`
      : `${p.partName} touches the edge of ${p.referenceName} (no overlap)${req > 0 ? `; ${mm(req)} mm required` : ""}`;
  }
  if (p.status === "too_close") {
    return `${p.partName} is ${mm(p.minDistance)} mm from ${p.referenceName}; ${mm(req)} mm required`;
  }
  return `${p.partName} clears ${p.referenceName} by ${mm(p.minDistance)} mm${req > 0 ? ` (≥ ${mm(req)} mm required)` : ""}`;
}

/**
 * Room status, worst first: Blocked if any pair is blocked; Touching if a part touches a clearance volume; Too close
 * if a gap is below a volume's required clearance; else Clear. Touching a reference object is expected (a base under
 * the object) and does not raise the status.
 */
export function roomStatus(pairs: FitPair[]): FitStatus {
  if (pairs.some((p) => p.status === "blocked")) return "blocked";
  if (pairs.some((p) => p.status === "touching" && p.referenceKind === "clearance")) return "touching";
  if (pairs.some((p) => p.status === "too_close")) return "too_close";
  return "clear";
}

/** A pair the user should fix: blocked, too close, or touching a clearance volume. */
export function isFailing(p: Pick<FitPair, "status" | "referenceKind">): boolean {
  return p.status === "blocked" || p.status === "too_close" || (p.status === "touching" && p.referenceKind === "clearance");
}

export function statusLabel(s: FitStatus): string {
  return s === "blocked" ? "Blocked" : s === "touching" ? "Touching" : s === "too_close" ? "Too close" : "Clear";
}