import { memo, useState } from 'react';
import type { DeployProvider } from '../core.ts';
import { api } from '../api.ts';
import { go } from '../router.ts';
import { toast } from '../store.ts';
import { nameOf } from '../lib.ts';
import { ProviderPicker } from '../providers.tsx';
import { Btn, PageHead, PresetStrip, TextField, useAgents } from '../components/ui.tsx';

export const NewProject = memo(function NewProject() {
  const ag = useAgents(), planner = nameOf(ag, 'planner', 'The planner');
  const [name, setName] = useState(''), [intent, setIntent] = useState(''), [repo, setRepo] = useState('');
  const [provider, setProvider] = useState<DeployProvider>('vercel');
  const [error, setError] = useState('');
  const existing = repo.trim() !== '';

  async function create() {
    const problem = !name.trim() ? 'Give the project a name.' : !existing && !intent.trim() ? 'Describe the app, or enter a repository to use.' : '';
    setError(problem);
    if (problem) throw new Error(problem);
    const p = await api.createProject({ name: name.trim(), desc: intent.trim().split('\n')[0] || undefined, repo: repo.trim() || undefined, intent: intent.trim() || undefined, deployProvider: provider });
    toast(existing ? `${p.name} added.` : `${p.name} created. ${planner} is planning it.`);
    go(`/p/${p.id}`);
  }

  return (
    <form className="page narrow" onSubmit={e => e.preventDefault()}>
      <PageHead title="New project">Describe the app. {planner} plans it, {nameOf(ag, 'builder', 'the builder')} scaffolds a repository, and {nameOf(ag, 'shipper', 'the shipper')} publishes it. You get a live URL.</PageHead>
      <div className="gap-top"><TextField label="Name" id="np-name" value={name} onChange={setName} placeholder="Orbit" autoComplete="off" aria-invalid={!!error && !name.trim()} /></div>
      <div className="intent gap-top">
        <textarea rows={3} value={intent} onChange={e => setIntent(e.target.value)} placeholder="A habit tracker with streaks and a weekly summary" aria-label="Describe the app" />
        <div className="intent-bar"><span className="chip">{existing ? 'Existing repository' : 'New project'}</span>{!existing && <PresetStrip id="new-project" />}<span className="sp" /></div>
      </div>
      <div className="gap-top"><TextField label="Repository, if you already have one" id="np-repo" mono value={repo} onChange={setRepo} placeholder="github.com/you/orbit or /home/you/code/orbit" autoComplete="off" spellCheck={false} hint="Leave it empty and Bytery creates the repository from your description." /></div>
      <h2 className="sec">Where it goes live</h2>
      <ProviderPicker value={provider} onPick={setProvider} hidePlanned />
      <p className="hint">Vercel's free Hobby plan is for personal, non-commercial projects. You can pick another provider later in the project settings.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="below"><Btn variant="primary" type="submit" onClick={create}>{existing ? 'Add project' : 'Create and build'}</Btn></div>
    </form>
  );
});
