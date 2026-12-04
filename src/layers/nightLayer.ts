import { BitmapLayer } from '@deck.gl/layers'
import type { Layer } from '@deck.gl/core'
import { globeBitmapMesh } from '../lib/globeBitmapMesh'
import { LIMB_SHADE } from './limbShadeExtension'
import type { GlobeMesh } from '../lib/globeBitmapMesh'

/** Grid step of the basemap bitmap mesh — 1° sinks ≤ ~0.5 km below the sphere (`globeBitmapMesh.ts`). */
const MESH_STEP_DEG = 1
const WORLD: [number, number, number, number] = [-180, -90, 180, 90]

let mesh: GlobeMesh | null = null
/** Detail cells' meshes by key (≤ 377 cells, ~2.5 kB each), built on first use. */
const cellMeshes = new Map<string, GlobeMesh>()

/**
 * BitmapLayer on a finer lng/lat grid than the GlobeView's 10° `resolution`. Everything else
 * is BitmapLayer's own: georeferenced by its bounds (the same lng/lat → globe projection the
 * columns use), unlit, mipmapped, and not pickable.
 */
class GlobeBitmapLayer extends BitmapLayer {
  static layerName = 'GlobeBitmapLayer'

  protected _createMesh(): GlobeMesh {
    const b = this.props.bounds as number[]
    if (b[0] === -180 && b[1] === -90 && b[2] === 180 && b[3] === 90) {
      mesh ??= globeBitmapMesh(MESH_STEP_DEG)
      return mesh
    }
    const key = b.join(',')
    let m = cellMeshes.get(key)
    if (!m) {
      m = globeBitmapMesh(MESH_STEP_DEG, [b[0], b[1], b[2], b[3]])
      cellMeshes.set(key, m)
    }
    return m
  }
}

/**
 * NASA Black Marble on the globe. The texture arrives with its lights already held under
 * the Inferno midpoint (`scripts/texture/encode_black_marble.py`), so it is drawn as is:
 * no tint, no desaturation (desaturating a blue pixel raises its luminance). Limb-shaded like
 * the relief (`lib/limbShade.ts`): it only darkens, so the lights stay under that bound, and
 * the night globe reads as the same sphere as the day one.
 */
export function buildNightLayer(image: ImageBitmap): Layer {
  return new GlobeBitmapLayer({ id: 'earth-night', image, bounds: WORLD, pickable: false, extensions: LIMB_SHADE })
}

/**
 * The baked shaded relief (`scripts/texture/encode_relief.py`), on the same mesh and route as
 * the night lights: unlit, so the north-west light baked into it is the only light on it (it
 * agrees with the scene's north-west rim light, `lib/lighting.ts`), and its luminance band —
 * far under the Inferno midpoint — is what reaches the screen at the view centre; toward the
 * limb the limb shading (`lib/limbShade.ts`) darkens it, never brightens it.
 */
export function buildReliefLayer(image: ImageBitmap): Layer {
  return new GlobeBitmapLayer({ id: 'earth-relief', image, bounds: WORLD, pickable: false, extensions: LIMB_SHADE })
}

/**
 * One cell of the relief's detail level (`lib/reliefDetail.ts`), over its own 10° bounds on
 * the same 1° grid as the globe relief: its vertices are the globe mesh's to the bit, so drawn
 * after the globe relief it replaces it exactly there (`less-equal` depth, draw order), with
 * no z-fighting and nothing to tune. Same route, unlit, same luminance bounds (the encoder's), and
 * the same limb shading — computed per fragment from the globe position, so no patch shows.
 */
export function buildReliefDetailLayer(key: string, image: ImageBitmap, bounds: [number, number, number, number]): Layer {
  return new GlobeBitmapLayer({ id: `earth-relief-detail-${key}`, image, bounds, pickable: false, extensions: LIMB_SHADE })
}
