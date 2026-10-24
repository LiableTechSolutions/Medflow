import { restore } from './global-setup'

/** Puts back the settings remembered before the run (see global-setup.ts). */
export default async function globalTeardown() {
  await restore().catch(() => {})
}
