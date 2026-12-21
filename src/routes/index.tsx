import { createFileRoute } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useState } from 'react'

export const Route = createFileRoute('/')({ component: Portal })

type Role = 'medica' | 'equipe' | 'paciente'
type Profile = { id: string; role: Role; display_name: string; active: boolean }
type Patient = { id: string; display_name: string; status: string; next_appointment_at?: string | null }
type Measurement = { id: string; measured_at: string; weight_kg: number | null; waist_cm: number | null; hip_cm: number | null }
type Dose = { id: string; occurred_at: string; medication: string; form: string; injection_site: string | null; tablet_status: string | null }
type Checkin = { id: string; week_start_date: string; local_date: string; nausea: number | null; vomiting: number | null; fatigue: number | null; doubt_text: string | null }
type CarePlan = { id: string; medication: string; form: string; dose_text: string; schedule_weekday: number | null; status: string }

const API = import.meta.env.VITE_SUPABASE_URL as string | undefined
const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined
const SESSION_KEY = 'meu-acompanhamento-session-v1'

type Session = { access_token: string; refresh_token: string; expires_at?: number; user: { id: string; email?: string } }

function getSession(): Session | null {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null') as Session | null } catch { return null }
}
function saveSession(value: Session | null) {
  if (value) localStorage.setItem(SESSION_KEY, JSON.stringify(value))
  else localStorage.removeItem(SESSION_KEY)
}
async function authRequest(path: string, body?: unknown, token?: string) {
  if (!API || !KEY) throw new Error('Configuração do Supabase ausente. Defina as variáveis de homologação no Netlify.')
  const response = await fetch(`${API}/auth/v1/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { apikey: KEY, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.msg || data.message || data.error_description || 'Não foi possível autenticar.')
  return data
}
async function db<T>(table: string, query: string, token: string, options?: { method?: string; body?: unknown }) {
  if (!API || !KEY) throw new Error('Configuração do Supabase ausente.')
  const response = await fetch(`${API}/rest/v1/${table}?${query}`, {
    method: options?.method || 'GET',
    headers: {
      apikey: KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
      ...(options?.method === 'POST' ? { Prefer: 'return=representation' } : {}),
    },
    ...(options?.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.message || data.details || 'Falha ao consultar os dados.')
  return data as T
}
function localDate(date = new Date()) {
  const y = date.getFullYear(), m = String(date.getMonth() + 1).padStart(2, '0'), d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}
function mondayDate(date = new Date()) {
  const d = new Date(date); d.setHours(12,0,0,0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return localDate(d)
}
function dateLabel(value: string) {
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium' }).format(new Date(value.includes('T') ? value : `${value}T12:00:00`))
}
function Portal() {
  const [session, setSession] = useState<Session | null>(() => typeof window === 'undefined' ? null : getSession())
  const [profile, setProfile] = useState<Profile | null>(null)
  const [patient, setPatient] = useState<Patient | null>(null)
  const [patients, setPatients] = useState<Patient[]>([])
  const [measurements, setMeasurements] = useState<Measurement[]>([])
  const [doses, setDoses] = useState<Dose[]>([])
  const [checkins, setCheckins] = useState<Checkin[]>([])
  const [plans, setPlans] = useState<CarePlan[]>([])
  const [loading, setLoading] = useState(Boolean(session))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [tab, setTab] = useState('inicio')
  const [weight, setWeight] = useState('')
  const [waist, setWaist] = useState('')
  const [nausea, setNausea] = useState('0')
  const [vomiting, setVomiting] = useState('0')
  const [fatigue, setFatigue] = useState('0')
  const [sleep, setSleep] = useState('5')
  const [bowel, setBowel] = useState('true')
  const [doubt, setDoubt] = useState('')

  const load = useCallback(async (activeSession: Session) => {
    setLoading(true); setError('')
    try {
      const profiles = await db<Profile[]>('profiles', `id=eq.${activeSession.user.id}&select=id,role,display_name,active&limit=1`, activeSession.access_token)
      const p = profiles[0]
      if (!p || !p.active || !['medica','equipe','paciente'].includes(p.role)) {
        setProfile(null); setPatient(null); throw new Error('Acesso não autorizado. Seu perfil não está ativo ou ainda não foi configurado. Contate o consultório.')
      }
      setProfile(p)
      if (p.role === 'medica') {
        const list = await db<Patient[]>('patients', 'select=id,display_name,status,next_appointment_at&deleted_at=is.null&order=display_name.asc', activeSession.access_token)
        setPatients(list)
      } else if (p.role === 'paciente') {
        const own = await db<Patient[]>('patients', `profile_id=eq.${p.id}&select=id,display_name,status&limit=1`, activeSession.access_token)
        if (!own[0]) throw new Error('Não foi possível confirmar seu vínculo com o consultório.')
        setPatient(own[0])
        const pid = own[0].id
        const [ms, ds, cs, cps] = await Promise.all([
          db<Measurement[]>('measurements', `patient_id=eq.${pid}&select=id,measured_at,weight_kg,waist_cm,hip_cm&order=measured_at.desc&limit=20`, activeSession.access_token),
          db<Dose[]>('doses', `patient_id=eq.${pid}&select=id,occurred_at,medication,form,injection_site,tablet_status&order=occurred_at.desc&limit=20`, activeSession.access_token),
          db<Checkin[]>('checkins', `patient_id=eq.${pid}&select=id,week_start_date,local_date,nausea,vomiting,fatigue,doubt_text&order=week_start_date.desc&limit=12`, activeSession.access_token),
          db<CarePlan[]>('care_plans', `patient_id=eq.${pid}&status=eq.ativo&select=id,medication,form,dose_text,schedule_weekday,status&limit=1`, activeSession.access_token),
        ])
        setMeasurements(ms); setDoses(ds); setCheckins(cs); setPlans(cps)
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Erro ao carregar o portal.') }
    finally { setLoading(false) }
  }, [])

  useEffect(() => {
    if (session) void load(session)
    else setLoading(false)
  }, [session, load])

  async function signIn(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      const data = await authRequest('token?grant_type=password', { email: email.trim(), password })
      const next: Session = { access_token: data.access_token, refresh_token: data.refresh_token, expires_at: Math.floor(Date.now()/1000) + Number(data.expires_in || 3600), user: data.user }
      saveSession(next); setSession(next); setPassword('')
    } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível entrar.') }
    finally { setBusy(false) }
  }
  async function signOut() {
    if (session) { try { await authRequest('logout', undefined, session.access_token) } catch { /* local session is still cleared */ } }
    saveSession(null); setSession(null); setProfile(null); setPatient(null); setPatients([]); setMeasurements([]); setDoses([]); setCheckins([]); setPlans([]); setTab('inicio')
  }
  async function saveMeasurement(event: React.FormEvent) {
    event.preventDefault(); if (!session || !patient || (!weight && !waist)) return
    setBusy(true); setError('')
    try {
      await db('measurements', 'select=id', session.access_token, { method:'POST', body:{ patient_id:patient.id, measured_at:new Date().toISOString(), local_date:localDate(), weight_kg:weight ? Number(weight) : null, waist_cm:waist ? Number(waist) : null, idempotency_key:crypto.randomUUID() } })
      setWeight(''); setWaist(''); await load(session)
    } catch(e) { setError(e instanceof Error ? e.message : 'Não foi possível salvar as medidas.') }
    finally { setBusy(false) }
  }
  async function saveCheckin(event: React.FormEvent) {
    event.preventDefault(); if (!session || !patient) return
    setBusy(true); setError('')
    try {
      await db('checkins','select=id',session.access_token,{method:'POST',body:{patient_id:patient.id,week_start_date:mondayDate(),local_date:localDate(),nausea:Number(nausea),vomiting:Number(vomiting),fatigue:Number(fatigue),sleep_quality:Number(sleep),bowel_movement:bowel==='true',doubt_text:doubt.trim()||null,idempotency_key:crypto.randomUUID()}})
      setDoubt(''); await load(session)
    } catch(e) { setError(e instanceof Error ? e.message : 'Não foi possível enviar o check-in.') }
    finally { setBusy(false) }
  }

  const latestWeight = useMemo(() => measurements.find(m => m.weight_kg !== null)?.weight_kg, [measurements])
  if (!API || !KEY) return <main className="setup-screen"><section className="setup-card"><Brand/><span className="eyebrow">AMBIENTE DE HOMOLOGAÇÃO</span><h1>Configuração pendente</h1><p>O portal está pronto para receber a conexão com o Supabase. Configure <code>VITE_SUPABASE_URL</code> e <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> no contexto Deploy Preview do Netlify.</p><p className="muted">Nenhum dado de paciente será criado nesta etapa.</p></section></main>
  if (!session) return <main className="login-screen"><section className="login-card"><Brand/><span className="eyebrow">PORTAL PRIVADO DO PACIENTE</span><h1>Seu cuidado,<br/><em>em acompanhamento.</em></h1><p className="muted">Entre com seu e-mail e senha fornecidos pelo consultório.</p><form onSubmit={signIn} className="form-stack"><label>E-mail<input type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="seu@email.com"/></label><label>Senha<input type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)} placeholder="Sua senha"/></label><button className="primary" disabled={busy}>{busy?'Entrando...':'Entrar no portal'}</button></form>{error&&<p className="error" role="alert">{error}</p>}<p className="login-foot">Acesso individual. Cadastro realizado exclusivamente pelo consultório.</p></section></main>
  if (loading) return <main className="loading-screen"><div className="spinner"/><p>Carregando seu espaço seguro...</p></main>
  if (error && !profile) return <main className="login-screen"><section className="login-card"><Brand/><span className="eyebrow">ACESSO RESTRITO</span><h1>Não foi possível<br/><em>validar seu acesso.</em></h1><p className="error">{error}</p><button className="secondary" onClick={signOut}>Voltar ao login</button></section></main>
  return <main className="app-shell">
    <aside className="sidebar"><Brand/><div className="side-label">{profile?.role==='medica'?'ÁREA MÉDICA':profile?.role==='equipe'?'ÁREA DA EQUIPE':'ÁREA DA PACIENTE'}</div>
      <nav>{(profile?.role==='paciente'?[['inicio','Visão geral'],['medidas','Peso e medidas'],['checkin','Check-in semanal'],['medicamentos','Aplicações']]:[['inicio','Visão geral'],['pacientes','Pacientes'],['config','Configuração']]).map(([id,label])=><button key={id} className={tab===id?'nav-active':''} onClick={()=>setTab(id)}>{label}</button>)}</nav>
      <div className="sidebar-bottom"><span className="user-name">{profile?.display_name}</span><span className="muted small">{profile?.role==='medica'?'Endocrinologia e Metabologia':profile?.role==='paciente'?'Acompanhamento individual':'Acesso operacional'}</span><button className="logout" onClick={signOut}>Sair da conta ↗</button></div>
    </aside>
    <section className="workspace"><header className="topbar"><div><span className="eyebrow">MEU ACOMPANHAMENTO</span><h2>Olá, {profile?.display_name?.split(' ')[0] || 'bem-vinda'}.</h2></div><span className="secure-pill">● Ambiente de homologação</span></header>
      {error&&<div className="notice notice-error" role="alert">{error}</div>}
      {profile?.role==='medica'&&<><div className="notice"><strong>Configuração de homologação</strong><p>O portal está em testes. O cadastro e o convite de pacientes permanecem desativados até a implantação da função administrativa segura e dos testes de isolamento.</p></div>{tab==='inicio'&&<><div className="welcome-panel"><span className="eyebrow">PAINEL MÉDICO</span><h1>Visão geral do<br/><em>acompanhamento.</em></h1><p>Gestão centralizada, cuidado individualizado e decisões baseadas em evidências.</p></div><div className="stat-grid"><Stat label="Pacientes cadastradas" value={String(patients.length)} detail="Registros no ambiente de teste"/><Stat label="Retornos próximos" value="—" detail="Fila operacional ainda não conectada"/><Stat label="Pendências clínicas" value="—" detail="Aguardando camada de servidor"/></div><Panel title="Pacientes" subtitle="Lista autorizada pelo banco de dados">{patients.length?patients.map(p=><div className="list-row" key={p.id}><div><strong>{p.display_name}</strong><small>{p.status}</small></div><span>{p.next_appointment_at?dateLabel(p.next_appointment_at):'Sem retorno agendado'}</span></div>):<Empty title="Nenhuma paciente cadastrada" text="Quando o cadastro seguro estiver habilitado, os pacientes aparecerão aqui."/>}</Panel></>}
      {tab==='pacientes'&&<Panel title="Pacientes" subtitle="Acesso médico">{patients.length?patients.map(p=><div className="list-row" key={p.id}><strong>{p.display_name}</strong><span>{p.status}</span></div>):<Empty title="Lista vazia" text="Não há pacientes no banco de homologação."/>}</Panel>}
      {tab==='config'&&<Panel title="Configuração" subtitle="Ambiente de testes"><p>Projeto Supabase: lskyztnydkzylrqkygjn</p><p>Região: São Paulo, Brasil</p><p>Cadastro de pacientes: desativado até implantação do endpoint administrativo.</p></Panel>}</>}
      {profile?.role==='equipe'&&<Panel title="Acesso operacional" subtitle="Permissões limitadas"><Empty title="Painel em preparação" text="As operações da equipe serão habilitadas por endpoints seguros após os testes de autorização."/></Panel>}
      {profile?.role==='paciente'&&<><div className="welcome-panel patient-welcome"><span className="eyebrow">SEU ESPAÇO DE CUIDADO</span><h1>Um passo de cada vez,<br/><em>com acompanhamento.</em></h1><p>Seus registros ficam organizados para apoiar as conversas com sua médica.</p></div>
      {tab==='inicio'&&<><div className="stat-grid"><Stat label="Último peso" value={latestWeight? `${latestWeight} kg`:'—'} detail="Atualizado pelos seus registros"/><Stat label="Registros de medidas" value={String(measurements.length)} detail="Histórico disponível"/><Stat label="Check-ins enviados" value={String(checkins.length)} detail="Acompanhamento semanal"/></div><div className="content-grid"><Panel title="Evolução recente" subtitle="Peso e circunferência">{measurements.length?measurements.slice(0,5).map(m=><div className="list-row" key={m.id}><div><strong>{dateLabel(m.measured_at)}</strong><small>{m.weight_kg? `${m.weight_kg} kg`:''}</small></div><span>{m.waist_cm? `${m.waist_cm} cm de cintura`:''}</span></div>):<Empty title="Seu histórico começa aqui" text="Quando registrar suas medidas, a evolução aparecerá nesta área."/>}</Panel><Panel title="Plano atual" subtitle="Orientações cadastradas">{plans[0]?<><strong>{plans[0].medication==='tirzepatida'?'Tirzepatida':'Semaglutida'}</strong><p>{plans[0].dose_text}</p><small className="muted">Siga sempre a prescrição e as orientações da sua médica.</small></>:<Empty title="Nenhum plano disponível" text="As orientações serão exibidas quando forem liberadas pelo consultório."/>}</Panel></div></>}
      {tab==='medidas'&&<div className="content-grid"><Panel title="Registrar medidas" subtitle="Use os valores medidos hoje"><form className="form-stack" onSubmit={saveMeasurement}><label>Peso (kg)<input inputMode="decimal" type="number" min="20" max="400" step="0.01" value={weight} onChange={e=>setWeight(e.target.value)} placeholder="Ex.: 72,5"/></label><label>Circunferência abdominal (cm)<input inputMode="decimal" type="number" min="30" max="300" step="0.1" value={waist} onChange={e=>setWaist(e.target.value)} placeholder="Ex.: 88"/></label><button className="primary" disabled={busy||(!weight&&!waist)}>Salvar registro</button></form></Panel><Panel title="Histórico" subtitle="Registros anteriores">{measurements.length?measurements.map(m=><div className="list-row" key={m.id}><strong>{dateLabel(m.measured_at)}</strong><span>{m.weight_kg? `${m.weight_kg} kg`:''} {m.waist_cm? ` · ${m.waist_cm} cm`:''}</span></div>):<Empty title="Ainda sem medidas" text="Seus registros aparecerão aqui."/>}</Panel></div>}
      {tab==='checkin'&&<div className="content-grid"><Panel title="Check-in semanal" subtitle="Conte como você se sentiu nesta semana"><form className="form-stack" onSubmit={saveCheckin}>{[['Náusea',nausea,setNausea],['Vômitos',vomiting,setVomiting],['Cansaço',fatigue,setFatigue]].map(([label,value,setter])=><label key={String(label)}>{String(label)} · intensidade 0 a 10<input type="range" min="0" max="10" value={String(value)} onChange={e=>(setter as (v:string)=>void)(e.target.value)}/><strong>{String(value)}/10</strong></label>)}<label>Qualidade do sono · 0 a 10<input type="range" min="0" max="10" value={sleep} onChange={e=>setSleep(e.target.value)}/><strong>{sleep}/10</strong></label><label>Funcionamento intestinal<select value={bowel} onChange={e=>setBowel(e.target.value)}><option value="true">Habitual</option><option value="false">Alterado</option></select></label><label>Dúvidas para sua médica<textarea rows={3} maxLength={2000} value={doubt} onChange={e=>setDoubt(e.target.value)} placeholder="Escreva aqui, se desejar."/></label><button className="primary" disabled={busy}>Enviar check-in</button></form></Panel><Panel title="Check-ins anteriores" subtitle="Suas respostas registradas">{checkins.length?checkins.map(c=><div className="list-row" key={c.id}><div><strong>Semana de {dateLabel(c.week_start_date)}</strong><small>Náusea {c.nausea??'—'}/10 · Vômitos {c.vomiting??'—'}/10</small></div><span>{c.doubt_text?'Com dúvida':'Enviado'}</span></div>):<Empty title="Nenhum check-in enviado" text="Seu primeiro registro semanal aparecerá aqui."/>}</Panel></div>}
      {tab==='medicamentos'&&<Panel title="Histórico de aplicações" subtitle="Registros enviados ao consultório">{doses.length?doses.map(d=><div className="list-row" key={d.id}><div><strong>{d.medication==='tirzepatida'?'Tirzepatida':'Semaglutida'}</strong><small>{d.form==='injecao_semanal'?'Aplicação semanal':'Comprimido diário'}</small></div><span>{dateLabel(d.occurred_at)}</span></div>):<Empty title="Nenhuma aplicação registrada" text="O histórico ficará disponível quando houver registros vinculados ao seu plano."/>}</Panel>}</>}
      <footer className="app-footer">Dra. Camila de Melo Matos · Endocrinologia e Metabologia <span>Ambiente de homologação — não utilizar para decisões clínicas.</span></footer>
    </section>
  </main>
}
function Brand(){return <div className="brand"><span className="brand-mark">CM</span><span><strong>Dra. Camila Matos</strong><small>ENDOCRINOLOGIA & METABOLOGIA</small></span></div>}
function Stat({label,value,detail}:{label:string;value:string;detail:string}){return <article className="stat-card"><span>{label}</span><strong>{value}</strong><small>{detail}</small></article>}
function Panel({title,subtitle,children}:{title:string;subtitle:string;children:React.ReactNode}){return <section className="panel"><header><div><h3>{title}</h3><p>{subtitle}</p></div><span className="panel-mark">✳</span></header>{children}</section>}
function Empty({title,text}:{title:string;text:string}){return <div className="empty"><span>◇</span><strong>{title}</strong><p>{text}</p></div>}
