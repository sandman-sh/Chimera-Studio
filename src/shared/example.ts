// The USB Hub Mount example: two named reference volumes with exact dimensions.
// The hub sits with its underside at Z = 4 mm (on top of a 4 mm base plate once one is built).
// The cable plugs into the hub's right (+X) end; Cable space is the room the plug and a hand need.
import type { Operation } from "./operations.ts";

export const USB_HUB = { width: 90, depth: 34, height: 14 } as const;
export const CABLE_SPACE = { width: 36, depth: 24, height: 12 } as const;

export const USB_HUB_EXAMPLE: Operation[] = [
  {
    type: "add_reference",
    key: "hub",
    name: "USB hub",
    kind: "object",
    size: { ...USB_HUB },
    position: { x: 0, y: 0, z: 4 + USB_HUB.height / 2 },
  },
  {
    type: "add_reference",
    key: "cable",
    name: "Cable space",
    kind: "clearance",
    size: { ...CABLE_SPACE },
    // Beside the hub's +X face, centred on it.
    position: { x: USB_HUB.width / 2 + CABLE_SPACE.width / 2, y: 0, z: 4 + USB_HUB.height / 2 },
  },
];

export const DEMO_PROMPTS = {
  build: "Build a desk mount around this hub and leave the cable end open.",
  moveWall: "Move this wall inward by 4 mm.",
  fix: "Cut an opening so this wall clears the cable space.",
} as const;

// Dev board cradle: a different object, a different cable side (−Y) and two clearance volumes.
export const DEV_BOARD = { width: 28, depth: 52, height: 9 } as const;
export const USBC_SPACE = { width: 14, depth: 30, height: 8 } as const;
export const ANTENNA_KEEPOUT = { width: 28, depth: 12, height: 10 } as const;

export const DEV_BOARD_EXAMPLE: Operation[] = [
  {
    type: "add_reference",
    key: "board",
    name: "Dev board",
    kind: "object",
    size: { ...DEV_BOARD },
    position: { x: 0, y: 0, z: 4 + DEV_BOARD.height / 2 },
  },
  {
    type: "add_reference",
    key: "usbc",
    name: "USB-C plug space",
    kind: "clearance",
    size: { ...USBC_SPACE },
    // In front of the board's −Y end, centred on the connector at mid-board height (0.5 mm above the base plate).
    position: { x: 0, y: -(DEV_BOARD.depth / 2 + USBC_SPACE.depth / 2), z: 4 + DEV_BOARD.height / 2 },
  },
  {
    type: "add_reference",
    key: "antenna",
    name: "Antenna keep-out",
    kind: "clearance",
    size: { ...ANTENNA_KEEPOUT },
    // Above the +Y end of the board, where metal or thick plastic would detune the antenna.
    position: {
      x: 0,
      y: DEV_BOARD.depth / 2 - ANTENNA_KEEPOUT.depth / 2,
      z: 4 + DEV_BOARD.height + ANTENNA_KEEPOUT.height / 2,
    },
  },
];

// Shelf bracket: the part is mounted on a wall, the reference object rests on top of it, and the volume that must
// stay empty is a tool path, not a cable. A support rib that grows down into the driver path is the classic mistake.
export const SHELF_BOARD = { width: 120, depth: 150, height: 18 } as const;
export const DRIVER_PATH = { width: 6, depth: 79, height: 6 } as const;
/** Wall screw height on the plate; the driver path is centred on it. */
export const WALL_SCREW_Z = 40;

export const SHELF_BRACKET_EXAMPLE: Operation[] = [
  {
    type: "add_reference",
    key: "shelf",
    name: "Shelf board",
    kind: "object",
    size: { ...SHELF_BOARD },
    // The wall is the plane y = 0; the board's back edge touches it and its underside is 100 mm up.
    position: { x: 0, y: -SHELF_BOARD.depth / 2, z: 100 + SHELF_BOARD.height / 2 },
  },
  {
    type: "add_reference",
    key: "driver",
    name: "Screwdriver path",
    kind: "clearance",
    size: { ...DRIVER_PATH },
    // From 80 mm in front of the wall to 1 mm short of it, square around the wall screw's axis.
    position: { x: 0, y: -(1 + DRIVER_PATH.depth / 2), z: WALL_SCREW_Z },
    requiredClearance: 1,
  },
];

export type ExampleId = "usb-hub" | "dev-board" | "shelf-bracket";

export const EXAMPLES: Record<ExampleId, { title: string; roomName: string; blurb: string; operations: Operation[]; buildPrompt: string; summary: string }> = {
  "usb-hub": {
    title: "USB hub desk mount",
    roomName: "USB hub desk mount",
    blurb: "A 90 × 34 × 14 mm hub plus the 36 × 24 × 12 mm space its cable plug needs.",
    operations: USB_HUB_EXAMPLE,
    buildPrompt: DEMO_PROMPTS.build,
    summary: "Loaded USB hub example: USB hub and Cable space reference volumes",
  },
  "shelf-bracket": {
    title: "Shelf bracket",
    roomName: "Shelf bracket",
    blurb: "A 120 × 150 × 18 mm shelf and a 6 × 6 mm screwdriver path to the wall screw that must keep 1 mm clear.",
    operations: SHELF_BRACKET_EXAMPLE,
    buildPrompt: "Build a shelf bracket under this board and keep the screwdriver path clear.",
    summary: "Loaded shelf bracket example: Shelf board and Screwdriver path (1 mm required clearance)",
  },
  "dev-board": {
    title: "Dev board cradle",
    roomName: "Dev board cradle",
    blurb: "A 28 × 52 × 9 mm board, its USB-C plug space and an antenna keep-out zone.",
    operations: DEV_BOARD_EXAMPLE,
    buildPrompt: "Build a cradle around this board and leave the USB-C end open.",
    summary: "Loaded dev board example: Dev board, USB-C plug space and Antenna keep-out",
  },
};
