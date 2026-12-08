// Visor 3D con three.js: muebles, habitación, apertura animada de frentes y vista explosionada.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const S = 0.001; // mm -> m

const texCache = new Map();
function woodTexture(color) {
  if (texCache.has(color)) return texCache.get(color);
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = color;
  g.fillRect(0, 0, 256, 256);
  // Vetas: líneas onduladas más oscuras/claras
  for (let i = 0; i < 70; i++) {
    const x = Math.random() * 256;
    const dark = Math.random() < 0.6;
    g.strokeStyle = dark ? 'rgba(60,35,10,0.10)' : 'rgba(255,240,210,0.10)';
    g.lineWidth = 0.5 + Math.random() * 2.5;
    g.beginPath();
    for (let y = 0; y <= 256; y += 8) {
      const xx = x + Math.sin(y / 30 + i) * 3 + Math.sin(y / 9 + i * 2) * 0.8;
      if (y === 0) g.moveTo(xx, y);
      else g.lineTo(xx, y);
    }
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  texCache.set(color, tex);
  return tex;
}

export class Viewer {
  constructor(container, opts = {}) {
    this.container = container;
    this.opts = { room: false, ...opts };
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = !!this.opts.room;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(this.opts.room ? 0xdfe3e8 : 0x1b2230);
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.01, 100);
    this.camera.position.set(2, 1.6, 3);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.target.set(0, 1, 0);

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x9a8f80, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(2.5, 4, 4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -5;
    sun.shadow.camera.right = 5;
    sun.shadow.camera.top = 5;
    sun.shadow.camera.bottom = -5;
    sun.shadow.bias = -0.0004;
    this.scene.add(sun);
    this.sun = sun;

    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.animated = []; // { obj, kind, target(0..1), t, ... }
    this.open = false;
    this.exploded = 0;
    this.meshToPart = new Map();
    this.onPick = null;
    this.highlight = null;

    const ray = new THREE.Raycaster();
    let down = null;
    this.renderer.domElement.addEventListener('pointerdown', (e) => {
      down = [e.clientX, e.clientY];
    });
    this.renderer.domElement.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
      const r = this.renderer.domElement.getBoundingClientRect();
      const v = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(v, this.camera);
      const hits = ray.intersectObjects([...this.meshToPart.keys()], false);
      const part = hits.length ? this.meshToPart.get(hits[0].object) : null;
      this.setHighlight(part ? part.id : null);
      if (this.onPick) this.onPick(part);
    });

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(container);
    this.resize();
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.step();
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    loop();
  }

  resize() {
    const w = this.container.clientWidth || 300;
    const h = this.container.clientHeight || 200;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  step() {
    for (const a of this.animated) {
      const target = this.open ? 1 : 0;
      if (Math.abs(a.t - target) < 0.001) continue;
      a.t += (target - a.t) * 0.12;
      if (Math.abs(a.t - target) < 0.002) a.t = target;
      a.apply(a.t);
    }
  }

  setOpen(open) {
    this.open = open;
  }

  setHighlight(id) {
    this.highlight = id;
    for (const [mesh, part] of this.meshToPart) {
      mesh.material.emissive?.setHex(part.id === id ? 0x2266ff : 0x000000);
      mesh.material.emissiveIntensity = part.id === id ? 0.5 : 0;
    }
  }

  clear() {
    this.root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material && !o.material.userData.shared) o.material.dispose();
    });
    this.root.clear();
    this.animated = [];
    this.meshToPart.clear();
  }

  material(mat) {
    const params = { color: mat.grain ? 0xffffff : mat.color, roughness: 0.75, metalness: 0 };
    if (mat.grain) params.map = woodTexture(mat.color);
    return new THREE.MeshStandardMaterial(params);
  }

  /**
   * entries: [{ piece, built }] de computeProject (o uno solo para la vista previa).
   */
  setScene(entries, mats, { exploded = 0, fit = true, room = null } = {}) {
    this.clear();
    this.exploded = exploded;
    const edgeMat = new THREE.LineBasicMaterial({ color: 0x2b2118, transparent: true, opacity: 0.35 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x1d1d1d, roughness: 0.35, metalness: 0.8 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xc9ccd1, roughness: 0.25, metalness: 0.9 });
    const golaMat = new THREE.MeshStandardMaterial({ color: 0x3b3f46, roughness: 0.45, metalness: 0.6 });
    const box = new THREE.Box3();

    for (const { piece, built } of entries) {
      const g = new THREE.Group();
      const elev = piece.wallUnit ? piece.posY || 0 : 0;
      g.position.set(piece.posX * S, elev * S, 0);
      this.root.add(g);
      const center = new THREE.Vector3(piece.W / 2, piece.H / 2, piece.D / 2);
      const pivots = new Map();

      const pivotFor = (part) => {
        const a = part.anim;
        if (!a) return g;
        const key = a.type === 'drawer' ? a.group : part.id;
        if (pivots.has(key)) return pivots.get(key);
        const p = new THREE.Group();
        const b = part.box;
        let apply;
        if (a.type === 'door') {
          const px = a.hingeLeft ? b.x : b.x + b.w;
          p.position.set(px * S, 0, (b.z + b.d) * S);
          const ang = a.hingeLeft ? -1.75 : 1.75;
          apply = (t) => { p.rotation.y = ang * t; };
        } else if (a.type === 'flapUp') {
          p.position.set(0, (b.y + b.h) * S, (b.z + b.d) * S);
          apply = (t) => { p.rotation.x = -1.6 * t; };
        } else if (a.type === 'flapDown') {
          p.position.set(0, b.y * S, (b.z + b.d) * S);
          apply = (t) => { p.rotation.x = 1.45 * t; };
        } else {
          const z0 = 0;
          apply = (t) => { p.position.z = z0 + a.travel * S * t; };
        }
        p.userData.origin = p.position.clone();
        g.add(p);
        const st = { t: this.open ? 1 : 0, apply };
        apply(st.t);
        this.animated.push(st);
        pivots.set(key, p);
        return p;
      };

      for (const part of built.parts) {
        const b = part.box;
        const mat = mats[part.mat];
        const geo = new THREE.BoxGeometry(b.w * S, b.h * S, b.d * S);
        const mesh = new THREE.Mesh(geo, this.material(mat));
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const c = new THREE.Vector3(b.x + b.w / 2, b.y + b.h / 2, b.z + b.d / 2);
        if (exploded) {
          const dir = c.clone().sub(center);
          c.add(dir.multiplyScalar(exploded));
        }
        const parent = pivotFor(part);
        const local = c.multiplyScalar(S);
        if (parent !== g) local.sub(parent.userData.origin);
        mesh.position.copy(local);
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat);
        mesh.add(edges);
        parent.add(mesh);
        this.meshToPart.set(mesh, part);
      }

      for (const e of built.extras) {
        if (e.type === 'rail') {
          const len = (e.x1 - e.x0) * S;
          const m = new THREE.Mesh(new THREE.CylinderGeometry(0.0125, 0.0125, len, 16), chrome);
          m.rotation.z = Math.PI / 2;
          m.position.set(((e.x0 + e.x1) / 2) * S, e.y * S, e.z * S);
          m.castShadow = true;
          g.add(m);
        } else if (e.type === 'gola') {
          const geo = new THREE.BoxGeometry((e.x1 - e.x0) * S, (e.y1 - e.y0) * S, (e.z1 - e.z0) * S);
          const m = new THREE.Mesh(geo, golaMat);
          m.position.set(((e.x0 + e.x1) / 2) * S, ((e.y0 + e.y1) / 2) * S, ((e.z0 + e.z1) / 2) * S);
          m.castShadow = true;
          m.receiveShadow = true;
          g.add(m);
        } else if (e.type === 'leg') {
          const m = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, e.h * S, 16), metal);
          m.position.set(e.x * S, (e.h / 2) * S, e.z * S);
          g.add(m);
        } else if (e.type === 'handle') {
          const part = built.parts.find((p) => p.id === e.frontId);
          if (!part) continue;
          const parent = pivotFor(part);
          const geo = new THREE.BoxGeometry(e.orient === 'h' ? e.len * S : 0.012, e.orient === 'v' ? e.len * S : 0.012, 0.012);
          const m = new THREE.Mesh(geo, metal);
          const pos = new THREE.Vector3(e.x, e.y, part.box.z + part.box.d + 25);
          if (exploded) pos.add(new THREE.Vector3(e.x, e.y, part.box.z).sub(center).multiplyScalar(exploded));
          pos.multiplyScalar(S);
          if (parent !== g) pos.sub(parent.userData.origin);
          m.position.copy(pos);
          m.castShadow = true;
          parent.add(m);
        }
      }
      box.expandByObject(g);
    }

    if (room) this.buildRoom(room);

    if (fit && !box.isEmpty()) this.fit(box);
  }

  buildRoom(room) {
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xe8e5df, roughness: 0.95 });
    const sideMat = new THREE.MeshStandardMaterial({ color: 0xbfbcb6, roughness: 0.95 });
    const floorMat = new THREE.MeshStandardMaterial({ color: 0xa88a6a, roughness: 0.85, map: woodTexture('#a88a6a') });
    floorMat.map = floorMat.map.clone();
    floorMat.map.needsUpdate = true;
    floorMat.map.repeat.set(6, 6);
    const W = room.width * S;
    const H = room.height * S;
    const D = room.depth * S;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W + 1, D), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(W / 2 - 0.5, 0, D / 2);
    floor.receiveShadow = true;
    this.root.add(floor);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(W + 1, H), wallMat);
    back.position.set(W / 2 - 0.5, H / 2, -0.001);
    back.receiveShadow = true;
    this.root.add(back);
    const left = new THREE.Mesh(new THREE.PlaneGeometry(D, H), sideMat);
    left.rotation.y = Math.PI / 2;
    left.position.set(-0.5, H / 2, D / 2);
    left.receiveShadow = true;
    this.root.add(left);
  }

  fit(box) {
    const size = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    const r = Math.max(size.x, size.y, size.z * 1.5) * 0.5;
    const dist = (r / Math.tan((this.camera.fov * Math.PI) / 360)) * 1.6;
    const dir = this.opts.room ? new THREE.Vector3(0.35, 0.25, 1).normalize() : new THREE.Vector3(0.75, 0.35, 1).normalize();
    this.controls.target.copy(c);
    this.camera.position.copy(c.clone().add(dir.multiplyScalar(dist)));
    this.camera.near = dist / 100;
    this.camera.far = dist * 20;
    this.camera.updateProjectionMatrix();
  }

  snapshot() {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.resizeObs.disconnect();
    this.clear();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
