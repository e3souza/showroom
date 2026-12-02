import * as THREE from "three";
import { OrbitControls } from "./vendor/OrbitControls.js";
import { RoomEnvironment } from "./vendor/RoomEnvironment.js";
import { Reflector } from "./vendor/Reflector.js";
import { toCreasedNormals } from "./vendor/BufferGeometryUtils.js";

// No arquivo, a cena vem embutida; na página hospedada (link), o carregador a baixa e deixa em __PS_SCENE__.
const D = globalThis.__PS_SCENE__ ?? JSON.parse(document.getElementById("ps-scene").textContent);
const stage = document.getElementById("stage");
// Placa de inox do cadastro: imagem (o SVG dentro de <img> não executa nada); clique amplia e reduz.
const plate = document.getElementById("plate");
if (D.plate && plate) {
  plate.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(D.plate);
  plate.hidden = false;
  plate.onclick = () => plate.classList.toggle("big");
}
const probe = document.createElement("canvas");
if (!probe.getContext("webgl2")) throw new Error("WebGL2 indisponível");

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(stage.clientWidth, stage.clientHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.8;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(D.background);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.9 * (D.envShine ?? D.ambient);
if (D.exposure != null && D.exposure !== 0.5) stage.style.filter = "brightness(" + Math.pow(2, (D.exposure - 0.5) * 2).toFixed(3) + ")";
pmrem.dispose();

const C = new THREE.Vector3().fromArray(D.center), R = Math.max(D.radius, 1);
scene.add(new THREE.HemisphereLight(0xffffff, 0x283040, 2.2 * D.ambient));
const head = new THREE.DirectionalLight(0xffffff, 0.7);
scene.add(head);
const key = new THREE.DirectionalLight(0xfff4e6, 1.9);
key.position.set(C.x + R * 1.3, C.y + R * 2.6, C.z + R * 1.0);
key.target.position.copy(C);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -R * 1.6, right: R * 1.6, top: R * 1.6, bottom: -R * 1.6, near: R * 0.2, far: R * 7 });
key.shadow.bias = -0.0004; key.shadow.normalBias = R * 0.004; key.shadow.radius = 5;
const rim = new THREE.DirectionalLight(0xbcd2ff, 0.9);
rim.position.set(C.x - R * 2, C.y + R * 1.2, C.z - R * 1.8);
scene.add(key, key.target, rim);

const f32 = (b64) => { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Float32Array(u.buffer); };
const nodes = D.nodes.map((n) => {
  let g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(f32(n.pos), 3));
  g = toCreasedNormals(g, Math.PI / 6);
  g.computeBoundingBox();
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: n.color, metalness: 0.75, roughness: 0.42 }));
  mesh.castShadow = true; mesh.receiveShadow = true;
  const group = new THREE.Group(); group.add(mesh); scene.add(group);
  return { group, box: g.boundingBox, offset: new THREE.Vector3().fromArray(n.offset), delay: n.delay };
});

// Chão espelhado que se funde ao fundo (o mesmo do Showroom).
const lin = (c) => new THREE.Vector3(c.r, c.g, c.b);
const bg = new THREE.Color(D.background);
// Centro do chão um pouco mais claro que o fundo: a mistura vem pronta em sRGB (igual ao Showroom), a cor fica linear aqui.
const edge = lin(bg.clone()), core = lin(new THREE.Color(D.floorCore));
const radius = R * 6;
const base = Reflector.ReflectorShader;
const shader = {
  name: "ShowroomFloor",
  uniforms: THREE.UniformsUtils.clone(base.uniforms),
  vertexShader: base.vertexShader.replace("varying vec4 vUv;", "varying vec4 vUv;\nvarying vec2 vPlane;").replace("vUv = textureMatrix", "vPlane = position.xy;\n\t\t\tvUv = textureMatrix"),
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform vec3 edgeColor; uniform vec3 coreColor; uniform float radius; uniform float shine; uniform float reach;
    varying vec4 vUv; varying vec2 vPlane;
    #include <logdepthbuf_pars_fragment>
    void main() {
      #include <logdepthbuf_fragment>
      vec3 refl = texture2DProj( tDiffuse, vUv ).rgb;
      float d = length( vPlane ) / radius;
      vec3 ground = mix( coreColor, edgeColor, smoothstep( 0.1, 0.62, d ) );
      float k = shine * ( 1.0 - smoothstep( 0.05 + 0.5 * reach, 0.5 + 0.5 * reach, d ) );
      gl_FragColor = vec4( ground + refl * k, 1.0 );
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};
shader.uniforms.edgeColor = { value: edge };
shader.uniforms.coreColor = { value: core };
shader.uniforms.radius = { value: radius };
shader.uniforms.shine = { value: D.shine };
shader.uniforms.reach = { value: D.reach ?? 0 };
const mirror = new Reflector(new THREE.CircleGeometry(radius, 96), { textureWidth: 1024, textureHeight: 1024, clipBias: 0.003, shader });
mirror.rotation.x = -Math.PI / 2;
mirror.material.toneMapped = false;
const catcher = new THREE.Mesh(new THREE.CircleGeometry(radius, 64), new THREE.ShadowMaterial({ opacity: 0.6 }));
catcher.rotation.x = -Math.PI / 2; catcher.receiveShadow = true; catcher.renderOrder = 2;
scene.add(mirror, catcher);

// Câmera e vistas.
const camera = new THREE.PerspectiveCamera(38, stage.clientWidth / Math.max(stage.clientHeight, 1), R / 100, R * 100);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.target.copy(C); controls.autoRotateSpeed = 0.8;
const DIRS = { iso: [1, 1, 1], frente: [0, 0, 1], traseira: [0, 0, -1], direita: [1, 0, 0], esquerda: [-1, 0, 0], superior: [0, 1, 1e-4] };
const fit = (r) => { const fov = camera.fov * Math.PI / 180, h = 2 * Math.atan(Math.tan(fov / 2) * camera.aspect); return r / Math.sin(Math.min(fov, h) / 2) * 1.05; };
const tmp = new THREE.Vector3();
const current = () => { const b = new THREE.Box3(); for (const n of nodes) b.union(n.box.clone().translate(n.group.position)); return b; };
let anim = null;
const goView = (name, instant) => {
  const b = current(), mid = b.getCenter(new THREE.Vector3()), r = Math.max(b.getSize(tmp).length() / 2, R * 0.2);
  const dir = new THREE.Vector3(...DIRS[name]).normalize();
  const p1 = mid.clone().add(dir.multiplyScalar(fit(r)));
  if (instant) { camera.position.copy(p1); controls.target.copy(mid); return; }
  anim = { p0: camera.position.clone(), p1, t0: controls.target.clone(), t1: mid, k: 0 };
  document.querySelectorAll("[data-view]").forEach((b) => b.classList.toggle("on", b.dataset.view === name));
};
goView("iso", true);

// Explosão: a mesma do app (cada peça sai na sua vez, com aceleração suave).
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const progress = (t, d) => ease(Math.min(Math.max((t - d) / 0.6, 0), 1));
let T = 0, dir = 1, running = false;
const label = document.getElementById("label"), play = document.getElementById("play"), scrub = document.getElementById("scrub");
const apply = () => {
  for (const n of nodes) n.group.position.copy(n.offset).multiplyScalar(progress(T, n.delay));
  let y = Infinity; for (const n of nodes) y = Math.min(y, n.box.min.y + n.group.position.y);
  if (!Number.isFinite(y)) y = 0;
  mirror.position.set(C.x, y - R * 0.004, C.z); catcher.position.set(C.x, y - R * 0.002, C.z);
  scrub.value = String(Math.round(T * 1000));
  label.textContent = T <= 0.001 ? "Montada" : T >= 0.999 ? "Explodida" : "Explosão " + Math.round(T * 100) + "%";
  play.textContent = running ? "❚❚ Pausar" : T >= 1 ? "▶ Montar" : "▶ Explodir";
};
apply();
play.onclick = () => { if (running) running = false; else { dir = T >= 1 ? -1 : 1; running = true; } apply(); };
scrub.oninput = () => { running = false; T = Number(scrub.value) / 1000; apply(); };
document.querySelectorAll("[data-view]").forEach((b) => (b.onclick = () => goView(b.dataset.view)));
const spin = document.getElementById("spin");
spin.onclick = () => { controls.autoRotate = !controls.autoRotate; spin.setAttribute("aria-pressed", String(controls.autoRotate)); };
renderer.domElement.addEventListener("pointerdown", () => { anim = null; });

addEventListener("resize", () => {
  camera.aspect = stage.clientWidth / Math.max(stage.clientHeight, 1); camera.updateProjectionMatrix();
  renderer.setSize(stage.clientWidth, stage.clientHeight);
});
let last = performance.now();
renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (running) { T += dir * dt * 0.28; if (T >= 1 || T <= 0) { T = Math.min(1, Math.max(0, T)); running = false; } apply(); }
  if (anim) {
    anim.k = Math.min(1, anim.k + dt / 0.6); const e = ease(anim.k);
    camera.position.lerpVectors(anim.p0, anim.p1, e); controls.target.lerpVectors(anim.t0, anim.t1, e);
    if (anim.k >= 1) anim = null;
  }
  controls.update();
  head.position.copy(camera.position);
  renderer.render(scene, camera);
});
