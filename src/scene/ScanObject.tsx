// Mounts the currently-loaded scan's root Group (looked up from the scan/assets.ts registry by
// scanId) as a raw primitive. Never recreates THREE objects in React state - the registry already
// owns fully-materialized geometry/materials/BVH; this component only mounts/unmounts them and
// nudges the demand-frameloop renderer since every visual change must call invalidate().

import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { getScanAsset } from '@/scan/assets';
import { setScanXray } from '@/scan/pipeline/materials';
import { useStore } from '@/state/store';

export function ScanObject() {
  const scanId = useStore((s) => s.doc.scanId);
  const xray = useStore((s) => s.prefs.xray);
  const invalidate = useThree((s) => s.invalidate);

  // biome-ignore lint/correctness/useExhaustiveDependencies: invalidate is stable from useThree
  useEffect(() => {
    invalidate();
    return () => invalidate();
  }, [scanId]);

  // Applies the current x-ray preference to whichever scan is mounted - both when the toggle
  // changes and when a new scan loads while x-ray is already on (a freshly registered scan's
  // materials start opaque; this brings them in line with the current session preference).
  useEffect(() => {
    if (!scanId) return;
    const asset = getScanAsset(scanId);
    if (!asset) return;
    setScanXray(asset.root, xray);
    invalidate();
  }, [scanId, xray, invalidate]);

  if (!scanId) return null;

  const asset = getScanAsset(scanId);
  if (!asset) return null;

  return <primitive object={asset.root} />;
}
