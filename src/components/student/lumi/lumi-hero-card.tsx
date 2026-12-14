'use client';

import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { motion, useAnimate } from 'motion/react';
import { LUMI_FALLBACK_SCENE, LUMI_SCENES } from './lumiScenes';
import { lumiStore } from './lumi-store';

const noScene = () => null;

/**
 * Home hero: a square Lumi illustration filling the card, with the practice button over its bottom edge.
 * Only the chosen scene's image is requested. Tapping the picture makes Lumi bounce; it never starts practice.
 */
export function LumiHeroCard({ studentId, alt, children }: { studentId: string; alt: string; children: ReactNode }) {
  const store = lumiStore();
  const scene = useSyncExternalStore(store.subscribe, () => store.sceneFor(studentId), noScene);

  return (
    <div
      data-testid="lumi-card"
      className="relative aspect-square w-full overflow-hidden rounded-[28px] bg-primary shadow-[0_20px_40px_-20px_var(--primary)]"
    >
      {scene !== null && <LumiImage key={scene} scene={scene} alt={alt} />}
      <div className="absolute inset-x-4 bottom-4 z-10">{children}</div>
    </div>
  );
}

function LumiImage({ scene, alt }: { scene: string; alt: string }) {
  const [shown, setShown] = useState(scene);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const src = LUMI_SCENES.find((s) => s.id === shown)?.src;

  function onError() {
    const fallback = LUMI_SCENES.find((s) => s.id === LUMI_FALLBACK_SCENE);
    if (fallback && fallback.id !== shown) {
      setLoaded(false);
      setShown(fallback.id);
    } else {
      setFailed(true);
    }
  }

  if (!src || failed) return null;

  return (
    <motion.div
      ref={scope}
      className="absolute inset-0 cursor-pointer select-none"
      initial={{ opacity: 0 }}
      animate={{ opacity: loaded ? 1 : 0 }}
      transition={{ duration: 0.35, ease: 'easeOut' }}
      onClick={() => void animate(scope.current, { scale: [1, 1.025, 1] }, { duration: 0.35, ease: 'easeOut' })}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a single pre-sized WebP; next/image would add nothing here */}
      <img
        key={src}
        src={src}
        alt={alt}
        data-testid="lumi-image"
        data-scene={shown}
        width={1254}
        height={1254}
        decoding="async"
        fetchPriority="high"
        draggable={false}
        className="size-full object-cover"
        ref={(img) => {
          // A cached image can finish before React attaches onLoad.
          if (img?.complete && img.naturalWidth > 0) setLoaded(true);
        }}
        onLoad={() => setLoaded(true)}
        onError={onError}
      />
    </motion.div>
  );
}
