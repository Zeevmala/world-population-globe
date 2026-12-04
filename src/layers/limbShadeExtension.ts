import { LayerExtension } from '@deck.gl/core'
import type { Layer } from '@deck.gl/core'
import { LIMB_SHADE_GLSL, limbShadeStrength } from '../lib/limbShade'

/**
 * Limb shading for the basemap layers (`lib/limbShade.ts` holds the factor, the fade and the
 * GLSL). Per fragment, from the fragment's common-space position and the camera's — not from
 * texture coordinates or a layer's tessellation — so the relief, its detail cells drawn over
 * it, the night lights, the flat sphere and the land layer all shade exactly alike at a
 * point: a detail cell cannot show as a patch. Never put it on the population columns.
 */
const limbShadeModule = {
  name: 'limbShade',
  fs: LIMB_SHADE_GLSL,
  uniformTypes: { strength: 'f32' },
} as const

const INJECT = {
  'vs:#decl': /* glsl */ `
out vec3 limbShade_position;
out vec3 limbShade_toEye;
`,
  // `geometry.position` and `project.cameraPosition` are both relative to deck.gl's offset origin
  // (`project.commonOrigin`; viewport-uniforms.js subtracts it from the camera too), so the
  // direction to the eye is their difference as they are. Only the position the normal is read
  // from needs the origin added back — the globe's centre is the absolute origin. GlobeView draws
  // with commonOrigin 0, where either form is the same; this one is right if that changes.
  'vs:DECKGL_FILTER_GL_POSITION': /* glsl */ `
  limbShade_position = geometry.position.xyz + project.commonOrigin;
  limbShade_toEye = project.cameraPosition - geometry.position.xyz;
`,
  'fs:#decl': /* glsl */ `
in vec3 limbShade_position;
in vec3 limbShade_toEye;
`,
  'fs:DECKGL_FILTER_COLOR': /* glsl */ `
  color.rgb *= limbShade_factor(limbShade_position, limbShade_toEye);
`,
}

/**
 * Dev-only QA handle (`window.__limbShade`, `scripts/qa/limb_qa.mjs`): `strength` non-null
 * holds the shading at that value; `current` is the strength last drawn.
 */
export const LIMB_SHADE_QA: { strength: number | null; current: number | null } = { strength: null, current: null }
if (import.meta.env.DEV) {
  ;(globalThis as unknown as { __limbShade?: typeof LIMB_SHADE_QA }).__limbShade = LIMB_SHADE_QA
}

class LimbShadeExtension extends LayerExtension {
  static extensionName = 'LimbShadeExtension'

  getShaders(this: Layer) {
    return { modules: [limbShadeModule], inject: INJECT }
  }

  draw(this: Layer) {
    const vp = this.context.viewport as unknown as { latitude: number; zoom: number; width: number; height: number }
    const strength = LIMB_SHADE_QA.strength ?? limbShadeStrength(vp, vp)
    LIMB_SHADE_QA.current = strength
    this.setShaderModuleProps({ limbShade: { strength } })
  }
}

/** One instance for the session: the same `extensions` array never re-initialises a layer. */
export const LIMB_SHADE: LayerExtension[] = [new LimbShadeExtension()]
