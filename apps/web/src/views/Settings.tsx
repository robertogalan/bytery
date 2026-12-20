/** Project settings: deploy provider, environments, gates, budgets and autonomy, review criteria, repository. */
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { PRESETS } from '../core.ts';
import type { Autonomy, DeployProvider, Project } from '../core.ts';
import { api } from '../api.ts';
import { go } from '../router.ts';
import { toast } from '../store.ts';
import { PROVIDERS, providerName } from '../providers.ts';
import { Btn, Icon, Seg, Switch, useAgents } from '../components/ui.tsx';
import { ProjectHead } from './Project.tsx';

const AUTONOMY: [Autonomy, string][] = [['each-stage', 'Ask at each stage'], ['before-ship', 'Ask before shipping'], ['low-risk', 'Ship low risk on its own'], ['full-auto', 'Full auto']];
const SHIP_RULE: Record<Autonomy, string> = { 'each-stage': 'Asks you at every stage', 'before-ship': 'Asks you before shipping', 'low-risk': 'Low risk ships on its own', 'full-auto': 'Ships on its own' };

/** Config fields are saved with the project. Secret fields are write-only: sent once, stored encrypted, never read back. */
function ProviderForm({ p }: { p: Project }) {
  const id = p.deploy.provider, d = PROVIDERS.find(x => x.id === id)!, ag = useAgents();
  const [cfg, setCfg] = useState(p.deploy.config), [secret, setSecret] = useState<Record<string, string>>({});
  const cfgKey = JSON.stringify(p.deploy.config);
  useEffect(() => { setCfg(JSON.parse(cfgKey) as Record<string, string>); setSecret({}); }, [id, cfgKey]);
  const c = (k: string, label: string, ph = '', mono = true) => (
    <div className="field"><label htmlFor={`cf-${k}`}>{label}</label><input className={mono ? 'input mono' : 'input'} id={`cf-${k}`} value={cfg[k] ?? ''} placeholder={ph} spellCheck={false} onChange={e => setCfg({ ...cfg, [k]: e.target.value })} /></div>
  );
  const s = (k: string, label: string, area = false) => (
    <div className={area ? 'field span2' : 'field'}><label htmlFor={`sc-${k}`}>{label}</label>
      {area ? <textarea className="input mono" id={`sc-${k}`} rows={2} value={secret[k] ?? ''} placeholder={p.deploy.connected ? 'Stored. Paste a new one to replace it.' : 'Stored encrypted, never shown again.'} spellCheck={false} onChange={e => setSecret({ ...secret, [k]: e.target.value })} />
        : <input className="input mono" id={`sc-${k}`} type="password" autoComplete="off" value={secret[k] ?? ''} placeholder={p.deploy.connected ? 'Stored. Enter a new one to replace it.' : 'Stored encrypted, never shown again.'} onChange={e => setSecret({ ...secret, [k]: e.target.value })} />}
    </div>
  );
  async function save() {
    const values = Object.fromEntries(Object.entries(secret).filter(([, v]) => v.trim()));
    if (JSON.stringify(cfg) !== JSON.stringify(p.deploy.config)) await api.patchProject(p.id, { deploy: { ...p.deploy, config: cfg } });
    if (Object.keys(values).length) { await api.putSecrets(p.id, id, values); setSecret({}); }
    else if (!p.deploy.connected && id !== 'actions') throw new Error('Enter the credentials first.');
    toast(`${d.name} settings saved.`);
  }
  const status = <span className={p.deploy.connected ? 'chip ok' : 'chip'}>{p.deploy.connected && <span className="dot ok" />}{p.deploy.connected ? 'Connected' : 'Not connected'}</span>;
  const saveBtn = (label: string) => <div className="below tight"><Btn icon="plug" onClick={save}>{label}</Btn></div>;
  let body;
  if (id === 'none') body = <p className="muted">Tasks stop at the pull request. You merge and deploy yourself.</p>;
  else if (id === 'vercel') body = <>
    {p.deploy.connected && <ul className="steps">
      {['Bytery created the Vercel project and linked it to the repository', p.stack ? `Framework detected: ${p.stack}` : 'The framework is detected from the repository', `Every task gets its own preview URL, used by ${ag.qa?.name ?? 'QA'} for browser checks`, `Merging to ${p.branchMain} deploys production; ${ag.shipper?.name ?? 'the shipper'} watches health and rolls back on failure`].map(t => <li key={t}><Icon n="check" /><span>{t}</span></li>)}
    </ul>}
    <div className="grid2 end">{s('token', 'Vercel access token')}{saveBtn(p.deploy.connected ? 'Replace token' : 'Connect Vercel')}</div>
    <p className="hint">The Hobby plan is for personal, non-commercial projects.</p>
  </>;
  else if (id === 'ssh') body = <>
    <div className="grid2">{c('host', 'Host', '203.0.113.24')}{c('user', 'User', 'deploy')}{s('key', 'Private key', true)}{c('command', 'Deploy command', 'bash scripts/deploy.sh')}{c('healthUrl', 'Health URL', 'https://example.com/health')}</div>
    {saveBtn('Save and connect')}
  </>;
  else if (id === 'aws') body = <>
    <div className="grid2">
      {s('accessKeyId', 'Access key ID')}{s('secretAccessKey', 'Secret access key')}{c('region', 'Region', 'us-east-1')}
      <div className="field"><span className="lbl">Target</span><Seg label="AWS target" value={cfg.target || 'amplify'} onChange={v => setCfg({ ...cfg, target: v })} options={[['amplify', 'Amplify'], ['s3', 'S3 + CloudFront'], ['ec2', 'EC2']]} /></div>
    </div>
    {saveBtn('Save and connect')}
  </>;
  else if (id === 'actions') body = <>
    <div className="grid2">{c('workflow', 'Workflow file', '.github/workflows/deploy.yml')}{c('healthUrl', 'Health URL', 'https://example.com')}</div>
    <p className="hint">{ag.shipper?.name ?? 'The shipper'} waits for the workflow run and reads its result.</p>
    {saveBtn('Save workflow')}
  </>;
  else body = <div className="grid2 end">{s('token', `${d.name} access token`)}{saveBtn(`Connect ${d.name}`)}</div>;
  return <div className="panel prov-detail" key={id}><div className="prov-head"><b>{d.name}</b><span className="chip">{d.tag}</span><span className="sp" />{id !== 'none' && status}</div>{body}</div>;
}

type Draft = Pick<Project, 'name' | 'desc' | 'repo' | 'branchMain' | 'branchStaging' | 'gates' | 'budgets' | 'criteria' | 'defaultPreset'>;
const draftOf = (p: Project): Draft => ({ name: p.name, desc: p.desc, repo: p.repo, branchMain: p.branchMain, branchStaging: p.branchStaging, gates: p.gates, budgets: p.budgets, criteria: p.criteria, defaultPreset: p.defaultPreset });

export function Settings({ p }: { p: Project }) {
  const ag = useAgents();
  const [d, setD] = useState(() => draftOf(p));
  const saved = JSON.stringify(draftOf(p));
  useEffect(() => setD(JSON.parse(saved) as Draft), [saved]);
  const dirty = JSON.stringify(d) !== saved;
  const [confirm, setConfirm] = useState(false);
  const up = (patch: Partial<Draft>) => setD({ ...d, ...patch });
  const builder = ag.builder?.name ?? 'the builder', reviewer = ag.reviewer?.name ?? 'The reviewer', chief = ag.chief?.name ?? 'the chief of staff';
  const num = (v: string, min: number) => Math.max(min, Math.round(Number(v)) || min);

  async function save() {
    if (!d.name.trim()) throw new Error('The project needs a name.');
    if (!d.branchMain.trim()) throw new Error('The production branch cannot be empty.');
    await api.patchProject(p.id, { ...d, gates: d.gates.filter(g => g.cmd.trim()), criteria: d.criteria.filter(c => c.text.trim()) });
    toast('Settings saved.');
  }
  const env = (name: string, branch: ReactNode, rule: string) => (
    <div className="panel env"><b>{name}</b><span className="muted">{providerName(p.deploy.provider)}</span>{branch}<span className="muted small hide-phone">{rule}</span></div>
  );

  return (
    <div className="page">
      <ProjectHead p={p} tab="settings" />
      <div className="form">
        <section>
          <h2>Deploy</h2><p>Pick where this project goes live. With Vercel the whole path is hands-free; other providers need credentials once.</p>
          <div className="providers">
            {PROVIDERS.map(x => <button type="button" className="prov" key={x.id} aria-pressed={x.id === p.deploy.provider}
              onClick={() => x.id !== p.deploy.provider && void api.patchProjectNow(p.id, { deploy: { provider: x.id as DeployProvider, config: {}, connected: false } })}><b>{x.name}<span className="chip">{x.tag}</span></b><small>{x.note}</small></button>)}
          </div>
          <ProviderForm p={p} />
          <p className="locked"><Icon n="lock" />Deploy credentials never reach an agent. The runner deploys; {ag.shipper?.name ?? 'the shipper'} decides and reports.</p>
        </section>
        <section>
          <h2>Environments</h2><p>Task pull requests target staging when it is on, and the production branch otherwise. One provider serves all three.</p>
          <div className="envs">
            {env('Preview', <span className="mono faint">bytery/&lt;task-id&gt;</span>, 'Every task, automatic')}
            {env('Staging', <span className="env-branch"><Switch on={d.branchStaging !== null} label="Use a staging branch" onChange={on => up({ branchStaging: on ? 'staging' : null })} />{d.branchStaging !== null ? <input className="input mono" value={d.branchStaging} aria-label="Staging branch" onChange={e => up({ branchStaging: e.target.value })} /> : <span className="faint">Off</span>}</span>, 'Merges when checks pass')}
            {env('Production', <input className="input mono" value={d.branchMain} aria-label="Production branch" onChange={e => up({ branchMain: e.target.value })} />, SHIP_RULE[p.autonomy])}
          </div>
          <div className="below tight"><Btn icon="deploy" disabled={p.branchStaging === null} onClick={() => api.promote(p.id).then(() => toast(`Promoting ${p.branchStaging} to ${p.branchMain} through the same checks`))}>Promote staging to production</Btn></div>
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
          <h2>Budgets and autonomy</h2><p>When a budget runs out the task moves to Blocked and {chief} asks you one question.</p>
          <div className="grid2">
            <div className="field"><label htmlFor="b-turns">Turns per task</label><input className="input mono" id="b-turns" type="number" min={1} value={d.budgets.turns} onChange={e => up({ budgets: { ...d.budgets, turns: num(e.target.value, 1) } })} /></div>
            <div className="field"><label htmlFor="b-rounds">Loop-back rounds per task</label><input className="input mono" id="b-rounds" type="number" min={1} value={d.budgets.rounds} onChange={e => up({ budgets: { ...d.budgets, rounds: num(e.target.value, 1) } })} /></div>
            <div className="field span2"><span className="lbl">Autonomy</span><Seg className="wrap" label="Autonomy" value={p.autonomy} options={AUTONOMY} onChange={v => void api.patchProjectNow(p.id, { autonomy: v })} /></div>
          </div>
        </section>
        <section>
          <h2>Review criteria</h2><p>Your rules, in plain words. {reviewer} checks every change against them, and each one appears on the Guardrails screen.</p>
          {d.criteria.length > 0 && <div className="rows">
            {d.criteria.map((c, k) => (
              <div className="row crit" key={c.id}>
                <input className="input" value={c.text} aria-label="Criterion" placeholder="Money math uses integer cents" onChange={e => up({ criteria: d.criteria.map((x, i) => i === k ? { ...x, text: e.target.value } : x) })} />
                <span className="muted num small">{c.hits} findings, {c.fixed} fixed</span>
                <Btn variant="ghost" iconOnly icon="trash" aria-label="Remove criterion" onClick={() => up({ criteria: d.criteria.filter((_, i) => i !== k) })} />
              </div>
            ))}
          </div>}
          <div className="below tight"><Btn icon="plus" onClick={() => up({ criteria: [...d.criteria, { id: `c-${Date.now().toString(36)}`, text: '', hits: 0, fixed: 0 }] })}>Add a criterion</Btn></div>
        </section>
        <section>
          <h2>Repository</h2><p>Each task works in its own worktree and branch.</p>
          <div className="grid2">
            <div className="field"><label htmlFor="r-name">Project name</label><input className="input" id="r-name" value={d.name} onChange={e => up({ name: e.target.value })} /></div>
            <div className="field"><label htmlFor="r-desc">Description</label><input className="input" id="r-desc" value={d.desc} onChange={e => up({ desc: e.target.value })} /></div>
            <div className="field"><label htmlFor="r-repo">Repository</label><input className="input mono" id="r-repo" value={d.repo} spellCheck={false} onChange={e => up({ repo: e.target.value })} /></div>
            <div className="field"><label htmlFor="r-preset">Default preset</label><select className="input" id="r-preset" value={d.defaultPreset} onChange={e => up({ defaultPreset: e.target.value })}>{PRESETS.map(x => <option value={x.id} key={x.id}>{x.name}</option>)}</select></div>
          </div>
        </section>
        <section>
          <h2>Delete this project</h2><p>Removes the project, its tasks and its worktrees from Bytery. The repository itself is not touched.</p>
          {confirm
            ? <div className="below tight flush"><Btn variant="danger" icon="trash" onClick={() => api.deleteProject(p.id).then(() => { toast(`${p.name} deleted.`); go('/dashboard'); })}>Yes, delete {p.name}</Btn><Btn variant="ghost" onClick={() => setConfirm(false)}>Keep it</Btn></div>
            : <Btn variant="danger" onClick={() => setConfirm(true)}>Delete project</Btn>}
        </section>
      </div>
      <div className={dirty ? 'savebar on' : 'savebar'} aria-hidden={!dirty}>
        <span>You have unsaved changes.</span><span className="sp" />
        <Btn variant="ghost" tabIndex={dirty ? 0 : -1} onClick={() => setD(JSON.parse(saved) as Draft)}>Discard</Btn>
        <Btn variant="primary" tabIndex={dirty ? 0 : -1} onClick={save}>Save settings</Btn>
      </div>
    </div>
  );
}
