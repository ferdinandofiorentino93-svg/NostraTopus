import { useEffect, useMemo, useState } from "react";
import { isSupabaseConfigured, supabase } from "./lib/supabase";

const emptyQuestion = {
  title: "",
  description: "",
  question_type: "choice",
  options: "",
  points_correct: 1,
  closes_at: "",
  published: true
};

function formatDate(value) {
  if (!value) return "Nessuna scadenza";
  return new Date(value).toLocaleString("it-IT", {
    dateStyle: "medium",
    timeStyle: "short"
  });
}

function App() {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [tab, setTab] = useState("questions");
  const [questions, setQuestions] = useState([]);
  const [answers, setAnswers] = useState([]);
  const [adminAnswers, setAdminAnswers] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [solutions, setSolutions] = useState({});
  const [solutionDrafts, setSolutionDrafts] = useState({});
  const [drafts, setDrafts] = useState({});
  const [authMode, setAuthMode] = useState("login");
  const [auth, setAuth] = useState({ username: "", email: "", password: "" });
  const [questionForm, setQuestionForm] = useState(emptyQuestion);
  const [bonusForm, setBonusForm] = useState({ user_id: "", points: 1, note: "" });
  const [gradeDrafts, setGradeDrafts] = useState({});
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session?.user?.id || !supabase) {
      setProfile(null);
      setQuestions([]);
      setAnswers([]);
      setAdminAnswers([]);
      setLeaderboard([]);
      setProfiles([]);
      setLoading(false);
      return;
    }
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id]);

  async function loadData() {
    setLoading(true);
    const userId = session?.user?.id;
    try {
      const { data: userProfile, error: profileError } = await supabase
        .from("profiles").select("*").eq("id", userId).maybeSingle();
      if (profileError) throw profileError;
      setProfile(userProfile);

      const [qRes, aRes, boardRes] = await Promise.all([
        supabase.from("questions").select("*").order("created_at", { ascending: false }),
        supabase.from("answers").select("*").eq("user_id", userId),
        supabase.from("leaderboard").select("*").order("total_points", { ascending: false })
      ]);
      if (qRes.error) throw qRes.error;
      if (aRes.error) throw aRes.error;
      if (boardRes.error) throw boardRes.error;
      setQuestions(qRes.data || []);
      setAnswers(aRes.data || []);
      setLeaderboard(boardRes.data || []);

      if (userProfile?.role === "admin") {
        const [reviewRes, peopleRes, questionRes, solutionRes] = await Promise.all([
          supabase.from("answers")
            .select("*")
            .order("submitted_at", { ascending: false }),
          supabase.from("profiles").select("id,username").order("username"),
          supabase.from("questions").select("id,title,question_type,options"),
          supabase.from("question_solutions").select("question_id,correct_answer")
        ]);
        if (reviewRes.error) throw reviewRes.error;
        if (peopleRes.error) throw peopleRes.error;
        if (questionRes.error) throw questionRes.error;
        if (solutionRes.error) throw solutionRes.error;

        // answers.user_id references auth.users, not profiles, so resolve labels separately.
        const peopleById = new Map((peopleRes.data || []).map((person) => [person.id, person]));
        const questionsById = new Map((questionRes.data || []).map((question) => [question.id, question]));
        setAdminAnswers((reviewRes.data || []).map((answer) => ({
          ...answer,
          profiles: { username: peopleById.get(answer.user_id)?.username || "Giocatore" },
          questions: questionsById.get(answer.question_id) || null
        })));
        const solutionMap = Object.fromEntries((solutionRes.data || []).map((item) => [
          item.question_id,
          typeof item.correct_answer === "string" ? item.correct_answer : JSON.stringify(item.correct_answer)
        ]));
        setSolutions(solutionMap);
        setSolutionDrafts((current) => ({ ...solutionMap, ...current }));
        setProfiles(peopleRes.data || []);
      }
    } catch (error) {
      setNotice(error.message || "Errore durante il caricamento dei dati.");
    } finally {
      setLoading(false);
    }
  }

  async function handleAuth(event) {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    try {
      if (authMode === "signup") {
        const { error } = await supabase.auth.signUp({
          email: auth.email,
          password: auth.password,
          options: {
            data: { username: auth.username.trim() },
            emailRedirectTo: window.location.origin + window.location.pathname
          }
        });
        if (error) throw error;
        setNotice("Registrazione completata. Controlla la tua email per confermare l'account, se richiesto, poi accedi.");
        setAuthMode("login");
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: auth.email,
          password: auth.password
        });
        if (error) throw error;
      }
    } catch (error) {
      setNotice(error.message || "Accesso non riuscito.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    await supabase.auth.signOut();
    setTab("questions");
  }

  async function submitAnswer(question) {
    const draft = drafts[question.id] || {};
    const payload = {
      question_id: question.id,
      user_id: session.user.id,
      answer_choice: question.question_type === "choice" ? (draft.choice || null) : null,
      answer_text: question.question_type === "open" ? (draft.text || "").trim() : null
    };
    if (question.question_type === "choice" && !payload.answer_choice) {
      setNotice("Seleziona una risposta prima di inviare.");
      return;
    }
    if (question.question_type === "open" && !payload.answer_text) {
      setNotice("Scrivi una risposta prima di inviare.");
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const { error } = await supabase.from("answers")
        .upsert(payload, { onConflict: "question_id,user_id" });
      if (error) throw error;
      setNotice("Risposta salvata!");
      await loadData();
    } catch (error) {
      setNotice(error.message || "Non è stato possibile salvare la risposta.");
    } finally {
      setBusy(false);
    }
  }

  async function createQuestion(event) {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    const options = questionForm.question_type === "choice"
      ? questionForm.options.split("\n").map((item) => item.trim()).filter(Boolean)
      : [];
    if (!questionForm.title.trim()) {
      setNotice("Inserisci il testo della domanda.");
      setBusy(false);
      return;
    }
    if (questionForm.question_type === "choice" && options.length < 2) {
      setNotice("Inserisci almeno due opzioni.");
      setBusy(false);
      return;
    }
    try {
      const { data: createdQuestion, error } = await supabase.from("questions").insert({
        title: questionForm.title.trim(),
        description: questionForm.description.trim() || null,
        question_type: questionForm.question_type,
        options,
        points_correct: Number(questionForm.points_correct),
        closes_at: questionForm.closes_at ? new Date(questionForm.closes_at).toISOString() : null,
        published: false,
        created_by: session.user.id
      }).select("id").single();
      if (error) throw error;
      const { error: publishError } = await supabase.from("questions")
        .update({ published: questionForm.published })
        .eq("id", createdQuestion.id);
      if (publishError) throw publishError;
      setQuestionForm(emptyQuestion);
      setNotice("Domanda creata.");
      await loadData();
    } catch (error) {
      setNotice(error.message || "Non è stato possibile creare la domanda.");
    } finally {
      setBusy(false);
    }
  }

  async function removeQuestion(questionId) {
    if (!window.confirm("Vuoi eliminare questa domanda e tutte le risposte associate?")) return;
    const { error } = await supabase.from("questions").delete().eq("id", questionId);
    if (error) setNotice(error.message);
    else {
      setNotice("Domanda eliminata.");
      await loadData();
    }
  }

  async function saveSolutionAndGrade(question) {
    const correctAnswer = solutionDrafts[question.id];
    if (!correctAnswer || !(question.options || []).includes(correctAnswer)) {
      setNotice("Seleziona prima l'esito corretto tra le opzioni.");
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const { error: solutionError } = await supabase.from("question_solutions").upsert({
        question_id: question.id,
        correct_answer: correctAnswer
      }, { onConflict: "question_id" });
      if (solutionError) throw solutionError;
      const { error: gradeError } = await supabase.rpc("grade_question", {
        p_question_id: question.id
      });
      if (gradeError) throw gradeError;
      setNotice("Esito salvato: punteggi aggiornati.");
      await loadData();
    } catch (error) {
      setNotice(error.message || "Non è stato possibile salvare l'esito.");
    } finally {
      setBusy(false);
    }
  }

  async function gradeOpenAnswer(answerId) {
    const value = Number(gradeDrafts[answerId]);
    if (!Number.isInteger(value)) {
      setNotice("Inserisci un punteggio intero.");
      return;
    }
    const { error } = await supabase.rpc("grade_open_answer", {
      p_answer_id: answerId,
      p_points: value
    });
    if (error) setNotice(error.message);
    else {
      setNotice("Punteggio assegnato.");
      await loadData();
    }
  }

  async function addBonus(event) {
    event.preventDefault();
    if (!bonusForm.user_id || !bonusForm.note.trim() || !Number.isInteger(Number(bonusForm.points))) {
      setNotice("Seleziona un giocatore, inserisci un valore intero e aggiungi una motivazione.");
      return;
    }
    const { error } = await supabase.from("bonus_adjustments").insert({
      user_id: bonusForm.user_id,
      points: Number(bonusForm.points),
      note: bonusForm.note.trim(),
      created_by: session.user.id
    });
    if (error) setNotice(error.message);
    else {
      setBonusForm({ user_id: "", points: 1, note: "" });
      setNotice("Bonus/penalità registrato.");
      await loadData();
    }
  }

  const sortedQuestions = useMemo(() => questions.filter((q) =>
    profile?.role === "admin" || q.published
  ), [questions, profile]);

  if (!isSupabaseConfigured) {
    return <SetupScreen />;
  }

  if (!session) {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <div className="brand-mark">N</div>
          <p className="eyebrow">IL GIOCO DELLE PREVISIONI</p>
          <h1>NostraTopus</h1>
          <p className="muted">Le tue idee sul mondo diventano punti. Sfida i tuoi amici.</p>
          <div className="auth-tabs">
            <button className={authMode === "login" ? "active" : ""} onClick={() => setAuthMode("login")}>Accedi</button>
            <button className={authMode === "signup" ? "active" : ""} onClick={() => setAuthMode("signup")}>Registrati</button>
          </div>
          <form onSubmit={handleAuth} className="stack">
            {authMode === "signup" && (
              <label>Nome visualizzato
                <input required value={auth.username} onChange={(e) => setAuth({ ...auth, username: e.target.value })} placeholder="Come ti vedranno gli amici" />
              </label>
            )}
            <label>Email
              <input required type="email" value={auth.email} onChange={(e) => setAuth({ ...auth, email: e.target.value })} placeholder="nome@email.com" />
            </label>
            <label>Password
              <input required type="password" minLength="6" value={auth.password} onChange={(e) => setAuth({ ...auth, password: e.target.value })} placeholder="Almeno 6 caratteri" />
            </label>
            <button className="primary full" disabled={busy}>{busy ? "Attendi..." : authMode === "login" ? "Entra nel gioco" : "Crea account"}</button>
          </form>
          {notice && <p className="notice">{notice}</p>}
        </div>
      </main>
    );
  }

  const myAnswers = Object.fromEntries(answers.map((answer) => [answer.question_id, answer]));

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#home" onClick={() => setTab("questions")}>
          <span className="brand-mark small">N</span>
          <span><strong>NostraTopus</strong><small>Il mondo, secondo te.</small></span>
        </a>
        <div className="user-area">
          <span className="user-pill">{profile?.username || session.user.email} {profile?.role === "admin" && <b>ADMIN</b>}</span>
          <button className="ghost small-btn" onClick={signOut}>Esci</button>
        </div>
      </header>

      <main className="content">
        <section className="welcome">
          <div>
            <p className="eyebrow">BENVENUTO NELLA SFIDA</p>
            <h1>Quanto conosci il mondo?</h1>
            <p className="muted">Rispondi, fai previsioni e scala la classifica.</p>
          </div>
          <div className="score-chip"><span>La tua posizione</span><strong>{leaderboard.findIndex((r) => r.user_id === session.user.id) + 1 || "—"}°</strong></div>
        </section>

        <nav className="tabs">
          <button className={tab === "questions" ? "selected" : ""} onClick={() => setTab("questions")}>Domande</button>
          <button className={tab === "ranking" ? "selected" : ""} onClick={() => setTab("ranking")}>Classifica</button>
          {profile?.role === "admin" && <button className={tab === "admin" ? "selected" : ""} onClick={() => setTab("admin")}>Gestione admin</button>}
        </nav>

        {notice && <div className="notice banner"><span>{notice}</span><button onClick={() => setNotice("")}>×</button></div>}
        {loading && <p className="muted">Caricamento…</p>}

        {!loading && tab === "questions" && (
          <section className="question-list">
            {sortedQuestions.filter((q) => q.published || profile?.role === "admin").length === 0
              ? <div className="empty"><h2>Ancora nessuna domanda</h2><p>Le nuove sfide appariranno qui quando l'amministratore le pubblicherà.</p></div>
              : sortedQuestions.filter((q) => q.published || profile?.role === "admin").map((q) => {
                const previous = myAnswers[q.id];
                const closed = q.closes_at && new Date(q.closes_at) <= new Date();
                const currentDraft = drafts[q.id] || {};
                return (
                  <article className="question-card" key={q.id}>
                    <div className="card-meta"><span className="tag">{q.question_type === "choice" ? "RISPOSTA CHIUSA" : "RISPOSTA APERTA"}</span><span>{closed ? "Chiusa" : "Scadenza: " + formatDate(q.closes_at)}</span></div>
                    <h2>{q.title}</h2>
                    {q.description && <p className="muted question-description">{q.description}</p>}
                    {q.question_type === "choice" ? (
                      <div className="options">
                        {(q.options || []).map((option) => (
                          <label className="option" key={option}>
                            <input type="radio" name={q.id} value={option}
                              checked={(currentDraft.choice ?? previous?.answer_choice ?? "") === option}
                              disabled={Boolean(previous) || Boolean(closed)}
                              onChange={() => setDrafts({ ...drafts, [q.id]: { ...currentDraft, choice: option } })} />
                            <span>{option}</span>
                          </label>
                        ))}
                      </div>
                    ) : (
                      <textarea rows="3" placeholder="Scrivi la tua previsione…" disabled={Boolean(previous) || Boolean(closed)}
                        value={currentDraft.text ?? previous?.answer_text ?? ""}
                        onChange={(e) => setDrafts({ ...drafts, [q.id]: { ...currentDraft, text: e.target.value } })} />
                    )}
                    <div className="card-footer">
                      <span className="muted">{q.points_correct > 0 ? "+" : ""}{q.points_correct} punti se corretta</span>
                      {previous
                        ? <span className="submitted">{previous.awarded_points === null ? "Risposta inviata · in attesa di valutazione" : `Valutata: ${previous.awarded_points} pt`}</span>
                        : <button className="primary" disabled={busy || Boolean(closed)} onClick={() => submitAnswer(q)}>Invia risposta</button>}
                    </div>
                  </article>
                );
              })}
          </section>
        )}

        {!loading && tab === "ranking" && (
          <section className="panel">
            <div className="section-heading"><div><p className="eyebrow">IL PODIO</p><h2>Classifica generale</h2></div><button className="ghost" onClick={loadData}>Aggiorna</button></div>
            <div className="table-wrap">
              <table><thead><tr><th>Pos.</th><th>Giocatore</th><th>Punti</th><th>Risposte valutate</th></tr></thead>
                <tbody>{leaderboard.map((row, index) => <tr key={row.user_id} className={row.user_id === session.user.id ? "me" : ""}>
                  <td>{index + 1}</td><td>{row.username}{row.user_id === session.user.id ? " (tu)" : ""}</td><td className="points">{row.total_points}</td><td>{row.graded_answers}</td>
                </tr>)}</tbody>
              </table>
              {leaderboard.length === 0 && <p className="muted">La classifica comparirà quando saranno assegnati i primi punti.</p>}
            </div>
          </section>
        )}

        {!loading && tab === "admin" && profile?.role === "admin" && (
          <section className="admin-layout">
            <div className="panel">
              <p className="eyebrow">NUOVA SFIDA</p><h2>Crea una domanda</h2>
              <form className="stack" onSubmit={createQuestion}>
                <label>Domanda<input required value={questionForm.title} onChange={(e) => setQuestionForm({ ...questionForm, title: e.target.value })} placeholder="Es. Chi vincerà le prossime elezioni…?" /></label>
                <label>Dettagli (facoltativi)<textarea rows="2" value={questionForm.description} onChange={(e) => setQuestionForm({ ...questionForm, description: e.target.value })} /></label>
                <label>Tipo di risposta<select value={questionForm.question_type} onChange={(e) => setQuestionForm({ ...questionForm, question_type: e.target.value })}><option value="choice">Chiusa – scelta multipla</option><option value="open">Aperta – testo libero</option></select></label>
                {questionForm.question_type === "choice" && <>
                  <label>Opzioni (una per riga)<textarea required rows="4" value={questionForm.options} onChange={(e) => setQuestionForm({ ...questionForm, options: e.target.value })} placeholder={"Opzione A\nOpzione B\nOpzione C"} /></label>
                  <p className="muted">Non devi indicare subito la risposta corretta: potrai registrare l'esito quando sarà noto.</p>
                </>}
                <div className="two-cols">
                  <label>Punti risposta corretta<input type="number" step="1" value={questionForm.points_correct} onChange={(e) => setQuestionForm({ ...questionForm, points_correct: e.target.value })} /></label>
                  <label>Scadenza<input type="datetime-local" value={questionForm.closes_at} onChange={(e) => setQuestionForm({ ...questionForm, closes_at: e.target.value })} /></label>
                </div>
                <label className="check"><input type="checkbox" checked={questionForm.published} onChange={(e) => setQuestionForm({ ...questionForm, published: e.target.checked })} /> Pubblica subito</label>
                <button className="primary" disabled={busy}>Crea domanda</button>
              </form>
            </div>

            <div className="panel">
              <p className="eyebrow">DOMANDE INSERITE</p><h2>Gestisci le sfide</h2>
              <div className="admin-question-list">
                {questions.map((q) => <div className="admin-row" key={q.id}>
                  <div><strong>{q.title}</strong><small>{q.published ? "Pubblicata" : "Bozza"} · {q.question_type === "choice" ? "Chiusa" : "Aperta"}</small></div>
                  <div className="row-actions">
                    {q.question_type === "choice" && (
                      <div className="solution-editor">
                        <label>Esito corretto
                          <select value={solutionDrafts[q.id] || ""} onChange={(e) => setSolutionDrafts({ ...solutionDrafts, [q.id]: e.target.value })}>
                            <option value="">Da definire</option>
                            {(q.options || []).map((option) => <option key={option} value={option}>{option}</option>)}
                          </select>
                        </label>
                        <button className="primary" disabled={busy || !solutionDrafts[q.id]} onClick={() => saveSolutionAndGrade(q)}>
                          {solutions[q.id] ? "Aggiorna esito e punti" : "Conferma esito e assegna punti"}
                        </button>
                        <small>{solutions[q.id] ? "Esito già registrato" : "In attesa dell'esito"}</small>
                      </div>
                    )}
                    <button className="danger ghost" onClick={() => removeQuestion(q.id)}>Elimina</button>
                  </div>
                </div>)}
                {questions.length === 0 && <p className="muted">Non hai ancora creato domande.</p>}
              </div>
            </div>

            <div className="panel">
              <p className="eyebrow">VALUTAZIONE</p><h2>Risposte aperte</h2>
              <div className="review-list">
                {adminAnswers.filter((a) => a.answer_text).map((a) => <div className="review-card" key={a.id}>
                  <div className="review-meta"><strong>{a.profiles?.username || "Giocatore"}</strong><span>{a.questions?.title || "Domanda"}</span></div>
                  <p>{a.answer_text}</p>
                  <div className="row-actions">
                    <input className="score-input" type="number" step="1" placeholder="Punti" value={gradeDrafts[a.id] ?? a.awarded_points ?? ""} onChange={(e) => setGradeDrafts({ ...gradeDrafts, [a.id]: e.target.value })} />
                    <button className="primary" onClick={() => gradeOpenAnswer(a.id)}>Assegna punti</button>
                  </div>
                </div>)}
                {adminAnswers.filter((a) => a.answer_text).length === 0 && <p className="muted">Non ci sono ancora risposte aperte.</p>}
              </div>
            </div>

            <div className="panel">
              <p className="eyebrow">PUNTEGGI MANUALI</p><h2>Bonus e penalità</h2>
              <form className="bonus-form" onSubmit={addBonus}>
                <label>Giocatore<select required value={bonusForm.user_id} onChange={(e) => setBonusForm({ ...bonusForm, user_id: e.target.value })}><option value="">Seleziona giocatore</option>{profiles.map((p) => <option key={p.id} value={p.id}>{p.username}</option>)}</select></label>
                <label>Punti (anche negativi)<input required type="number" step="1" value={bonusForm.points} onChange={(e) => setBonusForm({ ...bonusForm, points: e.target.value })} /></label>
                <label>Motivazione<input required value={bonusForm.note} onChange={(e) => setBonusForm({ ...bonusForm, note: e.target.value })} placeholder="Es. Bonus previsione speciale" /></label>
                <button className="primary">Registra</button>
              </form>
            </div>
          </section>
        )}
      </main>
      <footer> NostraTopus <span>·</span> Una sfida tra amici </footer>
    </div>
  );
}

function SetupScreen() {
  return (
    <main className="auth-page">
      <section className="auth-card setup-card">
        <div className="brand-mark">N</div>
        <p className="eyebrow">PROGETTO PRONTO PER LA CONFIGURAZIONE</p>
        <h1>NostraTopus</h1>
        <p className="muted">L'interfaccia è stata pubblicata nel repository. Per attivare account, domande e classifica, collega un progetto Supabase.</p>
        <ol>
          <li>Crea un progetto su Supabase.</li>
          <li>Esegui il file <code>supabase/schema.sql</code> nel SQL Editor.</li>
          <li>Inserisci URL e chiave anonima nei Secrets/Variables di GitHub Actions e nel file <code>.env</code> per lo sviluppo locale.</li>
          <li>Registra il tuo utente, poi promuovilo ad admin con l'istruzione SQL nel README.</li>
        </ol>
        <p className="muted">Le chiavi vanno inserite come variabili d'ambiente, mai direttamente nel codice.</p>
      </section>
    </main>
  );
}

export default App;
