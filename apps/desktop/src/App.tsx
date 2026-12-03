import { OfficePage } from './components/pages/OfficePage.tsx';
import type { TauriBridge } from './domain/ports/desktop-bridge.ts';
import { createTauriBridge } from './infrastructure/tauri/create-bridge.ts';

const defaultBridge = createTauriBridge();

export const App = ({ bridge = defaultBridge }: { bridge?: TauriBridge }) => (
  <OfficePage bridge={bridge} />
);
