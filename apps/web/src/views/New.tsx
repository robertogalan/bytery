import { useState } from 'react';
import type { DeployProvider } from '../core.ts';
import { api } from '../api.ts';
import { go } from '../router.ts';
import { toast } from '../store.ts';
import { PROVIDERS } from '../providers.ts';
import { Btn, PresetStrip, useAgents } from '../components/ui.tsx';

export function NewProject() {
  const ag = useAgents();
  const [name, setName] = useState(''), [intent, setIntent] = useState(''), [repo, setRepo] = useState('');
  const [provider, setProvider] = useState<DeployProvider>('vercel');
  const [error, setError] = useState('');
  const existing = repo.trim() !== '';

  async function create() {
    if (!name.trim()) { setError('Give the project a name.'); throw new Error('Give the project a name.'); }
    if (!existing && !intent.trim()) { setError('Describe the app, or enter a repository to use.'); throw new Error('Describe the app, or enter a repository to use.'); }
    setError('');
    const p = await api.createProject({ name: name.trim(), desc: intent.trim().split('\n')[0] || undefined, repo: repo.trim() || undefined, intent: intent.trim() || undefined, deployProvider: provider });
    toast(existing ? `${p.name} added.` : `${p.name} created. ${ag.planner?.name ?? 'The planner'} is planning it.`);
    go(`/p/${p.id}`);
  }

  return (
    <div className="page narrow">
      <h1 tabIndex={-1}>New project</h1>
      <p className="sub">Describe the app. {ag.planner?.name ?? 'The planner'} plans it, {ag.builder?.name ?? 'the builder'} scaffolds a repository, and {ag.shipper?.name ?? 'the shipper'} publishes it. You get a live URL.</p>
      <div className="field gap-top">
        <label htmlFor="np-name">Name</label>
        <input className="input" id="np-name" value={name} onChange={e => setName(e.target.value)} placeholder="Orbit" autoComplete="off" aria-invalid={!!error && !name.trim()} />
      </div>
      <div className="intent gap-top">
        <textarea rows={3} value={intent} onChange={e => setIntent(e.target.value)} placeholder="A habit tracker with streaks and a weekly summary" aria-label="Describe the app" />
        <div className="intent-bar"><span className="chip">{existing ? 'Existing repository' : 'New project'}</span>{!existing && <PresetStrip id="new-project" />}<span className="sp" /></div>
      </div>
      <div className="field gap-top">
        <label htmlFor="np-repo">Repository, if you already have one</label>
        <input className="input mono" id="np-repo" value={repo} onChange={e => setRepo(e.target.value)} placeholder="github.com/you/orbit or /home/you/code/orbit" autoComplete="off" spellCheck={false} />
        <span className="hint">Leave it empty and Bytery creates the repository from your description.</span>
      </div>
      <h2 className="sec">Where it goes live</h2>
      <div className="providers">
        {PROVIDERS.slice(0, 4).map(d => (
          <button type="button" className="prov" key={d.id} aria-pressed={d.id === provider} onClick={() => setProvider(d.id)}><b>{d.name}<span className="chip">{d.tag}</span></b><small>{d.note}</small></button>
        ))}
      </div>
      <p className="hint">Vercel's free Hobby plan is for personal, non-commercial projects. You can pick another provider later in the project settings.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="below"><Btn variant="primary" onClick={create}>{existing ? 'Add project' : 'Create and build'}</Btn></div>
    </div>
  );
}
