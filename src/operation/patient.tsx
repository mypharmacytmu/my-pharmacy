import { Html } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef, type RefObject } from 'react';
import type { Group } from 'three';
import { c05Plan, c05Room } from '../c05';

export const patientRoute = {
  x: (c05Plan.entrance[0] + c05Plan.entrance[1]) / 2,
  entry: c05Room.depth - 0.12,
  desk: c05Plan.counter[0][3] + 0.8,
};
export const arrivalSeconds = 1.65;

function Part({ position, size, color, round = false }: {
  position: [number, number, number]; size: [number, number, number]; color: string; round?: boolean;
}) {
  return <mesh position={position} scale={size} raycast={() => undefined}>
    {round ? <sphereGeometry args={[0.5, 10, 8]} /> : <boxGeometry />}
    <meshStandardMaterial color={color} />
  </mesh>;
}

export interface PatientProps {
  entering: boolean;
  reducedMotion: boolean;
  onArrive: () => void;
  onTalk: () => void;
  canTalk: boolean;
  talked: boolean;
}

export function Patient({ entering, reducedMotion, onArrive, onTalk, canTalk, talked, overlay }: PatientProps & {
  overlay: RefObject<HTMLDivElement>;
}) {
  const figure = useRef<Group>(null);
  const left = useRef<Group>(null);
  const right = useRef<Group>(null);
  const travelled = useRef(0);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => { invalidate(); }, [entering, invalidate]);
  useFrame((_, delta) => {
    if (!entering || reducedMotion || !figure.current) return;
    travelled.current = Math.min(arrivalSeconds, travelled.current + Math.min(delta, 0.08));
    const fraction = travelled.current / arrivalSeconds;
    figure.current.position.z = patientRoute.entry + (patientRoute.desk - patientRoute.entry) * fraction;
    const stride = fraction < 1 ? Math.sin(travelled.current * 15) * 0.4 : 0;
    if (left.current) left.current.rotation.x = stride;
    if (right.current) right.current.rotation.x = -stride;
    if (fraction < 1) invalidate();
    else onArrive();
  });
  return <group ref={figure} name="operation-patient"
    position={[patientRoute.x, 0, entering && !reducedMotion ? patientRoute.entry : patientRoute.desk]}
    rotation-y={Math.PI} scale={1.12}>
    <Part position={[0, 1.4, 0]} size={[0.35, 0.38, 0.33]} color="#edb79b" round />
    <Part position={[0, 1.52, -0.045]} size={[0.37, 0.22, 0.33]} color="#503d38" round />
    <Part position={[0, 0.94, 0]} size={[0.38, 0.45, 0.26]} color="#438c81" />
    {[-1, 1].map((side) => <group key={side}>
      <Part position={[side * 0.235, 0.94, 0]} size={[0.095, 0.32, 0.105]} color="#438c81" />
      <Part position={[side * 0.235, 0.745, 0]} size={[0.095, 0.11, 0.11]} color="#edb79b" round />
      <group ref={side < 0 ? left : right} position={[side * 0.103, 0.72, 0]}>
        <Part position={[0, -0.3, 0]} size={[0.15, 0.62, 0.16]} color="#374e64" />
        <Part position={[0, -0.665, 0.045]} size={[0.17, 0.11, 0.25]} color="#f4ead8" />
      </group>
    </group>)}
    {canTalk && <Html portal={overlay} center position={[0, 2.58, 0]} style={{ pointerEvents: 'auto' }}>
      <button className="patient-marker" aria-label={talked ? '重看病人對話' : '開啟病人對話'}
        onPointerDown={(event) => event.stopPropagation()} onClick={onTalk}>{talked ? '…' : '！'}</button>
    </Html>}
  </group>;
}
