/** Project settings: deploy provider, environments, gates, budgets and autonomy, review criteria, repository. */
import { memo, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { PRESETS } from '../core.ts';
import type { Autonomy, Project } from '../core.ts';
import { api } from '../api.ts';
import { go } from '../router.ts';
import { toast } from '../store.ts';
import { count, cx, nameOf } from '../lib.ts';
import { CheckList, ConnectButton, ProviderPicker, ProviderSteps, providerName, useProviders } from '../providers.tsx';
import type { DeployCheck, Provider } from '../providers.tsx';
import { useReturnFocus } from '../components/hooks.ts';
import { Btn, Field, Icon, Seg, Switch, TextField, useAgents } from '../components/ui.tsx';
import { ProjectHead } from './Project.tsx';

const AUTONOMY: [Autonomy, string][] = [['each-stage', 'Ask at each stage'], ['before-ship', 'Ask before shipping'], ['low-risk', 'Ship low risk on its own'], ['full-auto', 'Full auto']];
const SHIP_RULE: Record<Autonomy, string> = { 'each-stage': 'Asks you at every stage', 'before-ship': 'Asks you before shipping', 'low-risk': 'Low risk ships on its own', 'full-auto': 'Ships on its own' };

/**
 * One provider's form, drawn from the fields the server lists. Plain fields are saved with the project.
 * Secret fields are write-only: sent once, stored encrypted, never read back.
 */
function ProviderForm({ p, d }: { p: Project; d: Provider }) {
  const [cfg, setCfg] = useState(p.deploy.config), [secret, setSecret] = useState<Record<string, string>>({});
  const cfgKey = JSON.stringify(p.deploy.config);
  useEffect(() => { setCfg(JSON.parse(cfgKey) as Record<string, string>); setSecret({}); }, [d.id, cfgKey]);
  const secrets = d.fields.filter(f => f.secret), stored = p.deploy.connected;
  const [checks, setChecks] = useState<DeployCheck[] | null>(null);
  const test = async () => { setChecks(await api.checkDeploy(p.id)); };
  // A provider that signs in on this machine has no stored secret to go by, so the page asks the server whether the sign-in works.
  useEffect(() => { setChecks(null); if (d.connect && !stored && p.deploy.provider === d.id) void api.checkDeploy(p.id).then(setChecks, () => {}); }, [d.id, d.connect, stored, p.id, p.deploy.provider]);
  const signedIn = !!d.connect && !stored && !!checks?.length && checks.every(c => c.ok), connected = stored || signedIn;

  async function save() {
    const values = Object.fromEntries(secrets.map(f => [f.key, (secret[f.key] ?? '').trim()]).filter(([, v]) => v));
    const config = Object.fromEntries(d.fields.filter(f => !f.secret).map(f => [f.key, (cfg[f.key] ?? '').trim()]).filter(([, v]) => v));
    if (secrets.length && !connected && !d.connect && !Object.keys(values).length) throw new Error(secrets.length === 1 ? `Enter the ${secrets[0]!.label.toLowerCase()} first.` : 'Enter the credentials first.');
    if (JSON.stringify(config) !== cfgKey) await api.patchProject(p.id, { deploy: { ...p.deploy, config } });
    if (Object.keys(values).length) { await api.putSecrets(p.id, d.id, values); setSecret({}); }
    toast(`${d.name} settings saved.`);
    // Try them right away, so a wrong key shows up now and not at the first deploy.
    await test().catch(() => {});
  }
  return (
    <form className="panel prov-detail" key={d.id} onSubmit={e => e.preventDefault()}>
      <div className="prov-head"><b>{d.name}</b><span className="chip">{d.tag}</span><span className="sp" />
        {secrets.length > 0 && <span className={cx('chip', connected && 'ok')}>{connected && <span className="dot ok" />}{connected ? 'Connected' : 'Not connected'}</span>}
      </div>
      {d.status === 'untested' && <p className="hint flush">Not yet tested against a live account. Check the first deploy yourself.</p>}
      {d.fields.length ? <>
        {!connected && <ProviderSteps d={d} />}
        {!connected && <ConnectButton d={d} />}
        <div className="grid2">
          {d.fields.map(f => {
            const id = `pf-${f.key}`, long = f.placeholder?.startsWith('-----');
            if (!f.secret) return <TextField key={f.key} label={f.label} id={id} mono value={cfg[f.key] ?? ''} placeholder={f.placeholder} spellCheck={false} autoComplete="off" onChange={v => setCfg({ ...cfg, [f.key]: v })} />;
            const props = { className: 'input mono', id, value: secret[f.key] ?? '', placeholder: stored ? 'Stored. Enter a new one to replace it.' : f.placeholder ?? 'Stored encrypted, never shown again.', spellCheck: false };
            return (
              <Field key={f.key} label={f.label} id={id} className={long ? 'span2' : undefined}>
                {long ? <textarea {...props} rows={3} onChange={e => setSecret({ ...secret, [f.key]: e.target.value })} /> : <input {...props} type="password" autoComplete="off" onChange={e => setSecret({ ...secret, [f.key]: e.target.value })} />}
              </Field>
            );
          })}
        </div>
        {secrets.length > 0 && <p className="hint">Secrets are stored encrypted on this server and never shown again.{d.id === 'vercel' ? ' The Hobby plan is for personal, non-commercial projects.' : ''}</p>}
        <div className="below tight"><Btn icon="plug" type="submit" onClick={save}>{secrets.length ? (stored ? 'Save changes' : d.connect ? 'Save' : `Save and connect ${d.name}`) : 'Save'}</Btn>{(connected || d.connect) && <Btn onClick={test}>Test the connection</Btn>}{stored && d.connect && <Btn onClick={async () => { await api.removeSecrets(p.id); setChecks(null); toast(`The stored token is gone. ${d.name} now uses the sign-in of this machine.`); }}>Remove the stored token</Btn>}</div>
        {checks && (checks.length ? <CheckList checks={checks} /> : <p className="hint">Saved. This provider has no connection test.</p>)}
      </> : <p className="muted">Nothing to set up. Tasks stop at the pull request, and you merge and deploy yourself.</p>}
    </form>
  );
}

type Draft = Pick<Project, 'name' | 'desc' | 'repo' | 'branchMain' | 'branchStaging' | 'gates' | 'budgets' | 'criteria' | 'defaultPreset'>;
const draftOf = (p: Project): Draft => ({ name: p.name, desc: p.desc, repo: p.repo, branchMain: p.branchMain, branchStaging: p.branchStaging, gates: p.gates, budgets: p.budgets, criteria: p.criteria, defaultPreset: p.defaultPreset });

export default memo(function Settings({ p }: { p: Project }) {
  const ag = useAgents(), providers = useProviders().list;
  const [d, setD] = useState(() => draftOf(p));
  const saved = JSON.stringify(draftOf(p));
  useEffect(() => setD(JSON.parse(saved) as Draft), [saved]);
  const dirty = JSON.stringify(d) !== saved;
  const [confirm, setConfirm] = useState(false);
  useReturnFocus(confirm, '.confirm');
  const up = (patch: Partial<Draft>) => setD({ ...d, ...patch });
  const builder = nameOf(ag, 'builder', 'the builder'), shipper = nameOf(ag, 'shipper', 'the shipper');
  const num = (v: string, min: number) => Math.max(min, Math.round(Number(v)) || min);
  const provider = providers?.find(x => x.id === p.deploy.provider);

  async function save() {
    if (!d.name.trim()) throw new Error('The project needs a name.');
    if (!d.branchMain.trim()) throw new Error('The production branch cannot be empty.');
    await api.patchProject(p.id, { ...d, gates: d.gates.filter(g => g.cmd.trim()), criteria: d.criteria.filter(c => c.text.trim()) });
    toast('Settings saved.');
  }
  const env = (name: string, branch: ReactNode, rule: string) => (
    <div className="panel env"><b>{name}</b><span className="muted">{providerName(providers, p.deploy.provider)}</span>{branch}<span className="muted small hide-phone">{rule}</span></div>
  );

  return (
    <div className="page">
      <ProjectHead p={p} tab="settings" />
      <div className="form">
        <section>
          <h2>Deploy</h2><p>Pick where this project goes live. With Vercel the whole path is hands-free; other providers need credentials once.</p>
          <ProviderPicker value={p.deploy.provider} onPick={id => void api.patchProjectNow(p.id, { deploy: { provider: id, config: {}, connected: false } })} />
          {provider && <ProviderForm p={p} d={provider} />}
          <p className="locked"><Icon n="lock" />Deploy credentials never reach an agent. The runner deploys; {shipper} decides and reports.</p>
        </section>
        <section>
          <h2>Environments</h2><p>Task pull requests target staging when it is on, and the production branch otherwise. One provider serves all three.</p>
          <div className="envs">
            {env('Preview', <span className="mono c faint">bytery/&lt;task-id&gt;</span>, 'Every task, automatic')}
            {env('Staging', <span className="env-branch"><Switch on={d.branchStaging !== null} label="Use a staging branch" onChange={on => up({ branchStaging: on ? 'staging' : null })} />{d.branchStaging !== null ? <input className="input mono" value={d.branchStaging} aria-label="Staging branch" onChange={e => up({ branchStaging: e.target.value })} /> : <span className="faint">Off</span>}</span>, 'Merges when checks pass')}
            {env('Production', <input className="input mono" value={d.branchMain} aria-label="Production branch" onChange={e => up({ branchMain: e.target.value })} />, SHIP_RULE[p.autonomy])}
          </div>
          <div className="below tight"><Btn icon="deploy" disabled={p.branchStaging === null} title={p.branchStaging === null ? 'Turn on a staging branch and save first' : undefined} onClick={() => api.promote(p.id).then(() => toast(`Promoting ${p.branchStaging} to ${p.branchMain} through the same checks`))}>Promote staging to production</Btn></div>
        </section>
        <section>
          <h2>Gates</h2><p>Shell checks that run before any model reviews the work. A failure goes back to {builder} with the output.</p>
          <div className="gates">
            {d.gates.map((g, k) => (
              <div className="gate-row" key={k}>
                <input className="input" value={g.name} aria-label="Gate name" placeholder="Name" onChange={e => up({ gates: d.gates.map((x, i) => i === k ? { ...x, name: e.target.value } : x) })} />
                <input className="input mono" value={g.cmd} aria-label={`${g.name || 'Gate'} command`} placeholder="npm test" spellCheck={false} onChange={e => up({ gates: d.gates.map((x, i) => i === k ? { ...x, cmd: e.target.value } : x) })} />
                <Btn variant="ghost" iconOnly icon="trash" aria-label={`Remove ${g.name || 'gate'}`} onClick={() => up({ gates: d.gates.filter((_, i) => i !== k) })} />
              </div>
            ))}
            {!d.gates.length && <p className="hint">No gates. Work goes straight from {builder} to the model reviews.</p>}
          </div>
          <div className="below tight"><Btn icon="plus" onClick={() => up({ gates: [...d.gates, { name: '', cmd: '' }] })}>Add a gate</Btn></div>
        </section>
        <section>
          <h2>Budgets and autonomy</h2><p>When a budget runs out the task moves to Blocked and {nameOf(ag, 'chief', 'the chief of staff')} asks you one question.</p>
          <div className="grid2">
            <TextField label="Turns per task" id="b-turns" mono type="number" min={1} value={d.budgets.turns} onChange={v => up({ budgets: { ...d.budgets, turns: num(v, 1) } })} />
            <TextField label="Loop-back rounds per task" id="b-rounds" mono type="number" min={1} value={d.budgets.rounds} onChange={v => up({ budgets: { ...d.budgets, rounds: num(v, 1) } })} />
            <div className="field span2"><span className="lbl">Autonomy</span><Seg className="wrap" label="Autonomy" value={p.autonomy} options={AUTONOMY} onChange={v => void api.patchProjectNow(p.id, { autonomy: v })} /></div>
          </div>
        </section>
        <section>
          <h2>Review criteria</h2><p>Your rules, in plain words. {nameOf(ag, 'reviewer', 'The reviewer')} checks every change against them, and each one appears on the Guardrails screen.</p>
          {d.criteria.length > 0 && <div className="rows">
            {d.criteria.map((c, k) => (
              <div className="row crit" key={c.id}>
                <input className="input" value={c.text} aria-label="Criterion" placeholder="Money math uses integer cents" onChange={e => up({ criteria: d.criteria.map((x, i) => i === k ? { ...x, text: e.target.value } : x) })} />
                <span className="muted num small">{count(c.hits, 'finding')}, {c.fixed} fixed</span>
                <Btn variant="ghost" iconOnly icon="trash" aria-label="Remove criterion" onClick={() => up({ criteria: d.criteria.filter((_, i) => i !== k) })} />
              </div>
            ))}
          </div>}
          <div className="below tight"><Btn icon="plus" onClick={() => up({ criteria: [...d.criteria, { id: `c-${Date.now().toString(36)}`, text: '', hits: 0, fixed: 0 }] })}>Add a criterion</Btn></div>
        </section>
        <section>
          <h2>Repository</h2><p>Each task works in its own worktree and branch.</p>
          <div className="grid2">
            <TextField label="Project name" id="r-name" value={d.name} onChange={v => up({ name: v })} />
            <TextField label="Description" id="r-desc" value={d.desc} onChange={v => up({ desc: v })} />
            <TextField label="Repository" id="r-repo" mono value={d.repo} spellCheck={false} onChange={v => up({ repo: v })} />
            <Field label="Default preset" id="r-preset"><select className="input" id="r-preset" value={d.defaultPreset} onChange={e => up({ defaultPreset: e.target.value })}>{PRESETS.map(x => <option value={x.id} key={x.id}>{x.name}</option>)}</select></Field>
          </div>
        </section>
        <section>
          <h2>Delete this project</h2><p>Removes the project, its tasks and its worktrees from Bytery. The repository itself is not touched.</p>
          <Btn variant="danger" aria-expanded={confirm} onClick={() => setConfirm(!confirm)}>Delete project</Btn>
          {confirm && <div className="below tight confirm"><span>Delete {p.name} and its tasks from Bytery?</span><Btn variant="danger" icon="trash" onClick={() => api.deleteProject(p.id).then(() => { toast(`${p.name} deleted.`); go('/dashboard'); })}>Yes, delete {p.name}</Btn><Btn variant="ghost" autoFocus onClick={() => setConfirm(false)}>Keep it</Btn></div>}
        </section>
      </div>
      <div className={cx('savebar', dirty && 'on')} role="region" aria-label="Unsaved changes" inert={!dirty}>
        <span>You have unsaved changes.</span><span className="sp" />
        <Btn variant="ghost" onClick={() => setD(JSON.parse(saved) as Draft)}>Discard</Btn>
        <Btn variant="primary" onClick={save}>Save settings</Btn>
      </div>
    </div>
  );
});
