import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Html, OrbitControls } from '@react-three/drei';
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type RefObject,
} from 'react';
import {
  Matrix4,
  Vector3,
  type DirectionalLight,
  type InstancedMesh,
} from 'three';
import { c05Plan, c05Positions, c05Room, c05View, planPoint, type PlanBox } from './c05';
import { displayFor } from './display';
import { Packaging } from './packaging';
import { Patient, type PatientProps } from './operation/patient';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import {
  type Game,
  type MedicineInput,
  type Medicine,
  type Rack,
  type RackId,
  type Position,
  shelf,
  shelfView,
  slotHitArea,
  slots,
  templateFor,
} from './model';

type Overlay = RefObject<HTMLDivElement>;
type XYZ = [number, number, number];
function Block({ size, at, color }: { size: XYZ; at: XYZ; color: string }) {
  return (
    <mesh position={at} castShadow receiveShadow>
      <boxGeometry args={size} />
      <meshStandardMaterial color={color} />
    </mesh>
  );
}

export function PackagePreview({ medicine }: { medicine: MedicineInput }) {
  return (
    <div className="package-preview">
      <Canvas
        frameloop="demand"
        camera={{ position: [0.12, 0.19, 0.55], fov: 33 }}
        fallback={<span>此瀏覽器無法顯示 WebGL 預覽。</span>}
      >
        <ambientLight intensity={1.8} />
        <directionalLight position={[2, 4, 2]} intensity={2} />
        <Packaging medicine={medicine} />
        <OrbitControls
          target={[0, 0.108, 0]}
          enablePan={false}
          minDistance={0.24}
          maxDistance={0.95}
        />
      </Canvas>
    </div>
  );
}

const rackLabel = (rack: Rack) =>
  rack.name ? `${rack.id} · ${rack.name}` : rack.id;
function Shelf({
  rack,
  game,
  close,
  highlight,
  highlightedSlot,
  onSlot,
  overlay,
}: {
  overlay: Overlay;
  rack: Rack;
  game: Game;
  close: boolean;
  highlight?: boolean;
  highlightedSlot?: number;
  onSlot?: (slot: number) => void;
}) {
  const zone = rack.id.startsWith('RX') ? 'RX' : 'OTC';
  return (
    <>
      {[-1, 1]
        .map((sign) => (sign * (shelf.width - shelf.post)) / 2)
        .map((x) =>
          [-1, 1]
            .map((sign) => (sign * (shelf.depth - shelf.post)) / 2)
            .map((z) => (
              <Block
                key={`${x}-${z}`}
                size={[shelf.post, shelf.height, shelf.post]}
                at={[x, shelf.height / 2, z]}
                color="#e3eae8"
              />
            )),
        )}
      {shelf.levels.map((y) => (
        <Block
          key={y}
          size={[shelf.width, shelf.board, shelf.depth]}
          at={[0, y - shelf.board / 2, 0]}
          color="#f2f5f1"
        />
      ))}
      {zone === 'RX' && (
        <Block
          size={[shelf.width, shelf.height, shelf.back]}
          at={[0, shelf.height / 2, (shelf.back - shelf.depth) / 2]}
          color="#fbfcfb"
        />
      )}
      {close &&
        slots.map((slot, i) => {
          const { x, y, width } = slot;
          const med = game.catalog.find((m) => m.id === rack.items[i]);
          const w = width - 0.055;
          const h = slotHitArea.height;
          const lineColor = highlight ? '#16ac75' : '#a9c3b9';
          return (
            <group key={i} position={[x, y, 0]}>
              {med && (
                <Packaging
                  medicine={med}
                  detail
                  offsets={displayFor(slot, zone, templateFor(med)).offsets}
                  onSelect={() => onSlot?.(i)}
                />
              )}
              {med && highlightedSlot === i && (
                <mesh position={[0, h / 2, slotHitArea.z]} raycast={() => undefined}>
                  <planeGeometry args={[w, h]} />
                  <meshBasicMaterial color="#14c78b" transparent opacity={0.32} depthWrite={false} />
                </mesh>
              )}
              {!med && (
                <>
                  {[-w / 2, w / 2].map((edge) => (
                    <Block
                      key={edge}
                      size={[0.005, h, 0.004]}
                      at={[edge, h / 2, 0.201]}
                      color={lineColor}
                    />
                  ))}
                  {[0.003, h].map((edge) => (
                    <Block
                      key={edge}
                      size={[w, 0.005, 0.004]}
                      at={[0, edge, 0.201]}
                      color={lineColor}
                    />
                  ))}
                </>
              )}
              {(med || highlight) && (
                <mesh
                  position={[0, h / 2, slotHitArea.z]}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSlot?.(i);
                  }}
                >
                  <planeGeometry args={[w, h]} />
                  <meshBasicMaterial
                    transparent
                    opacity={0}
                    depthWrite={false}
                  />
                </mesh>
              )}
            </group>
          );
        })}
      <Html
        portal={overlay}
        position={[0, 1.86, 0]}
        center
        style={{ pointerEvents: 'none' }}
      >
        <span className="rack-tag">{rackLabel(rack)}</span>
      </Html>
    </>
  );
}

function PlanBlock({ bounds, bottom = 0, height, color }: {
  bounds: PlanBox;
  bottom?: number;
  height: number;
  color: string;
}) {
  const [west, north, east, south] = bounds;
  return <Block size={[east - west, height, south - north]}
    at={planPoint((west + east) / 2, (north + south) / 2, bottom + height / 2)}
    color={color} />;
}

const C05Room = memo(function C05Room({ overlay, patientPhase }: { overlay: Overlay; patientPhase?: 'entering' | 'present' }) {
  const { width, depth } = c05Room;
  const [doorWest, doorEast] = c05Plan.entrance;
  const rail = 0.12;
  const cutaway = [
    [-rail, 0, 0, depth],
    [width, 0, width + rail, depth],
    [0, -rail, width, 0],
    [0, depth, doorWest, depth + rail],
    [doorEast, depth, width, depth + rail],
  ] satisfies PlanBox[];
  return (
    <>
      <PlanBlock bounds={[0, 0, width, depth]} bottom={-0.14} height={0.14} color="#e4eee8" />
      <PlanBlock bounds={[0, 0, 8, 3.10]} height={0.004} color="#e0dceb" />
      <PlanBlock bounds={[0, 3.10, 3.2, 3.65]} height={0.004} color="#e0dceb" />
      <PlanBlock bounds={[8, 0, 8.65, 1.45]} height={0.004} color="#e0dceb" />
      {([[0, 1.60], [2.80, 3.20]] as const).map(([west, east]) => (
        <PlanBlock key={west} bounds={[west, 3.63, east, 3.65]} height={0.005} color="#805998" />
      ))}
      <PlanBlock bounds={[4.30, 3.75, 6.70, 8.5]} height={0.004} color="#cce8df" />
      <PlanBlock bounds={c05Plan.waiting} height={0.006} color="#e8cb8b" />
      {cutaway.map((bounds) => <PlanBlock key={bounds.join(',')} bounds={bounds} height={0.20} color="#749789" />)}
      <PlanBlock bounds={[doorWest - 0.08, depth, doorWest, depth + rail]} height={2.2} color="#2b8065" />
      <PlanBlock bounds={[doorEast, depth, doorEast + 0.08, depth + rail]} height={2.2} color="#2b8065" />
      <PlanBlock bounds={[doorWest - 0.08, depth, doorEast + 0.08, depth + rail]} bottom={2.2} height={0.08} color="#2b8065" />
      {c05Plan.counter.map((bounds) => (
        <group key={bounds.join(',')}>
          <PlanBlock bounds={bounds} height={0.95} color="#286853" />
          <PlanBlock bounds={bounds} bottom={0.95} height={0.05} color="#f6fcf9" />
        </group>
      ))}
      <PlanBlock bounds={c05Plan.table} height={0.78} color="#76998d" />
      <PlanBlock bounds={c05Plan.table} bottom={0.78} height={0.05} color="#f6fcf9" />
      {([
        ['顧客等候區', 3.48, 6.40, 0.10],
        ['調劑桌', 2.20, 0.90, 0.90],
        ['員工區', 6.75, 2.15, 0.17],
        ['員工入口', 2.20, 3.65, 0.12],
        ['L 型服務櫃檯', 4.42, 3.38, 1.07],
        ['南側入口', 5.50, 8.50, 2.40],
      ] as const).filter(([label]) => !patientPhase ||
        (label !== '員工區' && label !== 'L 型服務櫃檯' && (label !== '南側入口' || patientPhase !== 'entering'))).map(([label, x, south, height]) => (
        <Html key={label} portal={overlay} position={planPoint(x, south, height)} center style={{ pointerEvents: 'none' }}>
          <span className="zone-tag">{label}</span>
        </Html>
      ))}
    </>
  );
});

function SceneReady() {
  const rendered = useRef(false);
  useFrame(({ gl }) => {
    if (rendered.current) return;
    rendered.current = true;
    // Input can reach this canvas once the first frame and its scene setup finish.
    gl.domElement.dataset.sceneReady = 'true';
  });
  return null;
}

function SceneCamera({ close }: { close: boolean }) {
  const { size, camera, invalidate } = useThree();
  const controls = useRef<OrbitControlsImpl>(null);
  function constrainPan() {
    const target = controls.current?.target;
    if (!target) return;
    const clamped = new Vector3(
      Math.max(-0.51, Math.min(0.51, target.x)),
      Math.max(0.23, Math.min(1.59, target.y)),
      0,
    );
    camera.position.add(clamped.clone().sub(target));
    target.copy(clamped);
  }
  const aspect = size.width / size.height;
  const zoom = Math.min(1, aspect / (close ? shelfView.minAspect : c05View.minAspect));
  useEffect(() => {
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, invalidate, zoom]);
  return (
    <OrbitControls
      target={close ? [...shelfView.target] : [...c05View.target]}
      minDistance={close ? 0.48 : 9}
      maxDistance={close ? 5 : 23}
      enablePan={close}
      zoomSpeed={close ? 2 : 1}
      onChange={close ? constrainPan : undefined}
      ref={controls}
      minPolarAngle={close ? 1.05 : 0.23}
      maxPolarAngle={close ? 1.7 : 1.38}
      minAzimuthAngle={close ? -0.8 : -Infinity}
      maxAzimuthAngle={close ? 0.8 : Infinity}
    />
  );
}

function RoomPackages({
  game,
  layoutPositions,
  onRack,
}: {
  game: Game;
  layoutPositions: readonly Position[];
  onRack: (id: RackId) => void;
}) {
  const displays = useMemo(() => {
    const groups = new Map<
      string,
      {
        medicine: Medicine;
        offsets: XYZ[];
        angles: number[];
        rackIds: RackId[];
      }
    >();
    const catalog = new Map(
      game.catalog.map((medicine) => [medicine.id, medicine]),
    );
    for (const rack of game.racks) {
      const position = layoutPositions.find((entry) => entry.id === rack.id);
      if (!position) continue;
      const yaw = (position.degrees * Math.PI) / 180;
      const cosine = Math.cos(yaw);
      const sine = Math.sin(yaw);
      for (const [i, slot] of slots.entries()) {
        const medicine = catalog.get(rack.items[i]);
        if (!medicine) continue;
        let display = groups.get(medicine.id);
        if (!display) {
          display = { medicine, offsets: [], angles: [], rackIds: [] };
          groups.set(medicine.id, display);
        }
        for (const [dx, y, z] of displayFor(
          slot,
          position.zone,
          templateFor(medicine),
        ).offsets) {
          const x = slot.x + dx;
          display.offsets.push([
            position.x + cosine * x + sine * z,
            slot.y + y,
            position.z - sine * x + cosine * z,
          ]);
          display.angles.push(yaw);
          display.rackIds.push(rack.id);
        }
      }
    }
    return [...groups.values()];
  }, [game, layoutPositions]);
  return displays.map(({ medicine, offsets, angles, rackIds }) => (
    <Packaging
      key={medicine.id}
      medicine={medicine}
      offsets={offsets}
      angles={angles}
      detail={false}
      onSelect={(index) => onRack(rackIds[index])}
    />
  ));
}

function SceneLight({
  close,
  rackLayout,
}: {
  close: boolean;
  rackLayout: string;
}) {
  const light = useRef<DirectionalLight>(null);
  const invalidate = useThree((state) => state.invalidate);
  useLayoutEffect(() => {
    light.current!.shadow.needsUpdate = true;
    invalidate();
  }, [rackLayout, invalidate]);
  return (
    <directionalLight
      ref={light}
      position={close ? [1, 4, 3] : [4, 11, 8]}
      intensity={2.1}
      castShadow
      shadow-autoUpdate={false}
      shadow-mapSize={[1024, 1024]}
      shadow-camera-left={-9}
      shadow-camera-right={9}
      shadow-camera-top={9}
      shadow-camera-bottom={-9}
      shadow-normalBias={0.02}
    />
  );
}

export function Scene({
  game,
  rack,
  reset,
  view = 'overview',
  onRack,
  onAdd,
  onSlot,
  highlight,
  highlightedSlot,
  patient,
}: {
  game: Game;
  rack?: Rack;
  reset: number;
  view?: 'overview' | 'entrance';
  onRack: (id: RackId) => void;
  onAdd?: (id: RackId) => void;
  onSlot?: (i: number) => void;
  highlight?: boolean;
  highlightedSlot?: number;
  patient?: PatientProps;
}) {
  // Canvas mounts after its sibling overlay. Keep that host stable across camera resets.
  const overlay = useRef<HTMLDivElement>(null) as Overlay;
  return (
    <div
      className="scene"
      aria-label={rack ? `${rack.id} 3D 藥架` : '3D 藥局總覽'}
    >
      <div className="scene-overlay" ref={overlay} />
      <Canvas
        frameloop="demand"
        key={`${rack?.id ?? view}-${reset}`}
        shadows
        dpr={rack ? [1, 2] : [1, 1.5]}
        camera={{
          position: rack
            ? [...shelfView.position]
            : [...c05View[view]],
          fov: shelfView.fov,
          near: shelfView.near,
        }}
        fallback={
          <p>
            {rack
              ? '此瀏覽器無法啟用 WebGL。仍可在下方查看格位資訊，3D 格位操作需使用支援 WebGL 的瀏覽器。'
              : '此瀏覽器無法啟用 WebGL。仍可使用下方位置清單開啟藥架。'}
          </p>
        }
      >
        <color attach="background" args={[rack ? '#eff3f1' : '#e4f0e9']} />
        <ambientLight intensity={1.65} />
        <SceneLight
          close={Boolean(rack)}
          rackLayout={rack?.id ?? game.racks.map((item) => item.id).join(',')}
        />
        <SceneCamera close={Boolean(rack)} />
        <SceneReady />
        {rack ? (
          <>
            <Block size={[3, 0.06, 2]} at={[0, -0.03, 0]} color="#e6eee9" />
            <Shelf
              overlay={overlay}
              rack={rack}
              game={game}
              close
              highlight={highlight}
              highlightedSlot={highlightedSlot}
              onSlot={onSlot}
            />
          </>
        ) : (
          <>
            <C05Room overlay={overlay} patientPhase={patient ? (patient.entering ? 'entering' : 'present') : undefined} />
            {patient && <Patient {...patient} overlay={overlay} />}
            <RoomPackages game={game} layoutPositions={c05Positions} onRack={onRack} />
            {c05Positions.map((position) => {
              const item = game.racks.find((r) => r.id === position.id);
              return (
                <group
                  key={position.id}
                  position={[position.x, 0, position.z]}
                  rotation-y={(position.degrees * Math.PI) / 180}
                >
                  {item ? (
                    <group
                      onClick={(e) => {
                        e.stopPropagation();
                        onRack(item.id);
                      }}
                    >
                        <mesh position={[0, shelf.height / 2, 0]}>
                          <boxGeometry args={[shelf.width, shelf.height, shelf.depth]} />
                          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
                        </mesh>
                      <Shelf
                        overlay={overlay}
                        rack={item}
                        game={game}
                        close={false}
                      />
                    </group>
                  ) : (
                    onAdd && (
                      <Html portal={overlay} position={[0, 0.06, 0]} center>
                        <button
                          className="floor-add"
                          aria-label={`新增 ${position.id} 藥架`}
                          onClick={() => onAdd(position.id)}
                        >
                          +
                        </button>
                      </Html>
                    )
                  )}
                </group>
              );
            })}
          </>
        )}
      </Canvas>
    </div>
  );
}
