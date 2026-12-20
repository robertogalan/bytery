/** Deploy providers. The server owns the list, each provider's fields and what is ready: GET /api/providers. */
import { useEffect, useState } from 'react';
import type { DeployProvider } from './core.ts';
import { get, set, useStore } from './store.ts';
import { transport } from './transport.ts';
import { api } from './api.ts';
import { Btn, Skeleton } from './components/ui.tsx';

export interface ProviderField { key: string; label: string; secret: boolean; placeholder?: string }
export interface Provider { id: DeployProvider; name: string; tag: string; note: string; status: 'ready' | 'untested' | 'planned'; fields: ProviderField[]; steps?: string[]; connect?: boolean; shared?: boolean }
export interface DeployCheck { label: string; ok: boolean; fix?: string }

/** How to get the credentials, in order. New users skip a form they do not understand, so the steps sit right above it. */
export const ProviderSteps = ({ d }: { d: Provider }) => d.steps?.length ? <ol className="steps-list">{d.steps.map(s => <li key={s}>{s}</li>)}</ol> : null;
/** Starts the provider's sign-in on the Bytery machine and shows the link to approve it. `onStart` tells the form a sign-in is under way. */
export function ConnectButton({ d, onStart }: { d: Provider; onStart?: () => void }) {
  const [url, setUrl] = useState('');
  if (!d.connect) return null;
  const start = async () => { const r = await api.connectProvider(d.id); setUrl(r.url); onStart?.(); window.open(r.url, '_blank', 'noopener'); };
  return (
    <div className="connect">
      <Btn icon="plug" onClick={start}>{url ? `Get a new ${d.name} link` : `Connect ${d.name}`}</Btn>
      {url && <p className="hint" role="status">Approve the sign-in on this page, then come back: <a href={url} target="_blank" rel="noopener noreferrer">{url}</a></p>}
    </div>
  );
}
/** What the server found when it tried the stored settings. */
export const CheckList = ({ checks }: { checks: DeployCheck[] }) => (
  <ul className="checks" aria-live="polite">{checks.map(c => <li key={c.label} className={c.ok ? 'ok' : 'bad'}><b>{c.ok ? 'OK' : 'Fix'}</b><span>{c.label}{c.fix && <small>{c.fix}</small>}</span></li>)}</ul>
);

let loading = false;
export function loadProviders() {
  if (loading) return;
  loading = true;
  set({ providersError: '' });
  transport.request<Provider[]>('GET', '/api/providers')
    .then(providers => set({ providers }), e => set({ providersError: e instanceof Error ? e.message : 'Could not load the deploy providers.' }))
    .finally(() => { loading = false; });
}
/** The provider list, fetched once per page load. `list` is null while it loads or after an error. */
export function useProviders() {
  const list = useStore(s => s.providers), error = useStore(s => s.providersError);
  useEffect(() => { if (!get().providers) loadProviders(); }, []);
  return { list, error };
}
export const providerName = (list: Provider[] | null, id: DeployProvider) => list?.find(p => p.id === id)?.name ?? id;

/** Pick where a project goes live. Planned providers are shown but cannot be picked. */
export function ProviderPicker({ value, onPick, hidePlanned }: { value: DeployProvider; onPick: (id: DeployProvider) => void; hidePlanned?: boolean }) {
  const { list, error } = useProviders();
  if (error) return <p className="form-error" role="alert">{error} <button type="button" className="link" onClick={loadProviders}>Try again</button></p>;
  if (!list) return <Skeleton label="Loading the deploy providers" />;
  return (
    <div className="providers" role="group" aria-label="Deploy provider">
      {list.filter(x => !hidePlanned || x.status !== 'planned').map(x => (
        <button type="button" className="prov" key={x.id} aria-pressed={x.id === value} disabled={x.status === 'planned'} onClick={() => x.id !== value && onPick(x.id)}>
          <b>{x.name}<span className="chip">{x.status === 'planned' ? 'Planned' : x.tag}</span></b><small>{x.note}</small>
          {x.status === 'untested' && <small className="untested">Not yet tested against a live account</small>}
        </button>
      ))}
    </div>
  );
}
