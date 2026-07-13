import { nanoid } from 'nanoid';

export function newProjectId(): string {
  return nanoid();
}

export function newObjectId(): string {
  return nanoid();
}

export function newMeasurementId(): string {
  return nanoid();
}
