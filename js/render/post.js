// Post-processing pipeline: HDR scene -> bloom -> grade (vignette, radial speed blur, chromatic fringe,
// contrast / saturation) -> filmic tone mapping + sRGB. Quality tiers: low = none (direct render),
// medium = bloom + grade, high = MSAA HDR target + bloom + radial blur.
import * as THREE from 'three';
import { EffectComposer } from '../../vendor/addons/postprocessing/EffectComposer.js';
import { RenderPass } from '../../vendor/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../../vendor/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../../vendor/addons/postprocessing/OutputPass.js';
import { ShaderPass } from '../../vendor/addons/postprocessing/ShaderPass.js';

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uSpeed: { value: 0 },      // 0..1 radial blur / zoom strength
    uBoost: { value: 0 },      // 0..1 boost tint + extra fringe
    uVig: { value: 0.32 },     // vignette strength
    uFringe: { value: 0.0005 },
    uSat: { value: 1.08 },
    uCon: { value: 1.06 },
    uTint: { value: new THREE.Vector3(1.0, 1.0, 1.0) },
    uHit: { value: 0 },        // impact flash (red vignette)
    uAspect: { value: 1 },
    uTaps: { value: 8 },
  },
  vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uSpeed, uBoost, uVig, uFringe, uSat, uCon, uHit, uAspect; uniform vec3 uTint; uniform int uTaps;
    varying vec2 vUv;
    void main(){
      vec2 c = vUv - 0.5; float r2 = dot(c * vec2(uAspect, 1.0), c * vec2(uAspect, 1.0));
      // chromatic fringe grows towards the edges and with boost
      vec2 f = c * (uFringe + uBoost * 0.0016) * (0.3 + r2 * 3.0);
      vec3 col;
      float blur = uSpeed * smoothstep(0.06, 0.5, r2) * 0.04;
      if (blur > 0.0004) {
        vec3 acc = vec3(0.0); float wsum = 0.0;
        for (int i = 0; i < 12; i++) {
          if (i >= uTaps) break;
          float t = float(i) / float(uTaps);
          vec2 uv = vUv - c * blur * t;
          float w = 1.0 - t * 0.6;
          acc += vec3(texture2D(tDiffuse, uv + f).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - f).b) * w; wsum += w;
        }
        col = acc / wsum;
      } else {
        col = vec3(texture2D(tDiffuse, vUv + f).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - f).b);
      }
      // grade (in linear HDR: gentle contrast pivot + saturation)
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, uSat);
      col = (col - 0.18) * uCon + 0.18; col = max(col, 0.0);
      col *= uTint;
      col += vec3(0.05, 0.16, 0.30) * uBoost * smoothstep(0.1, 0.6, r2) * 0.9;
      // vignette
      float v = smoothstep(0.12, 0.62, r2);
      col *= 1.0 - v * uVig;
      col = mix(col, col * vec3(1.6, 0.35, 0.3), uHit * v * 1.4);
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export class Post {
  constructor(renderer, quality) {
    this.renderer = renderer; this.quality = quality; this.enabled = quality !== 'low';
    this.scene = null; this.camera = null; this.composer = null;
    this.params = { speed: 0, boost: 0, hit: 0 };
    if (this.enabled) this.build();
  }
  build() {
    const r = this.renderer, size = r.getDrawingBufferSize(new THREE.Vector2());
    const high = this.quality === 'high';
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: this.quality !== 'low' ? 4 : 0, colorSpace: THREE.LinearSRGBColorSpace });
    const c = new EffectComposer(r, rt);
    this.renderPass = new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera());
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), high ? 0.42 : 0.34, 0.55, 0.92);
    this.grade = new ShaderPass(GradeShader);
    this.grade.uniforms.uTaps.value = high ? 10 : 6;
    this.output = new OutputPass();
    c.addPass(this.renderPass); c.addPass(this.bloom); c.addPass(this.grade); c.addPass(this.output);
    this.composer = c;
  }
  setQuality(q) {
    if (q === this.quality) return;
    this.dispose(); this.quality = q; this.enabled = q !== 'low'; if (this.enabled) this.build();
  }
  setSize(w, h, pr) {
    if (!this.composer) return;
    this.composer.setPixelRatio(pr); this.composer.setSize(w, h);
    this.grade.uniforms.uAspect.value = w / h;
  }
  /** per-scene look: bloom strength / threshold / vignette. */
  look({ bloom = 0.4, threshold = 0.9, vig = 0.3, sat = 1.08, con = 1.06, tint } = {}) {
    if (!this.composer) return;
    this.bloom.strength = bloom * (this.quality === 'high' ? 1 : 0.8); this.bloom.threshold = threshold;
    const u = this.grade.uniforms; u.uVig.value = vig; u.uSat.value = sat; u.uCon.value = con;
    u.uTint.value.set(...(tint || [1, 1, 1]));
  }
  render(scene, camera, dt = 0.016) {
    if (!this.enabled || !this.composer) { this.renderer.render(scene, camera); return; }
    this.renderPass.scene = scene; this.renderPass.camera = camera;
    const u = this.grade.uniforms, p = this.params, k = 1 - Math.exp(-dt * 8);
    u.uSpeed.value += (p.speed * (this.quality === 'high' ? 1 : 0.55) - u.uSpeed.value) * k;
    u.uBoost.value += (p.boost - u.uBoost.value) * k;
    u.uHit.value += (p.hit - u.uHit.value) * (1 - Math.exp(-dt * 14));
    this.composer.render(dt);
  }
  dispose() {
    if (this.composer) { this.composer.renderTarget1?.dispose(); this.composer.renderTarget2?.dispose(); this.bloom?.dispose?.(); this.composer = null; }
  }
}
