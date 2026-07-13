// The single gate every load path (idb hydration here, and the future `.shelves` import in P6)
// must pass a stored document through before it becomes a `SceneDoc` the rest of the app trusts.
// CLAUDE.md invariant #7: `SceneDoc.schemaVersion` + `migrateSceneDoc` gate every load path.
//
// This is the read-path (raw storage -> validated `SceneDoc`). The write-path (doc slice ->
// `SceneDoc`) is `state/store.ts`'s `docToSceneDoc`, which stays there by design.
//
// There is only one schema version today, so this is currently a validating passthrough - it
// throws on anything that isn't a well-formed v1 doc rather than silently coercing it. When a v2
// is introduced, this becomes the stepwise N -> N+1 migration chain; callers never change.

import type { SceneDoc } from '@/core/types';
import { SCENE_SCHEMA_VERSION } from '@/core/types';

function fail(reason: string): never {
  throw new Error(`migrateSceneDoc: invalid SceneDoc - ${reason}`);
}

/**
 * Validates and returns `raw` as a current-schema `SceneDoc`, or throws. Never coerces garbage
 * into a plausible-looking doc - a corrupt/foreign payload must fail loudly, not degrade
 * silently into a broken scene.
 */
export function migrateSceneDoc(raw: unknown): SceneDoc {
  if (typeof raw !== 'object' || raw === null) {
    fail('not an object');
  }
  const doc = raw as Record<string, unknown>;

  if (doc.schemaVersion !== SCENE_SCHEMA_VERSION) {
    fail(`unsupported schemaVersion ${JSON.stringify(doc.schemaVersion)}`);
  }
  if (!Array.isArray(doc.objects)) {
    fail('objects is not an array');
  }
  if (!Array.isArray(doc.measurements)) {
    fail('measurements is not an array');
  }
  if (doc.scan !== null && typeof doc.scan !== 'undefined' && typeof doc.scan !== 'object') {
    fail('scan is neither null nor an object');
  }
  if (doc.camera !== null && typeof doc.camera !== 'undefined' && typeof doc.camera !== 'object') {
    fail('camera is neither null nor an object');
  }

  return {
    schemaVersion: SCENE_SCHEMA_VERSION,
    scan: (doc.scan as SceneDoc['scan'] | undefined) ?? null,
    objects: doc.objects as SceneDoc['objects'],
    measurements: doc.measurements as SceneDoc['measurements'],
    camera: (doc.camera as SceneDoc['camera'] | undefined) ?? null,
  };
}
