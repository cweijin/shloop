import { randomBytes } from 'node:crypto';

// An isolated scenario can supply a repeatable namespace for server-side arm assignment.
export const EXPERIMENT_BOOT = Symbol('EXPERIMENT_BOOT');
export const newExperimentBoot = () => randomBytes(3).toString('hex');
