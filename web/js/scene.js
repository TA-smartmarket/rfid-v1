// Tampilan 3D: troli kawat, bola barang, label samping dengan garis penunjuk.
// Menerima view model dari main.js; tidak tahu apa-apa soal serial/protokol.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { BASKET, layoutItems } from './layout.js';
import { placeColumn, splitSides, pinFromPixels, pinToPixels, nearestSide, leaderPath } from './labels.js';
import { escapeHtml } from './format.js';

const BASKET_Y = 0.5;               // Tinggi alas keranjang dari lantai.
const DROP_HEIGHT = 0.75;           // Bola baru jatuh dari atas keranjang.
const SPRING_K = 70;
const SPRING_C = 9;
const LABEL_MARGIN = 28;            // Jarak kolom label dari tepi troli (px).
const DRAG_START_PX = 5;            // Geser lebih dari ini = memindah kartu; kurang = klik.

const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// Warna adegan dari token Monolith (vendor/monolith/colors.css): troli monokrom,
// warna hanya untuk status (scan menunggu = info, peringatan = danger).
// Nilai cadangan dipakai bila halaman tidak memuat token.
function scenePalette() {
  const css = typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement) : null;
  const token = (name, fallback) => css?.getPropertyValue(name).trim() || fallback;
  return {
    chrome: token('--c-fg-1', '#c8ced6'),
    frame: token('--c-fg-2', '#9aa3ad'),
    grip: token('--c-fg-0', '#2563eb'),
    glass: token('--c-line-4', '#94a3b8'),
    tire: token('--c-bg-4', '#1f2937'),
    hub: token('--c-fg-1', '#d1d5db'),
    grid: token('--c-line-4', '#888888'),
    rim: token('--c-fg-1', '#9ec5ff'),
    info: token('--status-info', '#60a5fa'),
    danger: token('--status-danger', '#dc2626'),
  };
}

// Kumpulan batang silinder digambar sebagai satu InstancedMesh.
class BarBuilder {
  constructor() {
    this.bars = [];
  }

  add(a, b, radius) {
    this.bars.push({ a: new THREE.Vector3(...a), b: new THREE.Vector3(...b), radius });
  }

  build(material) {
    const geo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, false);
    const mesh = new THREE.InstancedMesh(geo, material, this.bars.length);
    const up = new THREE.Vector3(0, 1, 0);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const mid = new THREE.Vector3();
    const dir = new THREE.Vector3();
    this.bars.forEach((bar, i) => {
      dir.subVectors(bar.b, bar.a);
      const len = dir.length();
      q.setFromUnitVectors(up, dir.normalize());
      mid.addVectors(bar.a, bar.b).multiplyScalar(0.5);
      s.set(bar.radius, len, bar.radius);
      m.compose(mid, q, s);
      mesh.setMatrixAt(i, m);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
}

function buildTrolley(palette) {
  const group = new THREE.Group();
  const { width: W, depth: D, height: H } = BASKET;
  const x0 = -W / 2;
  const x1 = W / 2;
  const z0 = -D / 2;
  const z1 = D / 2;
  const y0 = BASKET_Y;
  const y1 = BASKET_Y + H;
  const wire = new BarBuilder();
  const frame = new BarBuilder();

  const rect = (y, r, b = wire) => {
    b.add([x0, y, z0], [x1, y, z0], r);
    b.add([x0, y, z1], [x1, y, z1], r);
    b.add([x0, y, z0], [x0, y, z1], r);
    b.add([x1, y, z0], [x1, y, z1], r);
  };
  rect(y1, 0.011, frame);
  rect(y0, 0.008, frame);
  rect(y0 + H * 0.35, 0.0045);
  rect(y0 + H * 0.7, 0.0045);
  for (let x = x0; x <= x1 + 1e-6; x += W / 15) {
    wire.add([x, y0, z0], [x, y1, z0], 0.0035);
    wire.add([x, y0, z1], [x, y1, z1], 0.0035);
    wire.add([x, y0, z0], [x, y0, z1], 0.0035);       // alas
  }
  for (let z = z0; z <= z1 + 1e-6; z += D / 10) {
    wire.add([x0, y0, z], [x0, y1, z], 0.0035);
    wire.add([x1, y0, z], [x1, y1, z], 0.0035);
    wire.add([x0, y0, z], [x1, y0, z], 0.0035);       // alas
  }

  // Rangka bawah, tiang, dan pegangan (sisi -x).
  const yRail = 0.13;
  const hx = x0 - 0.13;
  const hy = y1 + 0.12;
  for (const z of [z0 + 0.03, z1 - 0.03]) {
    frame.add([x0 - 0.04, yRail, z], [x1 - 0.02, yRail, z], 0.012);   // rel bawah
    frame.add([x0 - 0.04, yRail, z], [x0, y0, z], 0.012);             // tiang belakang
    frame.add([x0, y0, z], [hx, hy, z], 0.012);                        // lengan pegangan
    frame.add([x1 - 0.02, yRail, z], [x1 - 0.12, y0, z], 0.01);       // penyangga depan
  }
  // Rak bawah sederhana.
  for (let x = x0; x <= x1 - 0.02; x += W / 7) frame.add([x, yRail, z0 + 0.03], [x, yRail, z1 - 0.03], 0.004);

  const chrome = new THREE.MeshStandardMaterial({ color: palette.chrome, metalness: 0.85, roughness: 0.28 });
  const frameMat = new THREE.MeshStandardMaterial({ color: palette.frame, metalness: 0.8, roughness: 0.35 });
  group.add(wire.build(chrome));
  group.add(frame.build(frameMat));

  const grip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.02, 0.02, D + 0.06, 20),
    new THREE.MeshStandardMaterial({ color: palette.grip, roughness: 0.5 }),
  );
  grip.rotation.x = Math.PI / 2;
  grip.position.set(hx, hy, 0);
  grip.castShadow = true;
  group.add(grip);

  // Alas transparen agar bola tampak bertumpu.
  const floor = new THREE.Mesh(
    new THREE.BoxGeometry(W, 0.006, D),
    new THREE.MeshStandardMaterial({ color: palette.glass, transparent: true, opacity: 0.22, roughness: 0.6 }),
  );
  floor.position.set(0, y0 - 0.004, 0);
  floor.receiveShadow = true;
  group.add(floor);

  // Roda kastor.
  const tire = new THREE.MeshStandardMaterial({ color: palette.tire, roughness: 0.85 });
  const hub = new THREE.MeshStandardMaterial({ color: palette.hub, metalness: 0.6, roughness: 0.3 });
  const wheelGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.03, 24);
  const hubGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.034, 12);
  const forkGeo = new THREE.BoxGeometry(0.03, 0.07, 0.045);
  for (const x of [x0 + 0.02, x1 - 0.06]) {
    for (const z of [z0 + 0.03, z1 - 0.03]) {
      const w = new THREE.Mesh(wheelGeo, tire);
      w.rotation.x = Math.PI / 2;
      w.position.set(x, 0.045, z);
      w.castShadow = true;
      const h = new THREE.Mesh(hubGeo, hub);
      h.rotation.x = Math.PI / 2;
      h.position.copy(w.position);
      const f = new THREE.Mesh(forkGeo, frameMat);
      f.position.set(x, 0.1, z);
      group.add(w, h, f);
    }
  }

  return { group, handleTop: new THREE.Vector3(hx, hy + 0.03, 0) };
}

export class TrolleyScene {
  constructor({ container, overlay, onHover, onSelect }) {
    this.container = container;
    this.overlay = overlay;          // Elemen untuk label HTML + SVG garis.
    this.onHover = onHover ?? (() => {});
    this.onSelect = onSelect ?? (() => {});
    this.items = new Map();          // uid -> { mesh, label, vel, target, leaving, ... }
    this.suppressClickUid = null;    // Kartu yang baru selesai digeser: klik berikutnya diabaikan.
    this.pending = null;
    this.highlightUid = null;
    this.showLabels = true;
    this.compactLabels = false;
    this.trolleyInfo = { id: '—', html: '' };
    this.clock = new THREE.Clock();
    this.reduced = reducedMotion();

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.setAttribute('aria-label', 'Tampilan 3D troli dan barang');
    this.renderer.domElement.setAttribute('role', 'img');
    container.prepend(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.05, 50);
    this.camera.position.set(1.15, 1.55, 2.05);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, BASKET_Y + 0.12, 0);
    this.controls.enableDamping = true;
    this.controls.minDistance = 0.9;
    this.controls.maxDistance = 5;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.autoRotateSpeed = 0.6;
    this.controls.update();

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(1.6, 3.2, 1.4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -1.5;
    sun.shadow.camera.right = 1.5;
    sun.shadow.camera.top = 1.5;
    sun.shadow.camera.bottom = -1.5;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.01;
    this.scene.add(sun);
    this.palette = scenePalette();
    const rim = new THREE.DirectionalLight(this.palette.rim, 0.7);
    rim.position.set(-2, 1.5, -2);
    this.scene.add(rim);

    const ground = new THREE.Mesh(new THREE.CircleGeometry(3, 64), new THREE.ShadowMaterial({ opacity: 0.22 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);
    this.grid = new THREE.GridHelper(6, 30, this.palette.grid, this.palette.grid);
    this.grid.material.transparent = true;
    this.grid.material.opacity = 0.35;
    this.scene.add(this.grid);

    const trolley = buildTrolley(this.palette);
    this.scene.add(trolley.group);
    this.handleTop = trolley.handleTop;
    this.basketOrigin = new THREE.Vector3(0, BASKET_Y, 0);

    this.sphereGeo = new THREE.SphereGeometry(1, 40, 24);
    this.ghost = new THREE.Mesh(this.sphereGeo, new THREE.MeshStandardMaterial({
      color: this.palette.info, transparent: true, opacity: 0.35, roughness: 0.2, emissive: this.palette.info, emissiveIntensity: 0.4,
    }));
    this.ghost.visible = false;
    this.ghost.scale.setScalar(0.06);
    this.ghost.position.set(0, BASKET_Y + BASKET.height + 0.22, 0);
    this.scene.add(this.ghost);
    this.ghostRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.1, 0.004, 8, 64),
      new THREE.MeshBasicMaterial({ color: this.palette.info, transparent: true, opacity: 0.8 }),
    );
    this.ghostRing.rotation.x = Math.PI / 2;
    this.ghostRing.visible = false;
    this.scene.add(this.ghostRing);

    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.classList.add('leaders');
    this.svg.setAttribute('aria-hidden', 'true');
    overlay.append(this.svg);
    this.trolleyTag = document.createElement('div');
    this.trolleyTag.className = 'trolley-tag';
    overlay.append(this.trolleyTag);
    this.pendingTag = document.createElement('div');
    this.pendingTag.className = 'pending-tag';
    this.pendingTag.hidden = true;
    overlay.append(this.pendingTag);

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.pointerInside = false;
    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      this.pointerInside = true;
    });
    canvas.addEventListener('pointerleave', () => {
      this.pointerInside = false;
      this.setHover(null);
    });
    let downAt = null;
    canvas.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY }; });
    canvas.addEventListener('pointerup', (e) => {
      // Klik (bukan seret kamera) memilih bola.
      if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 5) {
        const uid = this.pick();
        if (uid) this.onSelect(uid);
      }
      downAt = null;
    });

    this.resize = this.resize.bind(this);
    new ResizeObserver(this.resize).observe(container);
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Layar sempit: mundurkan kamera agar troli + label muat.
    this.camera.fov = w / h < 1 ? 50 : 38;
    this.camera.updateProjectionMatrix();
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    this.width = w;
    this.height = h;
  }

  setAutoRotate(on) {
    this.controls.autoRotate = on && !this.reduced;
  }

  resetView() {
    this.camera.position.set(1.15, 1.55, 2.05);
    this.controls.target.set(0, BASKET_Y + 0.12, 0);
    this.controls.update();
  }

  setHover(uid) {
    if (uid === this.hoverUid) return;
    this.hoverUid = uid;
    this.onHover(uid);
  }

  setHighlight(uid) {
    this.highlightUid = uid;
  }

  pick() {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const meshes = [...this.items.values()].filter((it) => !it.leaving).map((it) => it.mesh);
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    return hit ? hit.object.userData.uid : null;
  }

  // vm.items: [{ uid, radius, color, labelHtml, variant: 'item'|'loose', alert: bool }]
  // vm.pending: { uid, mode: 'add'|'remove'|'scan-out', name, color, remainingMs } | null
  // vm.trolley: { html }
  update(vm) {
    const layoutInput = vm.items.map((i) => ({ uid: i.uid, radius: i.radius }));
    const layoutKey = JSON.stringify(layoutInput);
    if (layoutKey !== this.layoutKey) {
      this.layoutKey = layoutKey;
      this.positions = layoutItems(layoutInput);
    }
    const { positions } = this;
    const seen = new Set();
    for (const data of vm.items) {
      seen.add(data.uid);
      const pos = positions.get(data.uid);
      let it = this.items.get(data.uid);
      if (!it || it.leaving) {
        if (it) this.disposeItem(it);
        it = this.createItem(data, pos);
        this.items.set(data.uid, it);
      }
      it.target.set(pos.x, BASKET_Y + pos.y, pos.z);
      it.radius = pos.radius;
      it.alert = Boolean(data.alert);
      if (it.color !== data.color) {
        it.color = data.color;
        it.mesh.material.color.set(data.color);
      }
      if (it.labelHtml !== data.labelHtml) {
        it.labelHtml = data.labelHtml;
        it.label.innerHTML = data.labelHtml;
        it.size = null;
      }
      it.label.classList.toggle('alert', it.alert);
      it.label.classList.toggle('loose', data.variant === 'loose');
    }
    for (const [uid, it] of this.items) {
      if (!seen.has(uid) && !it.leaving) {
        it.leaving = true;
        it.leaveT = 0;
        it.label.classList.add('leaving');
        it.line.classList.add('leaving');
      }
    }
    this.pending = vm.pending ? { ...vm.pending, receivedAt: performance.now() } : null;
    if (vm.pending) {
      this.pendingTag.hidden = false;
      const secs = Math.ceil(vm.pending.remainingMs / 1000);
      const title = { remove: 'MENUNGGU BARANG DIANGKAT', 'scan-out': 'BERAT TURUN · SCAN BARANG YANG DIANGKAT' }[
        vm.pending.mode] ?? 'MENUNGGU BARANG MASUK';
      // scan-out: uid null, name berisi kandidat; banner berjangkar ke troli.
      const detail = vm.pending.uid ? `${vm.pending.name} · ${vm.pending.uid}` : vm.pending.name;
      const html = `<b>${title}</b><span>${escapeHtml(detail)}</span><span class="count">${secs} dtk</span>`;
      if (html !== this.pendingHtml) {
        this.pendingHtml = html;
        this.pendingTag.innerHTML = html;
        this.pendingSize = null;
      }
      this.ghost.material.color.set(vm.pending.color);
    } else {
      this.pendingTag.hidden = true;
      this.pendingHtml = null;
    }
    if (vm.trolley.html !== this.trolleyHtml) {
      this.trolleyHtml = vm.trolley.html;
      this.trolleyTag.innerHTML = vm.trolley.html;
      this.trolleySize = null;
    }
  }

  createItem(data, pos) {
    const material = data.variant === 'loose'
      ? new THREE.MeshStandardMaterial({ color: data.color, transparent: true, opacity: 0.45, roughness: 0.9 })
      : new THREE.MeshPhysicalMaterial({ color: data.color, roughness: 0.32, clearcoat: 0.6, clearcoatRoughness: 0.25 });
    const mesh = new THREE.Mesh(this.sphereGeo, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.uid = data.uid;
    const start = new THREE.Vector3(pos.x, BASKET_Y + Math.max(DROP_HEIGHT, pos.y + 0.4), pos.z);
    if (this.reduced) start.set(pos.x, BASKET_Y + pos.y, pos.z);
    mesh.position.copy(start);
    mesh.scale.setScalar(pos.radius);
    this.scene.add(mesh);

    const label = document.createElement('div');
    label.className = 'item-label';
    label.dataset.uid = data.uid;
    label.addEventListener('pointerenter', () => this.setHover(data.uid));
    label.addEventListener('pointerleave', () => this.setHover(null));
    label.addEventListener('click', () => {
      // Klik yang mengakhiri penggeseran tidak memilih barang.
      if (this.suppressClickUid === data.uid) {
        this.suppressClickUid = null;
        return;
      }
      this.onSelect(data.uid);
    });
    label.addEventListener('pointerdown', (e) => this.startLabelDrag(e, data.uid));
    label.addEventListener('dblclick', () => this.unpinLabel(data.uid));
    this.overlay.append(label);
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    line.classList.add('leader');
    line.style.stroke = data.color;
    this.svg.append(line);
    return {
      uid: data.uid, mesh, label, line, color: data.color, labelHtml: null,
      target: new THREE.Vector3().copy(start), vel: new THREE.Vector3(),
      radius: pos.radius, leaving: false, leaveT: 0, bornT: 0, alert: false,
      side: null,
      box: null,   // Posisi kartu terakhir di layar { x, y, w, h }.
      pin: null,   // Sematan dari pengguna { fx, fy } (fraksi overlay), atau null.
    };
  }

  // Kartu label dapat digeser (murni tampilan). Overlay terpisah dari canvas, jadi kamera
  // tidak ikut berputar. Posisi sematan hilang saat barang keluar atau halaman dimuat ulang.
  startLabelDrag(e, uid) {
    const it = this.items.get(uid);
    if (!it || e.button !== 0 || !it.box) return;
    const { label } = it;
    const start = { x: e.clientX, y: e.clientY, box: { ...it.box } };
    let moved = false;
    label.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) <= DRAG_START_PX) return;
      moved = true;
      label.classList.add('dragging');
      const { w, h } = start.box;
      it.pin = pinFromPixels(start.box.x + dx, start.box.y + dy, w, h, this.width, this.height);
    };
    const end = () => {
      label.removeEventListener('pointermove', move);
      label.removeEventListener('pointerup', end);
      label.removeEventListener('pointercancel', end);
      label.classList.remove('dragging');
      if (moved) this.suppressClickUid = uid;
    };
    label.addEventListener('pointermove', move);
    label.addEventListener('pointerup', end);
    label.addEventListener('pointercancel', end);
  }

  unpinLabel(uid) {
    const it = this.items.get(uid);
    if (it) it.pin = null;
  }

  disposeItem(it) {
    this.scene.remove(it.mesh);
    it.mesh.material.dispose();
    it.label.remove();
    it.line.remove();
  }

  frame() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;
    this.controls.update();

    if (this.pointerInside) this.setHover(this.pick());

    for (const [uid, it] of this.items) {
      if (it.leaving) {
        it.leaveT += dt;
        const k = Math.min(1, it.leaveT / 0.45);
        it.mesh.scale.setScalar(it.radius * (1 - k));
        it.mesh.position.y += dt * 0.6;
        if (k >= 1) {
          this.disposeItem(it);
          this.items.delete(uid);
        }
        continue;
      }
      it.bornT += dt;
      if (this.reduced) {
        it.mesh.position.copy(it.target);
      } else {
        // Pegas teredam: jatuh, sedikit memantul, lalu diam.
        const acc = new THREE.Vector3().subVectors(it.target, it.mesh.position).multiplyScalar(SPRING_K)
          .addScaledVector(it.vel, -SPRING_C);
        it.vel.addScaledVector(acc, dt);
        it.mesh.position.addScaledVector(it.vel, dt);
      }
      const active = uid === this.highlightUid || uid === this.hoverUid;
      const removing = this.pending?.mode === 'remove' && this.pending.uid === uid;
      const pulse = removing ? 1 + 0.08 * Math.sin(t * 8) : 1;
      const grow = Math.min(1, it.bornT / 0.25);
      it.mesh.scale.setScalar(it.radius * pulse * (active ? 1.08 : 1) * (0.4 + 0.6 * grow));
      const mat = it.mesh.material;
      if (mat.emissive) {
        mat.emissive.set(it.alert ? this.palette.danger : (active || removing ? it.color : 0x000000));
        mat.emissiveIntensity = it.alert ? 0.35 + 0.25 * Math.sin(t * 5) : active ? 0.35 : removing ? 0.5 : 0;
      }
      it.label.classList.toggle('active', active);
      it.label.classList.toggle('removing', removing);
    }

    const pend = this.pending;
    const showGhost = pend && pend.mode === 'add';
    this.ghost.visible = Boolean(showGhost);
    this.ghostRing.visible = Boolean(pend);
    if (showGhost) {
      const s = 0.06 + 0.008 * Math.sin(t * 4);
      this.ghost.scale.setScalar(s);
      this.ghost.position.y = BASKET_Y + BASKET.height + 0.22 + 0.02 * Math.sin(t * 2);
      this.ghost.material.opacity = 0.25 + 0.15 * (0.5 + 0.5 * Math.sin(t * 4));
    }
    if (pend) {
      const frac = Math.max(0, pend.remainingMs - (performance.now() - pend.receivedAt)) / 10000;
      const target = pend.mode === 'remove' ? this.items.get(pend.uid)?.mesh.position : this.ghost.position;
      if (target) this.ghostRing.position.copy(target);
      const ringR = pend.mode === 'remove' ? (this.items.get(pend.uid)?.radius ?? 0.06) * 1.6 : 0.1;
      this.ghostRing.scale.setScalar(ringR / 0.1);
      this.ghostRing.material.opacity = 0.3 + 0.6 * frac;
      this.ghostRing.rotation.z = t;
    }

    this.renderer.render(this.scene, this.camera);
    this.layoutLabels();
  }

  project(v) {
    const p = v.clone().project(this.camera);
    return { x: (p.x * 0.5 + 0.5) * this.width, y: (-p.y * 0.5 + 0.5) * this.height, behind: p.z > 1 };
  }

  // Label di dua kolom (kiri/kanan troli) dengan garis ke bola.
  layoutLabels() {
    const live = [...this.items.values()];
    // Baca ukuran tag dulu (sebelum ada penulisan transform) dan simpan.
    this.trolleySize ??= { w: this.trolleyTag.offsetWidth, h: this.trolleyTag.offsetHeight };
    if (!this.pendingTag.hidden) {
      this.pendingSize ??= { w: this.pendingTag.offsetWidth, h: this.pendingTag.offsetHeight };
    }
    // Batas troli di layar dari 8 sudut keranjang.
    let minX = Infinity;
    let maxX = -Infinity;
    for (const x of [-BASKET.width / 2, BASKET.width / 2]) {
      for (const y of [BASKET_Y, BASKET_Y + BASKET.height]) {
        for (const z of [-BASKET.depth / 2, BASKET.depth / 2]) {
          const p = this.project(new THREE.Vector3(x, y, z));
          minX = Math.min(minX, p.x);
          maxX = Math.max(maxX, p.x);
        }
      }
    }
    const centerX = (minX + maxX) / 2;
    const allPoints = live.map((it) => ({ it, ...this.project(it.mesh.position) }));
    // Kartu yang disematkan pengguna tidak ikut penataan kolom.
    const points = allPoints.filter((p) => !p.it.pin);
    const pinned = allPoints.filter((p) => p.it.pin);
    for (const p of allPoints) {
      p.it.label.style.display = this.showLabels ? '' : 'none';
      p.it.line.style.display = this.showLabels ? '' : 'none';
    }
    if (this.showLabels) {
      const compact = this.compactLabels || live.length > 12 || this.width < 640;
      if (compact !== this.lastCompact) {
        this.lastCompact = compact;
        this.overlay.classList.toggle('compact', compact);
        for (const it of live) it.size = null;
      }
      for (const p of pinned) {
        if (!p.it.size) p.it.size = { w: p.it.label.offsetWidth || 160, h: p.it.label.offsetHeight || 40 };
      }
      // Ukur hanya label yang isinya berubah; membaca ukuran setiap frame
      // di sela penulisan transform memaksa reflow berulang.
      for (const p of points) {
        if (!p.it.size) p.it.size = { w: p.it.label.offsetWidth || 160, h: p.it.label.offsetHeight || 40 };
      }
      const { left, right } = splitSides(points, centerX);
      const narrow = this.width < 640;
      const place = (list, side) => {
        const entries = list.map((p) => ({ id: p.it.uid, y: p.y, h: p.it.size.h, p }));
        const ys = placeColumn(entries, 8, this.height - 8, 6);
        for (const e of entries) {
          const { it } = e.p;
          const { w } = it.size;
          let lx = side === 'left' ? minX - LABEL_MARGIN - w : maxX + LABEL_MARGIN;
          lx = Math.max(6, Math.min(this.width - w - 6, lx));
          if (narrow) lx = side === 'left' ? 6 : this.width - w - 6;
          const ly = ys.get(e.id);
          it.label.style.transform = `translate(${lx}px, ${ly - e.h / 2}px)`;
          it.box = { x: lx, y: ly - e.h / 2, w, h: e.h };
          it.line.setAttribute('d', leaderPath({ x: e.p.x, y: e.p.y, r: this.radiusOnScreen(it) }, it.box, side));
          it.label.classList.toggle('side-left', side === 'left');
        }
      };
      place(left, 'left');
      place(right, 'right');
      for (const p of pinned) {
        const { it } = p;
        const { w, h } = it.size;
        const { x, y } = pinToPixels(it.pin, w, h, this.width, this.height);
        it.label.style.transform = `translate(${x}px, ${y}px)`;
        it.box = { x, y, w, h };
        const side = nearestSide(p.x, it.box);
        it.line.setAttribute('d', leaderPath({ x: p.x, y: p.y, r: this.radiusOnScreen(it) }, it.box, side));
        it.label.classList.toggle('side-left', side === 'left');
      }
    }

    const tag = this.project(this.handleTop);
    const { w: tw, h: th } = this.trolleySize;
    const tx = Math.max(6, Math.min(this.width - tw - 6, tag.x - tw / 2));
    const ty = Math.max(6, tag.y - th - 14);
    this.trolleyTag.style.transform = `translate(${tx}px, ${ty}px)`;

    if (!this.pendingTag.hidden) {
      const anchor = this.pending?.mode === 'remove'
        ? this.items.get(this.pending.uid)?.mesh.position ?? this.ghost.position
        : this.ghost.position;
      const p = this.project(anchor.clone().add(new THREE.Vector3(0, 0.12, 0)));
      const { w: pw, h: ph } = this.pendingSize;
      const px = Math.max(6, Math.min(this.width - pw - 6, p.x - pw / 2));
      this.pendingTag.style.transform = `translate(${px}px, ${Math.max(6, p.y - ph)}px)`;
    }
  }

  radiusOnScreen(it) {
    const c = this.project(it.mesh.position);
    const up = this.camera.up.clone().multiplyScalar(it.mesh.scale.x);
    const e = this.project(it.mesh.position.clone().add(up));
    return Math.hypot(e.x - c.x, e.y - c.y);
  }
}

export function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}
