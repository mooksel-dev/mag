import type { Api } from '../shared/types.ts'

declare global {
  // The bridge the preload exposes on window.
  // eslint-disable-next-line no-var
  var mag: Api
}

export const api = (): Api => globalThis.mag
