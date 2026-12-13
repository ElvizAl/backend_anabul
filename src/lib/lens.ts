import { LensClient } from '@anvia/lens';

export const lens = new LensClient({ optional: true, captureMode: 'safe' });
export const lensObserver = lens.observer({ captureMode: 'safe' });
