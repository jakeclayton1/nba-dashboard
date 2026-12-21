// 3D shot arcs: one instanced line template bent into each shot's arc in the vertex shader.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const MAKE = new THREE.Color('#46c8f5');
const MISS = new THREE.Color('#ff7a3d');

let _dotTex = null;
function dotTexture() {
  if (_dotTex) return _dotTex;
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d'); const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.beginPath(); g.arc(16, 16, 16, 0, Math.PI * 2); g.fill();
  return (_dotTex = new THREE.CanvasTexture(c));
}
function hash(i) { let h = (i + 1) * 2654435761 >>> 0; h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13; return (h >>> 0) / 4294967296; }

const PATH_GLSL = `
attribute vec4 iA; // start x, start z, release height, apex height (feet)
attribute vec4 iB; // rim point xyz, made
attribute vec4 iC; // after-rim point xyz, replay order 0..1
uniform float uProg; uniform float uWin; uniform float uReplay;
vec3 pathAt(float t) {
  const float T1 = 0.8;
  vec3 p0 = vec3(iA.x, iA.z, iA.y);
  vec3 p1 = iB.xyz;
  if (t <= T1) {
    float u = t / T1;
    vec3 p = mix(p0, p1, u);
    float mid = 0.5 * (p0.y + p1.y);
    p.y += 4.0 * max(iA.w - mid, 0.0) * u * (1.0 - u);
    return p;
  }
  float u = (t - T1) / (1.0 - T1);
  vec3 p = mix(p1, iC.xyz, u);
  if (iB.w < 0.5) p.y += 4.0 * 1.1 * u * (1.0 - u);
  return p;
}
float localProg() {
  if (uReplay < 0.5) return 1.0;
  return clamp((uProg - iC.w * (1.0 - uWin)) / uWin, 0.0, 1.0);
}
`;

export class ArcScene {
  constructor(container, { onPick } = {}) {
    this.el = container;
    this.onPick = onPick;
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.setClearColor('#0e1320');
    container.appendChild(r.domElement);
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog('#0e1320', 70, 170);
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.3, 400);
    this.controls = new OrbitControls(this.camera, r.domElement);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.08, minDistance: 5, maxDistance: 150, maxPolarAngle: Math.PI / 2 - 0.03 });
    this.controls.addEventListener('change', () => this.dirty = true);
    this.buildCourt();
    this.uniforms = {
      uProg: { value: 0 }, uWin: { value: 0.05 }, uReplay: { value: 0 }, uAlpha: { value: 0.3 },
      uMake: { value: MAKE }, uMiss: { value: MISS }, uPx: { value: 1 },
    };
    this.setView('courtside', false);
    this.bindPick();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();
    this.running = false;
  }

  buildCourt() {
    const g = new THREE.Group();
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(50, 94), new THREE.MeshBasicMaterial({ color: '#141d30' }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0, 41.75);
    const apron = new THREE.Mesh(new THREE.PlaneGeometry(90, 140), new THREE.MeshBasicMaterial({ color: '#0b101b' }));
    apron.rotation.x = -Math.PI / 2; apron.position.set(0, -0.02, 41.75);
    // soft glow under the hoop
    const glowTex = (() => {
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const x = c.getContext('2d'); const gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, 'rgba(70,200,245,0.20)'); gr.addColorStop(1, 'rgba(70,200,245,0)');
      x.fillStyle = gr; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c);
    })();
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false }));
    glow.rotation.x = -Math.PI / 2; glow.position.set(0, 0.005, 6);
    g.add(apron, floor, glow);

    const pts = [];
    const seg = (a, b) => pts.push(a[0], 0.01, a[1], b[0], 0.01, b[1]);
    const poly = (arr) => { for (let i = 1; i < arr.length; i++) seg(arr[i - 1], arr[i]); };
    const arc = (cx, cz, r, a0, a1, n = 48) => { const a = []; for (let i = 0; i <= n; i++) { const t = a0 + (a1 - a0) * i / n; a.push([cx + r * Math.sin(t), cz + r * Math.cos(t)]); } poly(a); };
    const B = -5.25, F = 88.75;
    poly([[-25, B], [25, B], [25, F], [-25, F], [-25, B]]);
    seg([-25, 41.75], [25, 41.75]);
    arc(0, 41.75, 6, 0, Math.PI * 2, 64);
    for (const [hz, dir] of [[0, 1], [83.5, -1]]) {
      const b = hz - 5.25 * dir;
      poly([[-8, b], [-8, hz + 13.75 * dir], [8, hz + 13.75 * dir], [8, b]]);
      arc(0, hz + 13.75 * dir, 6, dir > 0 ? -Math.PI / 2 : Math.PI / 2, dir > 0 ? Math.PI / 2 : 3 * Math.PI / 2);
      arc(0, hz, 4, dir > 0 ? -Math.PI / 2 : Math.PI / 2, dir > 0 ? Math.PI / 2 : 3 * Math.PI / 2, 24);
      const yc = Math.sqrt(23.75 ** 2 - 22 ** 2);
      seg([-22, b], [-22, hz + yc * dir]); seg([22, b], [22, hz + yc * dir]);
      const a = Math.atan2(22, yc);
      if (dir > 0) arc(0, hz, 23.75, -a, a, 64); else arc(0, hz, 23.75, Math.PI - a, Math.PI + a, 64);
    }
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: '#ede6da', transparent: true, opacity: 0.22 })));

    // hoop, backboard, net, stanchion
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.035, 8, 40), new THREE.MeshBasicMaterial({ color: '#ff7a3d' }));
    rim.rotation.x = Math.PI / 2; rim.position.set(0, 10, 0);
    const bb = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(6, 3.5)), new THREE.LineBasicMaterial({ color: '#ede6da', transparent: true, opacity: 0.55 }));
    bb.position.set(0, 11.25, -1.25);
    const bbFill = new THREE.Mesh(new THREE.PlaneGeometry(6, 3.5), new THREE.MeshBasicMaterial({ color: '#9fb4d6', transparent: true, opacity: 0.06, side: THREE.DoubleSide, depthWrite: false }));
    bbFill.position.copy(bb.position);
    const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(2, 1.5)), new THREE.LineBasicMaterial({ color: '#ede6da', transparent: true, opacity: 0.35 }));
    box.position.set(0, 10.75, -1.24);
    const net = [];
    const N = 12;
    for (let i = 0; i < N; i++) {
      const a = i / N * Math.PI * 2, b = (i + 1.5) / N * Math.PI * 2, c = (i - 1.5) / N * Math.PI * 2;
      const top = [0.75 * Math.cos(a), 10, 0.75 * Math.sin(a)];
      net.push(...top, 0.45 * Math.cos(b), 8.4, 0.45 * Math.sin(b));
      net.push(...top, 0.45 * Math.cos(c), 8.4, 0.45 * Math.sin(c));
    }
    const ng = new THREE.BufferGeometry(); ng.setAttribute('position', new THREE.Float32BufferAttribute(net, 3));
    const netL = new THREE.LineSegments(ng, new THREE.LineBasicMaterial({ color: '#ede6da', transparent: true, opacity: 0.35 }));
    const st = new THREE.BufferGeometry(); st.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -9, 0, 12, -9, 0, 12, -9, 0, 11.5, -1.3, 0, 7, -9, 0, 10, -1.3], 3));
    const stand = new THREE.LineSegments(st, new THREE.LineBasicMaterial({ color: '#5d6a84' }));
    g.add(rim, bb, bbFill, box, netL, stand);
    this.scene.add(g);
  }

  setShots(P, idx) {
    this.P = P; this.idx = idx;
    if (this.arcs) { this.scene.remove(this.arcs, this.balls, this.dots); this.arcs.geometry.dispose(); this.balls.geometry.dispose(); this.dots.geometry.dispose(); }
    this.clearPick();
    const list = idx.filter(i => !Number.isNaN(P.dx[i]));
    this.drawn = list;
    const n = list.length;
    const A = new Float32Array(n * 4), Bv = new Float32Array(n * 4), C = new Float32Array(n * 4);
    const dotPos = new Float32Array(n * 3), dotCol = new Float32Array(n * 3);
    for (let j = 0; j < n; j++) {
      const i = list[j];
      const p = shotPath(P, i);
      A.set([p.sx, p.sz, p.h0, p.apex], j * 4);
      Bv.set([...p.rim, P.made[i]], j * 4);
      C.set([...p.after, n > 1 ? j / (n - 1) : 0], j * 4);
      dotPos.set([p.sx, 0.03, p.sz], j * 3);
      const c = P.made[i] ? MAKE : MISS; dotCol.set([c.r, c.g, c.b], j * 3);
    }
    const iA = new THREE.InstancedBufferAttribute(A, 4), iB = new THREE.InstancedBufferAttribute(Bv, 4), iC = new THREE.InstancedBufferAttribute(C, 4);

    const SEG = n > 15000 ? 18 : 28;
    const tpl = new Float32Array(SEG * 2);
    for (let s = 0; s < SEG; s++) { tpl[2 * s] = s / SEG; tpl[2 * s + 1] = (s + 1) / SEG; }
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SEG * 2 * 3), 3));
    geo.setAttribute('aT', new THREE.BufferAttribute(tpl, 1));
    geo.setAttribute('iA', iA); geo.setAttribute('iB', iB); geo.setAttribute('iC', iC);
    geo.instanceCount = n;
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute float aT; uniform float uAlpha; uniform vec3 uMake; uniform vec3 uMiss; varying vec4 vCol;
      ${PATH_GLSL}
      void main() {
        float lp = localProg();
        vec3 p = pathAt(min(aT, lp));
        float vis = (uReplay > 0.5 && lp <= 0.0) ? 0.0 : 1.0;
        float boost = (uReplay > 0.5 && lp < 1.0) ? 3.0 : 1.0;
        // fade where thousands of arcs converge on the rim, and keep rim bounces faint
        float along = aT > 0.8 ? 0.22 : (0.25 + 0.75 * smoothstep(0.0, 0.25, aT)) * (1.0 - 0.7 * smoothstep(0.5, 0.8, aT));
        vCol = vec4(iB.w > 0.5 ? uMake : uMiss, min(1.0, uAlpha * vis * boost * along));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
      fragmentShader: `varying vec4 vCol; void main() { gl_FragColor = vCol; }`,
    });
    this.arcs = new THREE.LineSegments(geo, mat);
    this.arcs.frustumCulled = false;

    const bgeo = new THREE.InstancedBufferGeometry();
    bgeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
    bgeo.setAttribute('iA', iA); bgeo.setAttribute('iB', iB); bgeo.setAttribute('iC', iC);
    bgeo.instanceCount = n;
    const bmat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `uniform vec3 uMake; uniform vec3 uMiss; uniform float uPx; varying vec3 vC; varying float vV;
      ${PATH_GLSL}
      void main() {
        float lp = localProg();
        vV = (uReplay > 0.5 && lp > 0.0 && lp < 1.0) ? 1.0 : 0.0;
        vC = iB.w > 0.5 ? uMake : uMiss;
        vec4 mv = modelViewMatrix * vec4(pathAt(lp), 1.0);
        gl_PointSize = vV * uPx * 260.0 / max(1.0, -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
      fragmentShader: `varying vec3 vC; varying float vV; void main() {
        if (vV < 0.5) discard;
        float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard;
        float a = smoothstep(0.5, 0.1, d);
        gl_FragColor = vec4(mix(vC, vec3(1.0), 0.5), a);
      }`,
    });
    this.balls = new THREE.Points(bgeo, bmat);
    this.balls.frustumCulled = false;

    const dgeo = new THREE.BufferGeometry();
    dgeo.setAttribute('position', new THREE.BufferAttribute(dotPos, 3));
    dgeo.setAttribute('color', new THREE.BufferAttribute(dotCol, 3));
    this.dots = new THREE.Points(dgeo, new THREE.PointsMaterial({ size: n > 8000 ? 0.2 : 0.32, map: dotTexture(), alphaTest: 0.02, vertexColors: true, transparent: true, opacity: n > 8000 ? 0.35 : 0.7, depthWrite: false }));
    this.dots.frustumCulled = false;

    this.uniforms.uAlpha.value = Math.max(0.008, Math.min(0.8, 1.3 / Math.sqrt(Math.max(1, n))));
    this.scene.add(this.dots, this.arcs, this.balls);
    this.stopReplay();
    this.dirty = true;
  }

  // ---- replay ----
  replay() {
    const n = this.drawn?.length || 0; if (!n) return;
    const T = Math.max(6, Math.min(30, n * 0.006)); // seconds
    this.uniforms.uWin.value = Math.min(0.5, 1.1 / T);
    this.uniforms.uReplay.value = 1;
    this.replayT0 = performance.now(); this.replayDur = T * 1000;
    this.replaying = true; this.dirty = true;
    this.onReplay?.(0);
  }
  stopReplay() {
    this.replaying = false; this.uniforms.uReplay.value = 0; this.uniforms.uProg.value = 0; this.dirty = true;
    this.onReplay?.(null);
  }

  // ---- cameras ----
  setView(name, animate = true) {
    const V = {
      courtside: [[27, 15, 37], [0, 5, 9]],
      baseline: [[0, 7.5, -15], [0, 7, 22]],
      overhead: [[0, 62, 17.01], [0, 0, 17]],
      sideline: [[42, 9, 12], [0, 7, 12]],
    }[name] || null;
    if (!V) return;
    const [pos, tgt] = V;
    if (!animate) { this.camera.position.set(...pos); this.controls.target.set(...tgt); this.controls.update(); this.dirty = true; return; }
    this.tween = { t0: performance.now(), from: this.camera.position.clone(), fromT: this.controls.target.clone(), to: new THREE.Vector3(...pos), toT: new THREE.Vector3(...tgt) };
  }

  // ---- picking: tap the floor near a shot's spot ----
  bindPick() {
    const el = this.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
    el.addEventListener('pointerup', e => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      if (moved < 7 && performance.now() - down.t < 600) this.pickAt(e.clientX, e.clientY);
      down = null;
    });
  }
  pickAt(cx, cy) {
    if (!this.drawn?.length) return;
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit)) return;
    const X = hit.x * 10, Y = hit.z * 10;
    const dist = this.camera.position.distanceTo(hit);
    let best = -1, bd = (6 + dist * 0.35) ** 2;
    const P = this.P;
    for (const i of this.drawn) {
      const d = (P.dx[i] - X) ** 2 + (P.dy[i] - Y) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    if (best < 0) { this.clearPick(); this.onPick?.(null); return; }
    this.highlight(best);
    this.onPick?.(best);
  }
  highlight(i) {
    this.clearPick();
    const p = shotPath(this.P, i);
    const pts = [];
    for (let s = 0; s <= 60; s++) pts.push(evalPath(p, s / 60, this.P.made[i]));
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    this.pickLine = new THREE.Line(g, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.95, depthTest: false }));
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.7, 32), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(p.sx, 0.04, p.sz);
    this.pickRing = ring;
    this.scene.add(this.pickLine, ring);
    this.dirty = true;
  }
  clearPick() {
    if (this.pickLine) { this.scene.remove(this.pickLine, this.pickRing); this.pickLine.geometry.dispose(); this.pickLine = null; }
    this.dirty = true;
  }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = w + 'px'; this.renderer.domElement.style.height = h + 'px';
    this.camera.aspect = w / h;
    this.camera.fov = w < h ? 58 : 45;
    this.camera.updateProjectionMatrix();
    this.uniforms.uPx.value = this.renderer.getPixelRatio() * h / 800;
    this.dirty = true;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.renderer.setAnimationLoop(t => this.frame(t));
  }
  stop() { this.running = false; this.renderer.setAnimationLoop(null); }

  frame() {
    const now = performance.now();
    if (this.tween) {
      const k = Math.min(1, (now - this.tween.t0) / 700), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      this.camera.position.lerpVectors(this.tween.from, this.tween.to, e);
      this.controls.target.lerpVectors(this.tween.fromT, this.tween.toT, e);
      if (k >= 1) this.tween = null;
      this.dirty = true;
    }
    if (this.replaying) {
      const k = (now - this.replayT0) / this.replayDur;
      this.uniforms.uProg.value = k;
      this.onReplay?.(Math.min(1, k));
      if (k >= 1.05) this.stopReplay();
      this.dirty = true;
    }
    this.controls.update();
    if (this.dirty) { this.renderer.render(this.scene, this.camera); this.dirty = false; }
  }
}

// CPU twin of the shader path, for the highlighted shot
export function shotPath(P, i) {
  const sx = P.dx[i] / 10, sz = P.dy[i] / 10;
  const d = Math.hypot(sx, sz);
  const cat = P.cat[i];
  const h1 = hash(i), h2 = hash(i + 101), h3 = hash(i + 202);
  let h0 = 7.0 + 0.7 * h1, apex;
  if (cat === 5) { h0 = 9.3; apex = 10.7; }
  else if (cat === 4 || cat === 7) { h0 = 8.3 + 0.4 * h1; apex = 10.6 + 0.08 * d + 0.4 * h2; }
  else if (d > 40) apex = 10 + Math.min(18, 0.2 * d);
  else apex = 11.3 + 0.21 * d + 0.9 * (h2 - 0.5);
  if (d < 2.5 && cat !== 5) apex = Math.max(apex, 11.2);
  const ux = d > 0.3 ? sx / d : 0, uz = d > 0.3 ? sz / d : 1;
  let rim, after;
  if (P.made[i]) {
    rim = [0.12 * (h1 - 0.5), 10.05, 0.12 * (h3 - 0.5)];
    after = [0.15 * (h2 - 0.5), 8.0, 0.15 * (h1 - 0.5)];
  } else {
    const front = h1 < 0.55 ? 1 : -1;
    const ja = (h2 - 0.5) * 1.6;
    const cx = ux * Math.cos(ja) - uz * Math.sin(ja), cz = ux * Math.sin(ja) + uz * Math.cos(ja);
    rim = [front * cx * 0.72, 10.15, front * cz * 0.72];
    const jb = (h3 - 0.5) * 1.8, len = 1.8 + 3.2 * h3;
    const bx = cx * Math.cos(jb) - cz * Math.sin(jb), bz = cx * Math.sin(jb) + cz * Math.cos(jb);
    after = [rim[0] + front * bx * len, 7.4, rim[2] + front * bz * len];
  }
  return { sx, sz, h0, apex, rim, after };
}
function evalPath(p, t, made) {
  const T1 = 0.8;
  if (t <= T1) {
    const u = t / T1;
    const x = p.sx + (p.rim[0] - p.sx) * u, z = p.sz + (p.rim[2] - p.sz) * u;
    const mid = 0.5 * (p.h0 + p.rim[1]);
    const y = p.h0 + (p.rim[1] - p.h0) * u + 4 * Math.max(p.apex - mid, 0) * u * (1 - u);
    return new THREE.Vector3(x, y, z);
  }
  const u = (t - T1) / (1 - T1);
  const v = new THREE.Vector3(...p.rim).lerp(new THREE.Vector3(...p.after), u);
  if (!made) v.y += 4 * 1.1 * u * (1 - u);
  return v;
}
