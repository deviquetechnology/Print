import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import * as THREE from 'three';

// Builds a QR-like texture on a canvas (decorative)
function useQrTexture() {
  return useMemo(() => {
    const size = 29;
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 512, 512);
    const cell = 512 / (size + 4);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    ctx.fillStyle = '#1442E1';
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const inFinder = (x < 8 && y < 8) || (x > size - 9 && y < 8) || (x < 8 && y > size - 9);
        if (!inFinder && rnd() > 0.52) ctx.fillRect((x + 2) * cell, (y + 2) * cell, cell, cell);
      }
    }
    const finder = (fx, fy) => {
      ctx.fillStyle = '#1442E1'; ctx.fillRect((fx + 2) * cell, (fy + 2) * cell, cell * 7, cell * 7);
      ctx.fillStyle = '#fff'; ctx.fillRect((fx + 3) * cell, (fy + 3) * cell, cell * 5, cell * 5);
      ctx.fillStyle = '#1442E1'; ctx.fillRect((fx + 4) * cell, (fy + 4) * cell, cell * 3, cell * 3);
    };
    finder(0, 0); finder(size - 7, 0); finder(0, size - 7);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, []);
}

function Phone({ pointer }) {
  const group = useRef();
  const qr = useQrTexture();
  useFrame((state) => {
    const t = state.clock.getElapsedTime();
    if (!group.current) return;
    group.current.rotation.y = THREE.MathUtils.lerp(group.current.rotation.y, -0.45 + pointer.current.x * 0.35, 0.05);
    group.current.rotation.x = THREE.MathUtils.lerp(group.current.rotation.x, 0.12 - pointer.current.y * 0.2, 0.05);
    group.current.position.y = Math.sin(t * 1.2) * 0.08;
  });
  return (
    <group ref={group} position={[0.3, 0, 0]}>
      <mesh>
        <boxGeometry args={[1.9, 3.7, 0.18]} />
        <meshStandardMaterial color="#0F1B3D" metalness={0.4} roughness={0.35} />
      </mesh>
      <mesh position={[0, 0, 0.095]}>
        <planeGeometry args={[1.72, 3.5]} />
        <meshBasicMaterial color="#F4F8FF" toneMapped={false} />
      </mesh>
      <mesh position={[0, 0.35, 0.1]}>
        <planeGeometry args={[1.35, 1.35]} />
        <meshBasicMaterial map={qr} toneMapped={false} />
      </mesh>
      <mesh position={[0, -0.9, 0.1]}>
        <planeGeometry args={[1.35, 0.32]} />
        <meshBasicMaterial color="#1B55F5" toneMapped={false} />
      </mesh>
      <mesh position={[0, -1.35, 0.1]}>
        <planeGeometry args={[1.0, 0.12]} />
        <meshBasicMaterial color="#BCD7FF" toneMapped={false} />
      </mesh>
    </group>
  );
}

function Paper({ position, rotation, speed, scale = 1, color = '#ffffff' }) {
  const ref = useRef();
  useFrame((state) => {
    const t = state.clock.getElapsedTime() * speed;
    if (!ref.current) return;
    ref.current.position.y = position[1] + Math.sin(t) * 0.25;
    ref.current.rotation.z = rotation[2] + Math.sin(t * 0.7) * 0.15;
    ref.current.rotation.x = rotation[0] + Math.cos(t * 0.5) * 0.12;
  });
  return (
    <group ref={ref} position={position} rotation={rotation} scale={scale}>
      <mesh>
        <boxGeometry args={[1.05, 1.45, 0.015]} />
        <meshStandardMaterial color={color} roughness={0.5} emissive={color} emissiveIntensity={0.55} />
      </mesh>
      {[0.45, 0.3, 0.15, 0, -0.15, -0.3].map((y, i) => (
        <mesh key={y} position={[i === 0 ? -0.15 : 0, y, 0.01]}>
          <planeGeometry args={[i === 0 ? 0.5 : 0.8, 0.05]} />
          <meshBasicMaterial color={i === 0 ? '#1B55F5' : '#D9E8FF'} />
        </mesh>
      ))}
    </group>
  );
}

/** Watches ~2 seconds of frames after warm-up; a device that cannot keep ~24 fps gets the static hero instead. */
function FpsGuard({ onSlow }) {
  const warm = useRef(0);
  const samples = useRef([]);
  const done = useRef(false);
  useFrame((_s, dt) => {
    if (done.current) return;
    if (warm.current < 3) { warm.current += 1; return; } // first frames compile shaders / upload textures
    samples.current.push(dt);
    const total = samples.current.reduce((a, b) => a + b, 0);
    if (samples.current.length >= 30 || total > 2) {
      done.current = true;
      const sorted = samples.current.slice().sort((a, b) => a - b);
      if (sorted[Math.floor(sorted.length / 2)] > 1 / 24) onSlow?.();
    }
  });
  return null;
}

function Rings() {
  const ref = useRef();
  useFrame((_s, dt) => { if (ref.current) ref.current.rotation.z += dt * 0.15; });
  return (
    <group ref={ref} position={[0.3, 0, -1.2]}>
      <mesh><torusGeometry args={[2.6, 0.012, 16, 120]} /><meshBasicMaterial color="#8EBEFF" /></mesh>
      <mesh rotation={[0, 0, 1]}><torusGeometry args={[3.2, 0.008, 16, 120]} /><meshBasicMaterial color="#BCD7FF" /></mesh>
    </group>
  );
}

/**
 * Loaded only on capable desktops, after first paint / idle (see Landing).
 * Renders only while on screen and the tab is visible (frameloop "never" otherwise), dpr capped at 1.5.
 */
export default function Hero3D({ onReady, onSlow }) {
  const pointer = useRef({ x: 0, y: 0 });
  const wrap = useRef(null);
  const [active, setActive] = useState(true);

  useEffect(() => {
    const el = wrap.current;
    let onScreen = true;
    const update = () => setActive(onScreen && !document.hidden);
    const io = 'IntersectionObserver' in window
      ? new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; update(); }, { threshold: 0.01 })
      : null;
    if (io && el) io.observe(el);
    document.addEventListener('visibilitychange', update);
    return () => { if (io) io.disconnect(); document.removeEventListener('visibilitychange', update); };
  }, []);

  return (
    <div
      ref={wrap}
      className="h-full w-full"
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        pointer.current = { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: ((e.clientY - r.top) / r.height) * 2 - 1 };
      }}
    >
      <Canvas
        camera={{ position: [0, 0, 7.6], fov: 42 }}
        dpr={[1, 1.5]}
        frameloop={active ? 'always' : 'never'}
        gl={{ antialias: true, alpha: true, powerPreference: 'low-power' }}
        onCreated={() => requestAnimationFrame(() => onReady?.())}
      >
        <ambientLight intensity={0.9} />
        <directionalLight position={[3, 4, 5]} intensity={1.4} />
        <pointLight position={[-4, -2, 3]} intensity={30} color="#599AFF" />
        <FpsGuard onSlow={onSlow} />
        <Rings />
        <Phone pointer={pointer} />
        <Paper position={[-1.75, 1.25, -0.4]} rotation={[0.2, 0.5, 0.25]} speed={0.9} />
        <Paper position={[2.0, -1.2, 0.3]} rotation={[-0.1, -0.5, -0.2]} speed={1.1} scale={0.85} />
        <Paper position={[-1.5, -1.5, 0.6]} rotation={[0.1, 0.3, 0.4]} speed={0.7} scale={0.7} color="#F4F8FF" />
        <Paper position={[2.05, 1.6, -0.8]} rotation={[0.2, -0.4, -0.3]} speed={1.3} scale={0.6} />
      </Canvas>
    </div>
  );
}
