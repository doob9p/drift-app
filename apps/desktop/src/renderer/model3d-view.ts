/**
 * 3D model viewer for board 3D cards (three.js).
 *
 * Renders on demand only (orbit changes, damping, playing animation) and
 * pauses while the card is off screen, so many cards on a board don't each run
 * a rAF loop. One WebGL context per card: dispose() releases it.
 *
 * The model is shown in its own coordinates (no re-centering), so picked points
 * and Claude's view of the model use the same frame as the GLB file.
 */
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { Box, Grid3x3 } from "lucide";
import type { Model3dManifest } from "../shared/model3d-types";
import { icons, lucideSvg } from "./icons";
import "./model3d.css";
import {
  CONTACT_SHEET_VIEWS,
  clampSnapshotSize,
  clipPlanes,
  contactSheetCells,
  fitDistance,
  isClick,
  parseCssColor,
  versionRows,
  viewDirection,
  viewUp,
  type Model3dSnapshotView,
} from "./model3d-view-math";

export type Model3dViewOptions = {
  onExport?(target: "web" | "game" | "raw"): void;
  onRevert?(n: number): void;
  /** 사용자가 모델 표면을 클릭(Alt/⌥+클릭)했을 때: 월드 좌표 + 메시 이름. 2단계 댓글 기능용 훅 */
  onPick?(hit: { point: [number, number, number]; mesh: string }): void;
  t(key: string, vars?: Record<string, string | number>): string;
};

export type Model3dView = {
  /** GLB 바이트 로드(이전 모델 dispose). 카메라를 모델에 맞춤. */
  load(glb: Uint8Array): Promise<void>;
  setManifest(m: Model3dManifest): void;
  setBusy(text: string | null): void;
  setError(text: string | null): void;
  /** Claude용 스냅샷: 고정 각도 PNG data URL, 정사각 size px. */
  snapshot(view?: Model3dSnapshotView | "current", size?: number): Promise<string>;
  /** 4방향(front/side/top/iso) 2x2 PNG data URL. */
  contactSheet(size?: number): Promise<string>;
  resize(): void;
  dispose(): void;
};

const FOV = 40;
const MAX_PIXEL_RATIO = 2;
const iconSvg = {
  box: () => lucideSvg(Box, { size: 14 }),
  grid: () => lucideSvg(Grid3x3, { size: 14 }),
};

function cssColor(el: Element, name: string, fallback: string): THREE.Color {
  const rgba = parseCssColor(getComputedStyle(el).getPropertyValue(name)) ?? parseCssColor(fallback)!;
  return new THREE.Color().setRGB(rgba[0], rgba[1], rgba[2], THREE.SRGBColorSpace);
}

function disposeMaterial(m: THREE.Material) {
  for (const value of Object.values(m)) {
    if (value instanceof THREE.Texture) value.dispose();
  }
  m.dispose();
}

function disposeObject(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach(disposeMaterial);
    else if (mat) disposeMaterial(mat);
  });
}

function eachMaterial(root: THREE.Object3D, fn: (m: THREE.Material) => void) {
  root.traverse((o) => {
    const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach(fn);
    else if (mat) fn(mat);
  });
}

export function createModel3dView(host: HTMLElement, opts: Model3dViewOptions): Model3dView {
  const t = opts.t;

  // ── DOM ────────────────────────────────────────────────────────────────
  const root = document.createElement("div");
  root.className = "m3d";
  const canvas = document.createElement("canvas");
  canvas.className = "m3d-canvas";
  root.appendChild(canvas);

  const toolbar = document.createElement("div");
  toolbar.className = "m3d-toolbar";
  const button = (icon: string, title: string, onClick: (b: HTMLButtonElement) => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "m3d-btn";
    b.innerHTML = icon;
    b.title = title;
    b.setAttribute("aria-label", title);
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick(b);
    });
    toolbar.appendChild(b);
    return b;
  };
  button(icons.zoomFit(14), t("model3d.fit"), () => fitCamera(true));
  const wireBtn = button(iconSvg.grid(), t("model3d.wireframe"), () => setWireframe(!wireframe));
  const animBtn = button(icons.pause(14), t("model3d.animPause"), () => setPlaying(!playing));
  animBtn.hidden = true;
  const versionBtn = button(icons.history(14), t("model3d.versions"), (b) => toggleMenu("versions", b));
  versionBtn.classList.add("m3d-btn-text");
  versionBtn.hidden = true;
  const exportBtn = button(icons.export(14), t("model3d.export"), (b) => toggleMenu("export", b));
  exportBtn.hidden = !opts.onExport;
  root.appendChild(toolbar);

  const menu = document.createElement("div");
  menu.className = "m3d-menu";
  menu.hidden = true;
  root.appendChild(menu);

  const empty = document.createElement("div");
  empty.className = "m3d-empty";
  empty.innerHTML = iconSvg.box();
  root.appendChild(empty);

  const overlay = document.createElement("div");
  overlay.className = "m3d-overlay";
  overlay.hidden = true;
  root.appendChild(overlay);

  host.appendChild(root);

  // ── three.js ───────────────────────────────────────────────────────────
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // Khronos PBR Neutral keeps base colors close to what the asset says (ACES washed them out).
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const envRT = pmrem.fromScene(room, 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.75;
  room.dispose();
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 1000);
  camera.position.set(2, 1.6, 2);

  const sun = new THREE.DirectionalLight(0xffffff, 0.9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 6;
  sun.shadow.bias = -0.0005;
  scene.add(sun, sun.target);

  const groundMat = new THREE.ShadowMaterial({ opacity: 0.22 });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  let grid: THREE.GridHelper | null = null;

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.screenSpacePanning = true;
  controls.addEventListener("change", () => requestRender());

  // ── state ──────────────────────────────────────────────────────────────
  let model: THREE.Object3D | null = null;
  let mixer: THREE.AnimationMixer | null = null;
  let playing = true;
  let wireframe = false;
  const center = new THREE.Vector3();
  let radius = 1;
  let visible = true;
  let disposed = false;
  let frame = 0;
  let lastTime = 0;
  let loadSeq = 0;
  let manifest: Model3dManifest | null = null;
  let openMenu: "versions" | "export" | null = null;

  // ── render scheduling ──────────────────────────────────────────────────
  function requestRender() {
    if (disposed || frame || !visible) return;
    frame = requestAnimationFrame(tick);
  }

  function tick(now: number) {
    frame = 0;
    if (disposed) return;
    const dt = lastTime ? Math.min(0.1, (now - lastTime) / 1000) : 0;
    lastTime = now;
    const animating = !!mixer && playing;
    if (animating) mixer!.update(dt);
    // update() returns true while damping is still moving the camera.
    const moving = controls.update();
    renderer.render(scene, camera);
    if (animating || moving) requestRender();
    else lastTime = 0;
  }

  const io = new IntersectionObserver((entries) => {
    const v = entries.some((e) => e.isIntersecting);
    if (v === visible) return;
    visible = v;
    if (v) requestRender();
    else if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
      lastTime = 0;
    }
  });
  io.observe(root);

  const ro = new ResizeObserver(() => resize());
  ro.observe(root);

  // ── sizing ─────────────────────────────────────────────────────────────
  function resize() {
    if (disposed) return;
    // client size ignores the board's CSS zoom transform.
    const w = Math.max(1, root.clientWidth);
    const h = Math.max(1, root.clientHeight);
    const size = renderer.getSize(new THREE.Vector2());
    if (size.x === w && size.y === h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    // Render synchronously so the cleared canvas never shows for a frame.
    controls.update();
    renderer.render(scene, camera);
  }

  // ── camera / stage ─────────────────────────────────────────────────────
  function placeCamera(dir: THREE.Vector3, up: THREE.Vector3, aspect: number) {
    const d = fitDistance(radius, FOV, aspect);
    camera.up.copy(up);
    camera.position.copy(center).addScaledVector(dir, d);
    const { near, far } = clipPlanes(d, radius);
    camera.near = near;
    camera.far = far;
    camera.lookAt(center);
    camera.updateProjectionMatrix();
  }

  function fitCamera(render: boolean) {
    // Default 3/4 view a bit above the model.
    const dir = new THREE.Vector3(0.9, 0.55, 1.2).normalize();
    placeCamera(dir, new THREE.Vector3(0, 1, 0), camera.aspect);
    controls.target.copy(center);
    controls.minDistance = radius * 0.05;
    controls.maxDistance = radius * 50;
    controls.update();
    if (render) requestRender();
  }

  function stage(box: THREE.Box3) {
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    center.copy(sphere.center);
    radius = sphere.radius > 0 ? sphere.radius : 1;
    const floorY = box.min.y;

    ground.scale.set(radius * 8, radius * 8, 1);
    ground.position.set(center.x, floorY, center.z);

    if (grid) {
      scene.remove(grid);
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
    }
    const gridSize = niceGridSize(radius * 4);
    const lineColor = cssColor(root, "--text-3", "#6b7684");
    grid = new THREE.GridHelper(gridSize, 20, lineColor, lineColor);
    const gm = grid.material as THREE.LineBasicMaterial;
    gm.transparent = true;
    gm.opacity = 0.28;
    gm.depthWrite = false;
    grid.position.set(center.x, floorY + radius * 1e-4, center.z);
    scene.add(grid);

    sun.position.set(center.x + radius * 2, center.y + radius * 4, center.z + radius * 3);
    sun.target.position.copy(center);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -radius * 1.5;
    sc.right = sc.top = radius * 1.5;
    sc.near = radius * 0.5;
    sc.far = radius * 10;
    sc.updateProjectionMatrix();
  }

  function niceGridSize(n: number) {
    const p = Math.pow(10, Math.floor(Math.log10(n)));
    for (const m of [1, 2, 5, 10]) if (p * m >= n) return p * m;
    return p * 10;
  }

  // ── model ──────────────────────────────────────────────────────────────
  function clearModel() {
    if (mixer) {
      mixer.stopAllAction();
      if (model) mixer.uncacheRoot(model);
      mixer = null;
    }
    if (model) {
      scene.remove(model);
      disposeObject(model);
      model = null;
    }
  }

  async function load(glb: Uint8Array): Promise<void> {
    const seq = ++loadSeq;
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const buf = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer;
    const gltf = await new Promise<GLTF>((resolve, reject) => loader.parse(buf, "", resolve, reject));
    if (disposed || seq !== loadSeq) {
      disposeObject(gltf.scene);
      return;
    }
    clearModel();
    model = gltf.scene;
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
    });
    if (wireframe) applyWireframe();
    scene.add(model);
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    if (box.isEmpty()) box.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
    stage(box);

    if (gltf.animations.length) {
      mixer = new THREE.AnimationMixer(model);
      for (const clip of gltf.animations) mixer.clipAction(clip).play();
    }
    animBtn.hidden = !mixer;
    setPlaying(true);
    empty.hidden = true;
    fitCamera(false);
    resize();
    renderer.render(scene, camera);
    requestRender();
  }

  function applyWireframe() {
    if (!model) return;
    eachMaterial(model, (m) => {
      if ("wireframe" in m) (m as THREE.MeshStandardMaterial).wireframe = wireframe;
    });
  }

  function setWireframe(on: boolean) {
    wireframe = on;
    wireBtn.classList.toggle("on", on);
    wireBtn.setAttribute("aria-pressed", String(on));
    applyWireframe();
    requestRender();
  }

  function setPlaying(on: boolean) {
    playing = on;
    const title = t(on ? "model3d.animPause" : "model3d.animPlay");
    animBtn.innerHTML = on ? icons.pause(14) : icons.play(14);
    animBtn.title = title;
    animBtn.setAttribute("aria-label", title);
    requestRender();
  }

  // ── menus ──────────────────────────────────────────────────────────────
  function closeMenu() {
    openMenu = null;
    menu.hidden = true;
    menu.replaceChildren();
    versionBtn.classList.remove("on");
    exportBtn.classList.remove("on");
  }

  function menuItem(text: string, sub: string | null, current: boolean, onPick: () => void) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "m3d-menu-item";
    if (current) item.classList.add("current");
    const check = document.createElement("span");
    check.className = "m3d-menu-check";
    if (current) check.innerHTML = icons.check(12);
    const label = document.createElement("span");
    label.className = "m3d-menu-label";
    label.textContent = text;
    item.append(check, label);
    if (sub) {
      const s = document.createElement("span");
      s.className = "m3d-menu-sub";
      s.textContent = sub;
      item.appendChild(s);
    }
    item.addEventListener("click", (e) => {
      e.stopPropagation();
      closeMenu();
      onPick();
    });
    menu.appendChild(item);
  }

  function toggleMenu(kind: "versions" | "export", anchor: HTMLButtonElement) {
    if (openMenu === kind) return closeMenu();
    closeMenu();
    openMenu = kind;
    if (kind === "versions" && manifest) {
      for (const row of versionRows(manifest.versions, manifest.current)) {
        menuItem(`v${row.n}  ${row.label}`, row.time, row.current, () => {
          if (!row.current) opts.onRevert?.(row.n);
        });
      }
    } else if (kind === "export") {
      for (const target of ["web", "game", "raw"] as const) {
        menuItem(t(`model3d.export.${target}`), null, false, () => opts.onExport?.(target));
      }
    }
    anchor.classList.add("on");
    menu.hidden = false;
    // Right-align under the anchor, inside the card.
    const r = root.getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    const scale = r.width > 0 ? root.clientWidth / r.width : 1;
    menu.style.top = `${(a.bottom - r.top) * scale + 4}px`;
    menu.style.right = `${(r.right - a.right) * scale}px`;
  }

  const onDocPointer = (e: PointerEvent) => {
    if (openMenu && !menu.contains(e.target as Node) && !toolbar.contains(e.target as Node)) closeMenu();
  };
  const onKey = (e: KeyboardEvent) => {
    if (openMenu && e.key === "Escape") closeMenu();
  };
  document.addEventListener("pointerdown", onDocPointer, true);
  document.addEventListener("keydown", onKey);

  // ── picking (Alt/⌥ + click) ────────────────────────────────────────────
  let press: { x: number; y: number; alt: boolean } | null = null;
  const raycaster = new THREE.Raycaster();
  canvas.addEventListener("pointerdown", (e) => {
    press = { x: e.clientX, y: e.clientY, alt: e.altKey };
  });
  canvas.addEventListener("pointerup", (e) => {
    const p = press;
    press = null;
    if (!p || !p.alt || !e.altKey || !opts.onPick || !model) return;
    if (!isClick(e.clientX - p.x, e.clientY - p.y)) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObject(model, true).find((h) => (h.object as THREE.Mesh).isMesh);
    if (!hit) return;
    let o: THREE.Object3D | null = hit.object;
    while (o && !o.name) o = o.parent;
    const round = (n: number) => Math.round(n * 1e5) / 1e5;
    opts.onPick({
      point: [round(hit.point.x), round(hit.point.y), round(hit.point.z)],
      mesh: o?.name ?? "",
    });
  });

  // ── snapshots ──────────────────────────────────────────────────────────
  /**
   * Render `view` into the canvas at size×size and hand the canvas to `use`
   * right after the draw (no preserveDrawingBuffer needed), then restore the
   * on-screen camera/size and re-render — all in one task, so nothing flickers.
   */
  function withSnapshotRender<T>(views: (Model3dSnapshotView | "current")[], size: number, use: (view: Model3dSnapshotView | "current", c: HTMLCanvasElement) => T): T[] {
    const prevSize = renderer.getSize(new THREE.Vector2());
    const prevRatio = renderer.getPixelRatio();
    const prev = {
      pos: camera.position.clone(),
      quat: camera.quaternion.clone(),
      up: camera.up.clone(),
      aspect: camera.aspect,
      near: camera.near,
      far: camera.far,
    };
    const prevBg = scene.background;
    scene.background = cssColor(root, "--panel", "#11141a");
    const gridVisible = grid?.visible;
    if (grid) grid.visible = false;
    const out: T[] = [];
    try {
      renderer.setPixelRatio(1);
      renderer.setSize(size, size, false);
      for (const view of views) {
        camera.aspect = 1;
        if (view === "current") {
          camera.position.copy(prev.pos);
          camera.quaternion.copy(prev.quat);
          camera.updateProjectionMatrix();
        } else {
          placeCamera(new THREE.Vector3(...viewDirection(view)), new THREE.Vector3(...viewUp(view)), 1);
        }
        renderer.render(scene, camera);
        out.push(use(view, canvas));
      }
    } finally {
      scene.background = prevBg;
      if (grid && gridVisible !== undefined) grid.visible = gridVisible;
      camera.position.copy(prev.pos);
      camera.quaternion.copy(prev.quat);
      camera.up.copy(prev.up);
      camera.aspect = prev.aspect;
      camera.near = prev.near;
      camera.far = prev.far;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(prevRatio);
      renderer.setSize(prevSize.x, prevSize.y, false);
      renderer.render(scene, camera);
    }
    return out;
  }

  async function snapshot(view: Model3dSnapshotView | "current" = "iso", size?: number): Promise<string> {
    if (disposed) throw new Error("model3d view disposed");
    const s = clampSnapshotSize(size);
    return withSnapshotRender([view], s, (_v, c) => c.toDataURL("image/png"))[0];
  }

  async function contactSheet(size?: number): Promise<string> {
    if (disposed) throw new Error("model3d view disposed");
    const s = clampSnapshotSize(size, 1024);
    const cells = contactSheetCells(s);
    const sheet = document.createElement("canvas");
    sheet.width = cells[0].w * 2;
    sheet.height = cells[0].h * 2;
    const ctx = sheet.getContext("2d");
    if (!ctx) throw new Error("2d canvas unavailable");
    const cell = cells[0].w;
    withSnapshotRender([...CONTACT_SHEET_VIEWS], cell, (view, c) => {
      const r = cells.find((x) => x.view === view)!;
      ctx.drawImage(c, 0, 0, cell, cell, r.x, r.y, r.w, r.h);
    });
    // View names so Claude can tell the tiles apart.
    const fg = getComputedStyle(root).getPropertyValue("--text-2").trim() || "#8b95a1";
    ctx.font = `${Math.max(11, Math.round(cell / 22))}px -apple-system, sans-serif`;
    ctx.fillStyle = fg;
    ctx.textBaseline = "top";
    for (const r of cells) ctx.fillText(r.view, r.x + 8, r.y + 6);
    ctx.fillStyle = fg;
    ctx.globalAlpha = 0.35;
    ctx.fillRect(cell, 0, 1, sheet.height);
    ctx.fillRect(0, cell, sheet.width, 1);
    ctx.globalAlpha = 1;
    return sheet.toDataURL("image/png");
  }

  // ── overlays ───────────────────────────────────────────────────────────
  let busyText: string | null = null;
  let errorText: string | null = null;
  function renderOverlay() {
    overlay.replaceChildren();
    overlay.classList.toggle("error", !!errorText && !busyText);
    if (busyText !== null) {
      const spin = document.createElement("span");
      spin.className = "m3d-spin";
      spin.innerHTML = icons.loading(16);
      const text = document.createElement("span");
      text.textContent = busyText;
      overlay.append(spin, text);
    } else if (errorText !== null) {
      const icon = document.createElement("span");
      icon.innerHTML = icons.alert(16);
      const text = document.createElement("span");
      text.textContent = errorText;
      overlay.append(icon, text);
    }
    overlay.hidden = busyText === null && errorText === null;
    // The empty-state icon would compete with the overlay text.
    empty.classList.toggle("dim", !overlay.hidden);
  }

  resize();
  renderer.render(scene, camera);

  return {
    load,
    setManifest(m) {
      manifest = m;
      versionBtn.hidden = m.versions.length < 2;
      const label = document.createElement("span");
      label.textContent = `v${m.current}`;
      versionBtn.replaceChildren();
      versionBtn.insertAdjacentHTML("afterbegin", icons.history(14));
      versionBtn.appendChild(label);
      if (openMenu === "versions") closeMenu();
    },
    setBusy(text) {
      busyText = text;
      renderOverlay();
    },
    setError(text) {
      errorText = text;
      renderOverlay();
    },
    snapshot,
    contactSheet,
    resize,
    dispose() {
      if (disposed) return;
      disposed = true;
      loadSeq++;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      io.disconnect();
      ro.disconnect();
      document.removeEventListener("pointerdown", onDocPointer, true);
      document.removeEventListener("keydown", onKey);
      controls.dispose();
      clearModel();
      if (grid) {
        grid.geometry.dispose();
        (grid.material as THREE.Material).dispose();
      }
      ground.geometry.dispose();
      groundMat.dispose();
      sun.dispose();
      envRT.dispose();
      scene.environment = null;
      renderer.dispose();
      renderer.forceContextLoss();
      root.remove();
    },
  };
}
