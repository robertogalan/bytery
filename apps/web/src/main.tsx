import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { apply, get, set } from './store.ts';
import { transport } from './transport.ts';
import './styles.css';

transport.connect(apply, conn => set({ conn }));
// Dev only: lets a test push messages into the store and read it back.
if (import.meta.env.DEV) Object.assign(window, { __bytery: { apply, get, set } });
createRoot(document.getElementById('root')!).render(<App />);
