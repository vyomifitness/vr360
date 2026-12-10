/**
 * Walkable panorama re-projection.
 *
 * A 360° photo only holds colour per *direction* from the spot it was shot from. To let the
 * viewer step away from that spot, every pixel's view ray is cast from the viewer's real eye
 * position into a simple proxy of the room (flat floor, round walls, flat ceiling), and the
 * hit point is looked up in the panorama as seen from the capture point.
 *
 *  - Standing on the capture point, the result is pixel-identical to a normal sky sphere.
 *  - Walking forward, the floor streams under your feet with true perspective, and the walls
 *    and equipment ahead grow as they would in the room, in both eyes (correct stereo depth).
 *
 * The geometry of the <a-sky> is only used as a screen-filling canvas: the colour comes from
 * per-pixel ray casting, so there are no tessellation seams or wobble.
 *
 * World frame: the floor is y = 0 and the panorama was captured at (0, CAPTURE_EYE_HEIGHT, 0),
 * which is exactly where the camera rig and the floor step rings already live.
 */

export const CAPTURE_EYE_HEIGHT = 1.6;
const DEFAULT_CEILING_HEIGHT = 3.4;

export function createWalkUniforms() {
  return {
    uWalkCapture: { value: new THREE.Vector3(0, CAPTURE_EYE_HEIGHT, 0) },
    uWalkEyeHeight: { value: CAPTURE_EYE_HEIGHT },
    uWalkRoomRadius: { value: 7.0 },
    uWalkCeiling: { value: DEFAULT_CEILING_HEIGHT },
    uWalkMaxOffset: { value: 3.0 },
  };
}

const VERTEX_DECLARATIONS = /* glsl */ `
varying vec3 vWalkWorldPos;
`;

const VERTEX_BODY = /* glsl */ `
#include <project_vertex>
vWalkWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
`;

const FRAGMENT_DECLARATIONS = /* glsl */ `
varying vec3 vWalkWorldPos;
uniform vec3 uWalkCapture;
uniform float uWalkEyeHeight;
uniform float uWalkRoomRadius;
uniform float uWalkCeiling;
uniform float uWalkMaxOffset;

// Polynomial smooth minimum: rounds the floor/wall and wall/ceiling creases of the room proxy
// so re-projected lines bend gently instead of folding.
float vyomiSmoothMin( float a, float b, float k ) {
  float h = max( k - abs( a - b ), 0.0 ) / k;
  return min( a, b ) - h * h * k * 0.25;
}

// Direction (from the capture point) -> equirectangular UV, matching
// <a-sky rotation="0 -90 0"> with A-Frame's mirrored (-1, 1, 1) sky scale.
vec2 vyomiDirToUv( vec3 d ) {
  d = normalize( d );
  float u = fract( atan( -d.x, d.z ) * 0.15915494309189535 );
  float v = 0.5 + asin( clamp( d.y, -1.0, 1.0 ) ) * 0.3183098861837907;
  return vec2( u, v );
}

vec2 vyomiWalkUv() {
  // Eye position in the room frame: floor at y = 0, capture point at (0, eyeHeight, 0)
  vec3 eye = cameraPosition - uWalkCapture;
  eye.y += uWalkEyeHeight;

  float horiz = length( eye.xz );
  if ( horiz > uWalkMaxOffset ) {
    eye.xz *= uWalkMaxOffset / horiz;
  }
  eye.y = clamp( eye.y, 0.25, uWalkCeiling - 0.25 );

  vec3 ray = normalize( vWalkWorldPos - cameraPosition );

  // Floor or ceiling plane
  float tPlane = 1.0e5;
  if ( ray.y < -1.0e-4 ) {
    tPlane = -eye.y / ray.y;
  } else if ( ray.y > 1.0e-4 ) {
    tPlane = ( uWalkCeiling - eye.y ) / ray.y;
  }

  // Round walls: x^2 + z^2 = R^2 (the eye is always inside, so take the far root)
  float tWall = 1.0e5;
  float a = dot( ray.xz, ray.xz );
  if ( a > 1.0e-6 ) {
    float b = dot( eye.xz, ray.xz );
    float c = dot( eye.xz, eye.xz ) - uWalkRoomRadius * uWalkRoomRadius;
    tWall = ( -b + sqrt( max( b * b - a * c, 0.0 ) ) ) / a;
  }

  float t = vyomiSmoothMin( tPlane, tWall, 0.7 );
  vec3 hit = eye + ray * t;
  return vyomiDirToUv( hit - vec3( 0.0, uWalkEyeHeight, 0.0 ) );
}
`;

const FRAGMENT_MAP = /* glsl */ `
#ifdef USE_MAP
  // Seam-safe mip selection: take derivatives from whichever u parameterisation is continuous
  // here, so the wrap-around line behind the viewer never drops to a blurry mip. Gradients are
  // scaled slightly (~ -0.3 LOD bias) for extra crispness; anisotropic filtering keeps it clean.
  vec2 vyomiUv = vyomiWalkUv();
  vec2 vyomiUvB = vec2( fract( vyomiUv.x + 0.5 ) - 0.5, vyomiUv.y );
  vec2 vyomiDxA = dFdx( vyomiUv ), vyomiDyA = dFdy( vyomiUv );
  vec2 vyomiDxB = dFdx( vyomiUvB ), vyomiDyB = dFdy( vyomiUvB );
  bool vyomiUseB = abs( vyomiDxA.x ) + abs( vyomiDyA.x ) > abs( vyomiDxB.x ) + abs( vyomiDyB.x );
  vec4 sampledDiffuseColor = textureGrad( map, vyomiUv,
    ( vyomiUseB ? vyomiDxB : vyomiDxA ) * 0.8, ( vyomiUseB ? vyomiDyB : vyomiDyA ) * 0.8 );
  diffuseColor *= sampledDiffuseColor;
#endif
`;

function patchMaterial(material, uniforms) {
  if (!material || material.userData.vyomiWalkPatched) return;
  material.userData.vyomiWalkPatched = true;

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace('void main() {', `${VERTEX_DECLARATIONS}\nvoid main() {`)
      .replace('#include <project_vertex>', VERTEX_BODY);

    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `${FRAGMENT_DECLARATIONS}\nvoid main() {`)
      .replace('#include <map_fragment>', FRAGMENT_MAP);
  };
  material.customProgramCacheKey = () => 'vyomi-walk-sky-v2';
  material.needsUpdate = true;
}

function configureMap(map) {
  if (!map || map.userData?.vyomiWalkWrap) return;
  // Per-pixel UVs wrap across the panorama seam, so the texture must repeat horizontally
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.userData = { ...(map.userData || {}), vyomiWalkWrap: true };
  map.needsUpdate = true;
}

/**
 * Installs re-projection on the <a-sky> material, and re-applies it whenever A-Frame
 * rebuilds the mesh or swaps the panorama texture.
 */
export function installWalkSky(skyEl, uniforms) {
  const apply = () => {
    const mesh = skyEl.getObject3D('mesh');
    if (!mesh || !mesh.material) return;
    // The sphere is only a canvas for per-pixel rays; never let it be culled while walking
    mesh.frustumCulled = false;
    patchMaterial(mesh.material, uniforms);
    configureMap(mesh.material.map);
  };

  apply();
  skyEl.addEventListener('loaded', apply);
  skyEl.addEventListener('object3dset', apply);
  skyEl.addEventListener('materialtextureloaded', apply);
  return apply;
}

export function setWalkRoom(uniforms, { roomRadius, maxOffset }) {
  uniforms.uWalkRoomRadius.value = roomRadius;
  uniforms.uWalkMaxOffset.value = maxOffset;
}
