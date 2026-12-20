import { memo, useEffect, useState } from 'react';
import { CONTRACT_TEXT } from '../core.ts';
import type { Agent, Model } from '../core.ts';
import { api } from '../api.ts';
import { toast, useList } from '../store.ts';
import { MODEL_NAME } from '../lib.ts';
import { Avatar, Btn, Empty, Field, Icon, PageHead, Switch } from '../components/ui.tsx';

const MODELS: Model[] = ['opus', 'sonnet', 'haiku'];

function AgentPanel({ a }: { a: Agent }) {
  const skills = useList('skills');
  const [soul, setSoul] = useState(a.soul), [model, setModel] = useState(a.model);
  useEffect(() => { setSoul(a.soul); setModel(a.model); }, [a.id, a.soul, a.model]);
  const dirty = soul !== a.soul || model !== a.model, noModel = a.model === 'none';

  async function toggle(id: string, on: boolean) {
    const s = skills.find(x => x.id === id)!;
    if (on && !s.installed) await api.installSkill(id);
    const ok = await api.setAgentSkills(a.id, on ? [...a.skills, id] : a.skills.filter(x => x !== id));
    if (ok && on) toast(s.installed ? `${s.name} added to ${a.name}. Run evals before it goes live.` : `${s.name} installed, pinned and added to ${a.name}`);
  }
  return (
    <section className="panel agent" key={a.id} aria-label={a.role}>
      <div className="agent-head">
        <Avatar id={a.id} size={60} />
        <div className="agent-who"><h2>{a.role}</h2><div className="muted">{a.line}</div><div className="mono faint">{a.name}, {a.machine}</div></div>
        <span className="sp" />
        <Field label="Model" id="model">
          <select className="input model" id="model" value={model} disabled={noModel} onChange={e => setModel(e.target.value as Model)}>
            {(noModel ? ['none' as Model] : MODELS).map(m => <option value={m} key={m}>{MODEL_NAME[m]}</option>)}
          </select>
        </Field>
      </div>
      <div className="agent-body">
        <div><label className="lbl" htmlFor="soul">soul.md</label><textarea className="input" id="soul" spellCheck={false} value={soul} onChange={e => setSoul(e.target.value)} /></div>
        <div><span className="lbl">Reply contract</span><pre className="code contract" tabIndex={0} aria-label="Reply contract, read only">{CONTRACT_TEXT[a.id]}</pre><p className="locked"><Icon n="lock" />Fixed in code. The pipeline parses this exact shape.</p></div>
      </div>
      <div className="skills">
        <h3>Skills and MCP servers</h3>
        <p className="note">Installed into Bytery's own folder and passed to the {a.role} only. Nothing is read from your personal Claude Code setup. Each one is pinned to a version.</p>
        {skills.map(s => (
          <div className="skill" key={s.id}>
            <span className="chip">{s.kind}</span>
            <div><b>{s.name}</b> <span className="muted">{s.what}</span><div className="mono faint">{s.src}, {s.installed ? `pinned ${s.ver}` : 'not installed'}</div></div>
            <Switch on={a.skills.includes(s.id)} disabled={noModel} label={`${s.name} for ${a.name}`} onChange={on => void toggle(s.id, on).catch(e => toast(e instanceof Error ? e.message : 'Could not install it.', 'error'))} />
          </div>
        ))}
        {!skills.length && <Empty title="No skills are available on this server." />}
      </div>
      <div className="agent-foot">
        {dirty && <span className="hint inline">Unsaved changes</span>}<span className="sp" />
        <a className="btn" href="#/evals"><Icon n="flask" />Run evals first</a>
        <Btn variant="primary" disabled={!dirty} onClick={() => api.patchAgent(a.id, { soul, model }).then(() => toast(`${a.role} saved`))}>Save {a.role}</Btn>
      </div>
    </section>
  );
}

export default memo(function Crew() {
  const agents = useList('agents');
  const [sel, setSel] = useState('planner');
  const a = agents.find(x => x.id === sel) ?? agents[0];
  return (
    <div className="page">
      <PageHead title="Crew">Each agent is a machine with a voice and a fixed contract. Edit who they are; the reply format stays locked.</PageHead>
      {a ? (
        <div className="crew">
          <div className="panel crew-list" role="group" aria-label="Agents">
            {agents.map(x => (
              <button type="button" key={x.id} aria-pressed={x.id === a.id} onClick={() => setSel(x.id)}><Avatar id={x.id} size={36} /><span><span className="nm">{x.role}</span><span className="rl">{x.name}</span></span></button>
            ))}
          </div>
          <AgentPanel a={a} />
        </div>
      ) : <div className="gap-top"><Empty panel title="The server sent no agents.">Restart Bytery to seed the default crew.</Empty></div>}
    </div>
  );
});
