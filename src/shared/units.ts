// The single conversion point between the scene (Z-up millimetres) and glTF (Y-up metres).
//
// Forma writes GLB vertices as (x, z, -y) in metres. The viewport works in Z-up millimetres, so a GLB root
// gets scale 1000 and a +90° rotation about X: (x, y, z) -> (x, -z, y).

export const GLB_TO_SCENE = {
  scale: 1000,
  rotationX: Math.PI / 2,
} as const;

/** Convert one GLB position (metres, Y-up) to scene millimetres (Z-up). Mirrors GLB_TO_SCENE. */
export function glbPointToScene(p: readonly [number, number, number]): [number, number, number] {
  const [x, y, z] = p;
  const s = GLB_TO_SCENE.scale;
  return [x * s, -z * s, y * s];
}

export const MM_PER_M = 1000;
