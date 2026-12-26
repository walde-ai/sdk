// The published types of the SDK cannot name the engine's private package, so
// the SDK declares the port itself. This assignment fails to compile when one
// of the two changes alone. Its package has to be built before.
import { createLocalEngine } from '@walde.ai/local-engine';

import type { CreateLocalEngine } from '../local-engine';

export const engineFitsThePort: CreateLocalEngine = createLocalEngine;
