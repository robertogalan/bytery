import { memo, useState } from 'react';
import type { DeployProvider } from '../core.ts';
import { api } from '../api.ts';
import { go } from '../router.ts';
import { toast } from '../store.ts';
import { nameOf } from '../lib.ts';
import { ConnectButton, ProviderPicker, ProviderSteps, useProviders } from '../providers.tsx';
import { Btn, PageHead, PresetStrip, TextField, useAgents } from '../components/ui.tsx';

export const NewProject = memo(function NewProject() {
  const ag = useAgents(), planner = nameOf(ag, 'planner', 'The planner');
  const [name, setName] = useState(''), [intent, setIntent] = useState(''), [repo, setRepo] = useState('');
  const [provider, setProvider] = useState<DeployProvider>('vercel');
  const [error, setError] = useState('');
  // A provider with setup steps (Vercel) is connected right here, so nobody finds out at the first deploy that it was skipped.
  // Once a provider is connected for every project there is nothing to ask for here.
  const picked = useProviders().list?.find(x => x.id === provider), guided = picked?.steps?.length && !picked.shared ? picked : null;
  const [secret, setSecret] = useState<Record<string, string>>({}), [later, setLater] = useState(false), [signing, setSigning] = useState(false);
  const existing = repo.trim() !== '';

  async function create() {
    const values = Object.fromEntries((guided?.fields ?? []).filter(f => f.secret).map(f => [f.key, (secret[f.key] ?? '').trim()]).filter(([, v]) => v));
    const problem = !name.trim() ? 'Give the project a name.' : !existing && !intent.trim() ? 'Describe the app, or enter a repository to use.'
      : guided && !later && !signing && !Object.keys(values).length ? `Connect ${guided.name} with the steps above, or tick "I will connect it later".` : '';
    setError(problem);
    if (problem) throw new Error(problem);
    const p = await api.createProject({ name: name.trim(), desc: intent.trim().split('\n')[0] || undefined, repo: repo.trim() || undefined, intent: intent.trim() || undefined, deployProvider: provider });
    toast(existing ? `${p.name} added.` : `${p.name} created. ${planner} is planning it.`);
    if (guided && (signing || Object.keys(values).length)) {
      if (Object.keys(values).length) await api.putSharedSecrets(guided.id, values);
      const failed = (await api.checkDeploy(p.id).catch(() => [])).find(c => !c.ok);
      // Something is off with the connection: land on the settings, where the test result is shown.
      if (failed) { toast(`${guided.name}: ${failed.label} did not pass. ${failed.fix ?? ''}`.trim()); go(`/p/${p.id}/settings`); return; }
    }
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
      {guided && (
        <div className="panel prov-detail gap-top">
          <div className="prov-head"><b>Connect {guided.name}</b></div>
          <ProviderSteps d={guided} />
          <ConnectButton d={guided} onStart={() => setSigning(true)} />
          {guided.fields.filter(f => f.secret).map(f => <TextField key={f.key} label={guided.connect ? `${f.label} (only if you cannot sign in from this machine)` : f.label} id={`np-${f.key}`} type="password" mono value={secret[f.key] ?? ''} placeholder={f.placeholder} autoComplete="off" spellCheck={false} onChange={v => setSecret({ ...secret, [f.key]: v })} />)}
          <label className="opt gap-top"><input type="checkbox" checked={later} onChange={e => setLater(e.target.checked)} /> <span>I will connect it later. Until then tasks stop before going live.</span></label>
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="below"><Btn variant="primary" type="submit" onClick={create}>{existing ? 'Add project' : 'Create and build'}</Btn></div>
    </form>
  );
});
