/**
 * Settings, in one place. The first row is what every project shares (deploy connections, the crew, guardrails,
 * evals). The second row belongs to one project: its repository and checks, its direction, its automations and
 * the stages and guardrails it switches off.
 */
import { lazy, memo, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { PRESETS, STAGES } from '../core.ts';
import type { Autonomy, DeployProvider, Project, StageId } from '../core.ts';
import { api } from '../api.ts';
import { go } from '../router.ts';
import { toast, useList } from '../store.ts';
import { count, cx, nameOf } from '../lib.ts';
import { CheckList, ConnectButton, ProviderPicker, ProviderSteps, loadProviders, providerName, useProviders } from '../providers.tsx';
import type { DeployCheck, Provider } from '../providers.tsx';
import { useReturnFocus } from '../components/hooks.ts';
import { Avatar, Btn, Empty, Field, Icon, PageHead, ProjectMark, Seg, Switch, TextField, useAgents } from '../components/ui.tsx';
import { Automations, Direction } from './Project.tsx';
import { Activity } from './Activity.tsx';

const Stats = lazy(() => import('./Stats.tsx'));
const Crew = lazy(() => import('./Crew.tsx')), Guardrails = lazy(() => import('./Guardrails.tsx')), Evals = lazy(() => import('./Evals.tsx'));

const AUTONOMY: [Autonomy, string][] = [['each-stage', 'Ask at each stage'], ['before-ship', 'Ask before shipping'], ['low-risk', 'Ship low risk on its own'], ['full-auto', 'Full auto']];
const SHIP_RULE: Record<Autonomy, string> = { 'each-stage': 'Asks you at every stage', 'before-ship': 'Asks you before shipping', 'low-risk': 'Low risk ships on its own', 'full-auto': 'Ships on its own' };

const APP_TABS: [string, string][] = [['deploy', 'Deploy'], ['crew', 'Crew'], ['guardrails', 'Guardrails'], ['evals', 'Evals']];
const PROJECT_TABS: [string, string][] = [['general', 'General'], ['direction', 'Direction'], ['automations', 'Automations'], ['rules', 'Crew and guardrails'], ['activity', 'Activity'], ['stats', 'Stats']];
/** The stages a project may leave out. The server enforces the same list. */
const OPTIONAL: StageId[] = ['security', 'tester', 'reviewer', 'qa'];

/* ---------- shared: deploy connections ---------- */
/** One provider's connection, stored once and used by every project that deploys there. Secrets are write-only. */
function Connection({ d }: { d: Provider }) {
  const [secret, setSecret] = useState<Record<string, string>>({}), [checks, setChecks] = useState<DeployCheck[] | null>(null);
  const secrets = d.fields.filter(f => f.secret), stored = !!d.shared;
  const test = async () => { setChecks(await api.checkProvider(d.id)); };
  // A provider that signs in on this machine has no stored secret to go by, so the page asks whether the sign-in works.
  useEffect(() => { setChecks(null); setSecret({}); if (d.connect && !stored) void api.checkProvider(d.id).then(setChecks, () => {}); }, [d.id, d.connect, stored]);
  const connected = stored || (!!checks?.length && checks.every(c => c.ok));
  async function save() {
    const values = Object.fromEntries(secrets.map(f => [f.key, (secret[f.key] ?? '').trim()]).filter(([, v]) => v));
    if (!Object.keys(values).length) throw new Error(secrets.length === 1 ? `Enter the ${secrets[0]!.label.toLowerCase()} first.` : 'Enter the credentials first.');
    await api.putSharedSecrets(d.id, values);
    setSecret({}); loadProviders();
    toast(`${d.name} is connected for every project.`);
    await test().catch(() => {});
  }
  if (!secrets.length && !d.connect) return <div className="panel prov-detail"><div className="prov-head"><b>{d.name}</b><span className="chip">{d.tag}</span></div><p className="muted">Nothing to connect. {d.id === 'none' ? 'Tasks stop at the pull request, and you merge and deploy yourself.' : 'Each project sets its own details under its General tab.'}</p></div>;
  return (
    <form className="panel prov-detail" key={d.id} onSubmit={e => e.preventDefault()}>
      <div className="prov-head"><b>{d.name}</b><span className="chip">{d.tag}</span><span className="sp" />
        <span className={cx('chip', connected && 'ok')}>{connected && <span className="dot ok" />}{connected ? 'Connected' : 'Not connected'}</span>
      </div>
      {d.status === 'untested' && <p className="hint flush">Not yet tested against a live account. Check the first deploy yourself.</p>}
      {!connected && <ProviderSteps d={d} />}
      {!connected && <ConnectButton d={d} />}
      <div className="grid2">
        {secrets.map(f => {
          const id = `sf-${f.key}`, long = f.placeholder?.startsWith('-----');
          const props = { className: 'input mono', id, value: secret[f.key] ?? '', placeholder: stored ? 'Stored. Enter a new one to replace it.' : f.placeholder ?? 'Stored encrypted, never shown again.', spellCheck: false };
          return (
            <Field key={f.key} label={d.connect ? `${f.label} (only if you cannot sign in from this machine)` : f.label} id={id} className={long ? 'span2' : undefined}>
              {long ? <textarea {...props} rows={3} onChange={e => setSecret({ ...secret, [f.key]: e.target.value })} /> : <input {...props} type="password" autoComplete="off" onChange={e => setSecret({ ...secret, [f.key]: e.target.value })} />}
            </Field>
          );
        })}
      </div>
      {secrets.length > 0 && <p className="hint">Secrets are stored encrypted on this server and never shown again.{d.id === 'vercel' ? ' The Hobby plan is for personal, non-commercial projects.' : ''}</p>}
      <div className="below tight">
        {secrets.length > 0 && <Btn icon="plug" type="submit" onClick={save}>{stored ? 'Replace the stored credentials' : `Save and connect ${d.name}`}</Btn>}
        <Btn onClick={test}>Test the connection</Btn>
        {stored && <Btn onClick={async () => { await api.removeSharedSecrets(d.id); loadProviders(); setChecks(null); toast(`The stored ${d.name} credentials are gone.`); }}>Remove the stored credentials</Btn>}
      </div>
      {checks && (checks.length ? <CheckList checks={checks} /> : <p className="hint">This provider has no connection test.</p>)}
    </form>
  );
}

function SharedDeploy() {
  const ag = useAgents(), { list } = useProviders();
  const [pick, setPick] = useState<DeployProvider>('vercel');
  const d = list?.find(x => x.id === pick);
  return (
    <div className="page">
      <PageHead title="Deploy">Connect each place your apps go live once. Every project that deploys there uses the same connection.</PageHead>
      <div className="form">
        <section>
          <ProviderPicker value={pick} onPick={setPick} />
          {d && <Connection d={d} />}
          <p className="locked"><Icon n="lock" />Deploy credentials never reach an agent. The runner deploys; {nameOf(ag, 'shipper', 'the shipper')} decides and reports.</p>
        </section>
      </div>
    </div>
  );
}

/* ---------- one project ---------- */
/** Where this project goes live: the provider and its plain details. The connection itself is shared (Deploy tab). */
function ProjectDeploy({ p, d }: { p: Project; d: Provider }) {
  const [cfg, setCfg] = useState(p.deploy.config), [checks, setChecks] = useState<DeployCheck[] | null>(null);
  const cfgKey = JSON.stringify(p.deploy.config), plain = d.fields.filter(f => !f.secret);
  useEffect(() => { setCfg(JSON.parse(cfgKey) as Record<string, string>); setChecks(null); }, [d.id, cfgKey]);
  const test = async () => { setChecks(await api.checkDeploy(p.id)); };
  async function save() {
    const config = Object.fromEntries(plain.map(f => [f.key, (cfg[f.key] ?? '').trim()]).filter(([, v]) => v));
    if (JSON.stringify(config) !== cfgKey) await api.patchProject(p.id, { deploy: { ...p.deploy, config } });
    toast(`${d.name} settings saved.`);
    await test().catch(() => {});
  }
  if (d.id === 'none') return <div className="panel prov-detail"><p className="muted">Nothing to set up. Tasks stop at the pull request, and you merge and deploy yourself.</p></div>;
  return (
    <form className="panel prov-detail" key={d.id} onSubmit={e => e.preventDefault()}>
      <div className="prov-head"><b>{d.name}</b><span className="chip">{d.tag}</span><span className="sp" /><a className="link" href="#/settings/deploy">The {d.name} connection is shared by every project</a></div>
      {plain.length > 0 && <div className="grid2">{plain.map(f => <TextField key={f.key} label={f.label} id={`pf-${f.key}`} mono value={cfg[f.key] ?? ''} placeholder={f.placeholder} spellCheck={false} autoComplete="off" onChange={v => setCfg({ ...cfg, [f.key]: v })} />)}</div>}
      <div className="below tight">{plain.length > 0 && <Btn type="submit" onClick={save}>Save</Btn>}<Btn onClick={test}>Test the connection</Btn></div>
      {checks && (checks.length ? <CheckList checks={checks} /> : <p className="hint">This provider has no connection test.</p>)}
    </form>
  );
}

type Draft = Pick<Project, 'name' | 'desc' | 'repo' | 'branchMain' | 'branchStaging' | 'gates' | 'budgets' | 'criteria' | 'defaultPreset'>;
const draftOf = (p: Project): Draft => ({ name: p.name, desc: p.desc, repo: p.repo, branchMain: p.branchMain, branchStaging: p.branchStaging, gates: p.gates, budgets: p.budgets, criteria: p.criteria, defaultPreset: p.defaultPreset });

const General = memo(function General({ p }: { p: Project }) {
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
    <div>
      <div className="form">
        <section>
          <h2>Where it goes live</h2><p>Pick where this project is deployed. With Vercel the whole path is hands-free.</p>
          <ProviderPicker value={p.deploy.provider} onPick={id => void api.patchProjectNow(p.id, { deploy: { provider: id, config: {}, connected: false } })} />
          {provider && <ProjectDeploy p={p} d={provider} />}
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
            <LogoField p={p} />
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

/** Reads a picture, crops it to a square and shrinks it, so the stored logo stays a few kilobytes. */
async function squareLogo(file: File): Promise<string> {
  const img = await createImageBitmap(file), side = Math.min(img.width, img.height), c = document.createElement('canvas');
  c.width = c.height = 96;
  c.getContext('2d')!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 96, 96);
  return c.toDataURL('image/webp', 0.86);
}
function LogoField({ p }: { p: Project }) {
  const pick = async (file: File | undefined) => {
    if (!file) return;
    let logo: string;
    try { logo = await squareLogo(file); } catch { toast('That file is not a picture Bytery can read. Try a PNG or a JPEG.'); return; }
    await api.patchProject(p.id, { logo });
    toast('Logo saved.');
  };
  return (
    <div className="field span2 logo-field">
      <span className="lbl">Logo</span>
      <div className="logo-row">
        <ProjectMark p={p} size={48} />
        <label className="btn"><Icon n="plus" />{p.logo ? 'Change the picture' : 'Upload a picture'}<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => { void pick(e.target.files?.[0]); e.target.value = ''; }} /></label>
        {p.logo && <Btn variant="ghost" onClick={() => api.patchProject(p.id, { logo: '' }).then(() => toast('Logo removed.'))}>Remove</Btn>}
        <span className="hint inline">Shown in the menu and on the board. It is cropped to a square.</span>
      </div>
    </div>
  );
}

/** Which optional stages and which guardrails this one project leaves out. Everything is on unless switched off here. */
function Rules({ p }: { p: Project }) {
  const ag = useAgents(), guardrails = useList('guardrails');
  const stagesOff = p.stagesOff ?? [], guardsOff = p.guardrailsOff ?? [];
  const flip = <T extends string>(list: T[], id: T, on: boolean) => on ? list.filter(x => x !== id) : [...list, id];
  return (
    <div className="form">
      <section>
        <h2>Crew on this project</h2><p>The stages every task of {p.name} goes through. The optional ones can be left out here; a preset that does not use a stage skips it anyway.</p>
        <div className="rows">
          {STAGES.map(s => {
            const optional = OPTIONAL.includes(s), on = !stagesOff.includes(s);
            return (
              <div className="row rule" key={s}>
                <Avatar id={s} size={28} /><span><b>{ag[s]?.role ?? s}</b><span className="muted small"> {ag[s]?.name}</span></span>
                <span className="muted small">{optional ? (on ? 'Runs when the preset includes it' : 'Left out on this project') : 'Always runs'}</span>
                <Switch on={on} disabled={!optional} label={`${ag[s]?.role ?? s} on ${p.name}`} onChange={v => void api.patchProjectNow(p.id, { stagesOff: flip(stagesOff, s, v) })} />
              </div>
            );
          })}
        </div>
        <p className="hint">Who each agent is, its model and its skills are shared by every project: <a className="link" href="#/settings/crew">edit the crew</a>.</p>
      </section>
      <section>
        <h2>Guardrails on this project</h2><p>Each rule is enforced in code, outside the model. Switching one off here affects only {p.name}.</p>
        {guardrails.length ? (
          <div className="rows">
            {guardrails.map(g => (
              <div className="row rule" key={g.id}>
                <span className="chip">{g.layer}</span><span><b>{g.name}</b></span>
                <span className="muted small">{g.on ? g.blocks : 'Off for every project'}</span>
                <Switch on={g.on && !guardsOff.includes(g.id)} disabled={!g.on} label={`${g.name} on ${p.name}`} onChange={v => void api.patchProjectNow(p.id, { guardrailsOff: flip(guardsOff, g.id, v) })} />
              </div>
            ))}
          </div>
        ) : <Empty panel title="No guardrails are listed on this server." />}
        <p className="hint">How often each one fired, and the switch for every project at once: <a className="link" href="#/settings/guardrails">all guardrails</a>.</p>
      </section>
    </div>
  );
}

/* ---------- the page ---------- */
export default memo(function Settings({ parts }: { parts: string[] }) {
  const projects = useList('projects');
  const inProject = parts[0] === 'p', project = inProject ? projects.find(x => x.id === parts[1]) : undefined;
  const tab = inProject ? (PROJECT_TABS.some(t => t[0] === parts[2]) ? parts[2]! : 'general') : APP_TABS.some(t => t[0] === parts[0]) ? parts[0]! : 'deploy';
  const pid = project?.id ?? projects[0]?.id;
  let body: ReactNode;
  if (inProject) {
    body = !project ? <div className="page"><Empty panel title="There is no such project.">Pick one above.</Empty></div>
      : tab === 'activity' ? <Activity key={project.id} project={project.id} /> : tab === 'stats' ? <Stats project={project.id} />
      : <div className="page"><PageHead title={`${project.name}: ${PROJECT_TABS.find(t => t[0] === tab)![1].toLowerCase()}`} />{tab === 'direction' ? <Direction p={project} /> : tab === 'automations' ? <Automations p={project} /> : tab === 'rules' ? <Rules p={project} /> : <General p={project} />}</div>;
  } else body = tab === 'crew' ? <Crew /> : tab === 'guardrails' ? <Guardrails /> : tab === 'evals' ? <Evals /> : <SharedDeploy />;
  return (
    <>
      <nav className="set-nav" aria-label="Settings sections">
        <div className="set-row">
          <span className="set-label">Every project</span>
          {APP_TABS.map(([id, label]) => <a key={id} href={`#/settings/${id}`} aria-current={!inProject && tab === id ? 'page' : undefined}>{label}</a>)}
        </div>
        <div className="set-row">
          {projects.length ? <>
            <select className="input auto set-label" aria-label="Project" value={project?.id ?? ''} onChange={e => go(`/settings/p/${e.target.value}/${inProject ? tab : 'general'}`)}>
              {!project && <option value="">One project</option>}
              {projects.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
            {PROJECT_TABS.map(([id, label]) => <a key={id} href={`#/settings/p/${pid}/${id}`} aria-current={inProject && tab === id ? 'page' : undefined}>{label}</a>)}
          </> : <span className="set-label">One project</span>}
          {!projects.length && <a href="#/new">Create a project first</a>}
        </div>
      </nav>
      {body}
    </>
  );
});
