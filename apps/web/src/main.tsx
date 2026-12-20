import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { apply, set } from './store.ts';
import { transport } from './transport.ts';
import './styles.css';

transport.connect(apply, conn => set({ conn }));
createRoot(document.getElementById('root')!).render(<App />);
