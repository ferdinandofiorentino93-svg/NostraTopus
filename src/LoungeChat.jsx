import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import "./lounge-chat.css";

function timeLabel(value) {
  return new Date(value).toLocaleTimeString("it-IT", {
    hour: "2-digit",
    minute: "2-digit"
  });
}

function initials(value = "") {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1
    ? parts[0][0] + parts[parts.length - 1][0]
    : (parts[0] || "?").slice(0, 2)
  ).toUpperCase();
}

function buildOnlineList(state, currentUserId) {
  const users = new Map();
  Object.entries(state || {}).forEach(([key, entries]) => {
    (Array.isArray(entries) ? entries : [entries]).forEach((entry) => {
      const id = entry?.user_id || key;
      if (!id) return;
      const previous = users.get(id);
      const next = {
        user_id: id,
        username: entry?.username || "Topolone",
        online_at: entry?.online_at || null
      };
      if (!previous || (entry?.online_at && (!previous.online_at || entry.online_at > previous.online_at))) {
        users.set(id, next);
      }
    });
  });
  return [...users.values()].sort((a, b) => {
    if (a.user_id === currentUserId) return -1;
    if (b.user_id === currentUserId) return 1;
    return a.username.localeCompare(b.username, "it");
  });
}

export default function LoungeChat({ session, profile }) {
  const userId = session?.user?.id;
  const username = profile?.display_name || profile?.username || "Topolone";
  const [messages, setMessages] = useState([]);
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [connection, setConnection] = useState("connecting");
  const [notice, setNotice] = useState("");
  const scrollRef = useRef(null);
  const nearBottomRef = useRef(true);

  const syncPresence = useCallback((state, currentUserId) => {
    setOnlineUsers(buildOnlineList(state, currentUserId));
  }, []);

  useEffect(() => {
    if (!supabase || !userId) {
      setLoading(false);
      return undefined;
    }

    let active = true;
    const channel = supabase.channel("nostratopus-lounge", {
      config: { presence: { key: userId } }
    });

    const addMessage = (message) => {
      if (!message?.id) return;
      setMessages((current) => {
        if (current.some((item) => item.id === message.id)) return current;
        return [...current, message].slice(-120);
      });
    };

    channel
      .on("presence", { event: "sync" }, () => {
        if (active) syncPresence(channel.presenceState(), userId);
      })
      .on("presence", { event: "join" }, () => {
        if (active) syncPresence(channel.presenceState(), userId);
      })
      .on("presence", { event: "leave" }, () => {
        if (active) syncPresence(channel.presenceState(), userId);
      })
      .on("postgres_changes", {
        event: "INSERT",
        schema: "public",
        table: "lounge_messages"
      }, (payload) => {
        if (active) addMessage(payload.new);
      })
      .subscribe(async (status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          setConnection("connected");
          const result = await channel.track({
            user_id: userId,
            username,
            online_at: new Date().toISOString()
          });
          if (active && result !== "ok") setConnection("reconnecting");
          if (active) syncPresence(channel.presenceState(), userId);
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setConnection("reconnecting");
        }
      });

    (async () => {
      try {
        const { data, error } = await supabase
          .from("lounge_messages")
          .select("id,user_id,username,message,created_at")
          .order("created_at", { ascending: false })
          .limit(100);
        if (error) throw error;
        if (active) {
          setMessages((current) => {
            const combined = new Map(current.map((item) => [item.id, item]));
            (data || []).reverse().forEach((item) => {
              if (!combined.has(item.id)) combined.set(item.id, item);
            });
            return [...combined.values()]
              .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
              .slice(-120);
          });
        }
      } catch (error) {
        if (active) setNotice(error.message || "Non è stato possibile caricare la chat.");
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
      channel.untrack().catch(() => {});
      supabase.removeChannel(channel);
    };
  }, [syncPresence, userId, username]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element || !nearBottomRef.current) return;
    element.scrollTop = element.scrollHeight;
  }, [messages.length]);

  const onlineCount = onlineUsers.length;
  const currentUserOnline = useMemo(
    () => onlineUsers.some((item) => item.user_id === userId),
    [onlineUsers, userId]
  );

  async function sendMessage(event) {
    event.preventDefault();
    const message = draft.trim();
    if (!message || sending || message.length > 500) return;
    setSending(true);
    setNotice("");
    try {
      const { data, error } = await supabase.rpc("post_lounge_message", {
        p_message: message
      });
      if (error) throw error;
      if (data?.id) {
        setMessages((current) => current.some((item) => item.id === data.id)
          ? current
          : [...current, data].slice(-120));
      }
      setDraft("");
      nearBottomRef.current = true;
    } catch (error) {
      setNotice(error.message || "Non è stato possibile inviare il messaggio.");
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="lounge-chat dashboard-section" aria-label="Chat live del Circolo">
      <div className="lounge-chat-heading">
        <div>
          <p className="section-kicker">PIAZZA VIRTUALE</p>
          <h2>Il Circolo è in diretta</h2>
          <p>Un salotto aperto per salutarsi, commentare e parlare con gli altri topoloni.</p>
        </div>
        <div className="lounge-chat-live">
          <span className={connection === "connected" ? "lounge-live-dot is-live" : "lounge-live-dot"} />
          {connection === "connected" ? "LIVE" : "RICONNESSIONE"}
        </div>
      </div>

      <div className="lounge-chat-layout">
        <div className="lounge-chat-room">
          <div className="lounge-chat-room-top">
            <div><span className="lounge-chat-room-icon">✦</span><strong>Chat del Circolo</strong></div>
            <span className="lounge-chat-online-counter"><i /> {onlineCount} {onlineCount === 1 ? "utente online" : "utenti online"}</span>
          </div>
          <div
            className="lounge-chat-messages"
            ref={scrollRef}
            onScroll={(event) => {
              const element = event.currentTarget;
              nearBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 90;
            }}
            aria-live="polite"
            aria-relevant="additions"
          >
            {loading ? (
              <div className="lounge-chat-placeholder">Sto aprendo il salotto…</div>
            ) : messages.length ? (
              messages.map((item) => (
                <article className={item.user_id === userId ? "lounge-message own" : "lounge-message"} key={item.id}>
                  <span className="lounge-message-avatar">{initials(item.username)}</span>
                  <div className="lounge-message-content">
                    <div className="lounge-message-meta">
                      <strong>{item.username}</strong>
                      <time>{timeLabel(item.created_at)}</time>
                    </div>
                    <p>{item.message}</p>
                  </div>
                </article>
              ))
            ) : (
              <div className="lounge-chat-placeholder">
                <span>✧</span>
                <strong>Il salotto è appena stato aperto.</strong>
                <p>Scrivi il primo messaggio e fai partire la conversazione.</p>
              </div>
            )}
          </div>
          {notice && <p className="lounge-chat-error" role="alert">{notice}</p>}
          <form className="lounge-chat-compose" onSubmit={sendMessage}>
            <label className="sr-only" htmlFor="lounge-chat-input">Scrivi un messaggio</label>
            <input
              id="lounge-chat-input"
              type="text"
              maxLength={500}
              autoComplete="off"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Scrivi al Circolo…"
              disabled={connection !== "connected" || sending}
            />
            <span className="lounge-chat-char-count">{draft.length}/500</span>
            <button type="submit" disabled={!draft.trim() || sending || connection !== "connected"} aria-label="Invia messaggio">
              {sending ? "…" : "Invia"}
              <span aria-hidden="true">➤</span>
            </button>
          </form>
          <p className="lounge-chat-guideline">I messaggi sono visibili a tutti gli utenti del Circolo. Mantieni un tono rispettoso e non condividere dati personali.</p>
        </div>

        <aside className="lounge-chat-sidebar">
          <div className="lounge-online-heading">
            <div><span className="lounge-online-icon">◉</span><strong>Chi è in linea</strong></div>
            <span>{onlineCount}</span>
          </div>
          {onlineCount ? (
            <ul className="lounge-online-list">
              {onlineUsers.map((person) => (
                <li key={person.user_id}>
                  <span className="lounge-online-avatar">{initials(person.username)}</span>
                  <span className="lounge-online-name">
                    <strong>{person.username}</strong>
                    <small>{person.user_id === userId ? "Tu · presente ora" : "In linea"}</small>
                  </span>
                  <i aria-label="Online" />
                </li>
              ))}
            </ul>
          ) : (
            <p className="lounge-online-empty">Nessun utente rilevato al momento.</p>
          )}
          <div className="lounge-online-footer">
            <span className="lounge-online-pulse" />
            <p>{currentUserOnline ? "Sei visibile come presente nel Circolo." : "La presenza si aggiornerà appena la chat sarà connessa."}</p>
          </div>
        </aside>
      </div>
    </section>
  );
}
