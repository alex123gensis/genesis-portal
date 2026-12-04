import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchPosts, addPost, deletePost, pinPost, fetchBirthdays, fmtDate } from "../lib/hrApi.js";
import { INPUT, BTN, PRIMARY, DANGER, Field, Card, Pill, Msg, Empty } from "./ui.jsx";

// Updates & appreciation (everyone): company updates from HR / Management, appreciation with stars between colleagues.
const Stars = ({ n }) => <span style={{ color: "#F09128", letterSpacing: 1 }}>{"★".repeat(n || 0)}<span style={{ color: "#e0ddd3" }}>{"★".repeat(5 - (n || 0))}</span></span>;

export default function UpdatesView({ me, level, employees }) {
  const isHr = level === "HR" || level === "MANAGEMENT";
  const [posts, setPosts] = useState([]);
  const [upd, setUpd] = useState({ title: "", body: "" });
  const [app, setApp] = useState({ to_employee_id: "", body: "", stars: 5 });
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [bdays, setBdays] = useState([]);
  const [wish, setWish] = useState({}); // employee_id -> text being written
  const byId = useMemo(() => Object.fromEntries((employees || []).map((e) => [e.id, e])), [employees]);
  const load = useCallback(async () => { try { const [p, b] = await Promise.all([fetchPosts(), fetchBirthdays(30).catch(() => [])]); setPosts(p); setBdays(b || []); } catch (e) { setMsg(e.message); } }, []);
  useEffect(() => { load(); }, [load]);

  const postUpdate = async () => {
    if (!upd.body.trim()) { setMsg("Write the update."); return; }
    setBusy("u"); try { await addPost({ kind: "UPDATE", title: upd.title.trim() || null, body: upd.body.trim() }); setUpd({ title: "", body: "" }); setMsg("Update posted."); await load(); } catch (e) { setMsg(e.message); } finally { setBusy(""); }
  };
  const appreciate = async () => {
    if (!app.to_employee_id || !app.body.trim()) { setMsg("Choose a colleague and write a line."); return; }
    setBusy("a"); try { await addPost({ kind: "APPRECIATION", to_employee_id: app.to_employee_id, body: app.body.trim(), stars: Number(app.stars) || 5 }); setApp({ to_employee_id: "", body: "", stars: 5 }); setMsg("Appreciation posted."); await load(); } catch (e) { setMsg(e.message); } finally { setBusy(""); }
  };
  const sendWish = async (b) => {
    setBusy(`w${b.employee_id}`);
    try { await addPost({ kind: "BIRTHDAY", to_employee_id: b.employee_id, body: (wish[b.employee_id] || "").trim() || `Happy birthday, ${b.name}!` }); setWish((w) => ({ ...w, [b.employee_id]: "" })); setMsg(`Wish sent to ${b.name}.`); await load(); }
    catch (e) { setMsg(e.message); } finally { setBusy(""); }
  };
  const remove = async (p) => { if (!window.confirm("Delete this post?")) return; try { await deletePost(p.id); await load(); } catch (e) { setMsg(e.message); } };
  const pin = async (p) => { try { await pinPost(p.id, !p.pinned); await load(); } catch (e) { setMsg(e.message); } };

  const name = (id) => { const e = byId[id]; return e ? (e.short_name || e.full_name) : "?"; };
  const starsBy = useMemo(() => { const m = {}; posts.filter((p) => p.kind === "APPRECIATION").forEach((p) => { m[p.to_employee_id] = (m[p.to_employee_id] || 0) + (p.stars || 0); }); return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 5); }, [posts]);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 2fr) minmax(260px, 1fr)", gap: 14, alignItems: "start" }}>
      <div style={{ display: "grid", gap: 14 }}>
        <Msg text={msg} onClose={() => setMsg("")} />
        {posts.map((p) => (
          <div key={p.id} style={{ background: p.kind === "APPRECIATION" ? "#FFF8EC" : p.kind === "BIRTHDAY" ? "#FDF2F8" : "#fff", border: `1px solid ${p.pinned ? "#F09128" : "#e0ddd3"}`, borderRadius: 8, padding: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", marginBottom: 6 }}>
              <div>
                <Pill text={p.kind === "APPRECIATION" ? "APPRECIATION" : p.kind === "BIRTHDAY" ? "BIRTHDAY WISH" : "COMPANY UPDATE"} color={p.kind === "APPRECIATION" ? "#F09128" : p.kind === "BIRTHDAY" ? "#B83280" : "#231E1E"} />{p.pinned && <Pill text="PINNED" color="#8a8578" />}
                <span style={{ fontSize: 11, color: "#8a8578", marginLeft: 8 }}>{fmtDate(p.created_at.slice(0, 10))} · {p.author_id ? name(p.author_id) : (p.author_email || "").split("@")[0]}</span>
              </div>
              <div style={{ display: "flex", gap: 4 }}>
                {isHr && <button style={{ ...BTN, padding: "2px 7px", fontSize: 11 }} onClick={() => pin(p)}>{p.pinned ? "Unpin" : "Pin"}</button>}
                {(isHr || (me && p.author_id === me.id)) && <button style={{ ...DANGER, padding: "2px 7px", fontSize: 11 }} onClick={() => remove(p)}>Delete</button>}
              </div>
            </div>
            {p.kind === "BIRTHDAY" ? <div style={{ fontSize: 14 }}>{"\ud83c\udf82"} <b>{name(p.to_employee_id)}</b><div style={{ marginTop: 4 }}>{p.body}</div></div>
              : p.kind === "APPRECIATION" ? <div style={{ fontSize: 14 }}><b>{name(p.to_employee_id)}</b> <Stars n={p.stars} /><div style={{ marginTop: 4 }}>{p.body}</div></div>
              : <div>{p.title && <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 4 }}>{p.title}</div>}<div style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>{p.body}</div></div>}
          </div>
        ))}
        {!posts.length && <Card><Empty text="No updates yet." /></Card>}
      </div>
      <div style={{ display: "grid", gap: 14 }}>
        <Card title="Birthdays">
          {bdays.filter((b) => b.is_today || b.can_wish).map((b) => (
            <div key={b.employee_id} style={{ background: "#FDF2F8", border: "1px solid #B83280", borderRadius: 6, padding: 10, marginBottom: 8 }}>
              <div style={{ fontWeight: 800 }}>{"\ud83c\udf82"} {b.is_today ? "Today" : `${b.day} (${-b.days_until} day${b.days_until === -1 ? "" : "s"} ago)`}: {b.full_name}{b.office ? <span style={{ fontSize: 11, color: "#8a8578", fontWeight: 400 }}> · {b.office}</span> : null}</div>
              <div style={{ fontSize: 11, color: "#8a8578", marginTop: 2 }}>{Number(b.wishes) ? `${b.wishes} wish${Number(b.wishes) === 1 ? "" : "es"} so far` : "No wishes yet"}</div>
              {b.wished_by_me ? <div style={{ fontSize: 12, color: "#2E7D5B", marginTop: 6 }}>You have wished {b.name}.</div>
                : b.can_wish ? (
                  <div style={{ marginTop: 6 }}>
                    <textarea style={{ ...INPUT, minHeight: 44 }} placeholder={`Happy birthday, ${b.name}!`} value={wish[b.employee_id] || ""} onChange={(e) => setWish({ ...wish, [b.employee_id]: e.target.value })} />
                    <button style={{ ...PRIMARY, marginTop: 6, background: "#B83280" }} disabled={busy === `w${b.employee_id}` || !me} onClick={() => sendWish(b)}>Send a wish</button>
                  </div>
                ) : <div style={{ fontSize: 12, color: "#8a8578", marginTop: 6 }}>Your own birthday - enjoy the day!</div>}
            </div>
          ))}
          <div style={{ fontSize: 12, color: "#8a8578", marginBottom: 4 }}>Coming up (30 days)</div>
          {bdays.filter((b) => !b.is_today && b.days_until > 0).map((b) => (
            <div key={b.employee_id} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, padding: "3px 0", borderBottom: "1px solid #f0eee8" }}>
              <span><b>{b.name}</b> <span style={{ color: "#8a8578", fontSize: 11 }}>{b.office || ""}</span></span><span>{b.day} <span style={{ color: "#8a8578", fontSize: 11 }}>in {b.days_until} d</span></span>
            </div>
          ))}
          {!bdays.length && <Empty text="No birthdays in the next 30 days." />}
        </Card>
        <Card title="Appreciate a colleague">
          <Field label="Colleague"><select style={INPUT} value={app.to_employee_id} onChange={(e) => setApp({ ...app, to_employee_id: e.target.value })}><option value="">- choose -</option>{(employees || []).filter((e) => e.active && !e.is_director && !(me && e.id === me.id)).map((e) => <option key={e.id} value={e.id}>{e.short_name || e.full_name}</option>)}</select></Field>
          <Field label="Stars"><select style={INPUT} value={app.stars} onChange={(e) => setApp({ ...app, stars: e.target.value })}>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{"★".repeat(n)}</option>)}</select></Field>
          <Field label="For"><textarea style={{ ...INPUT, minHeight: 56 }} value={app.body} onChange={(e) => setApp({ ...app, body: e.target.value })} placeholder="what they did well" /></Field>
          <button style={{ ...PRIMARY, marginTop: 8 }} disabled={busy === "a" || !me} onClick={appreciate}>Post appreciation</button>
          {starsBy.length > 0 && <div style={{ fontSize: 12, marginTop: 12 }}><b>Stars so far:</b> {starsBy.map(([id, n]) => `${name(id)} ${n}`).join(" · ")}</div>}
        </Card>
        {isHr && (
          <Card title="Post a company update">
            <Field label="Title"><input style={INPUT} value={upd.title} onChange={(e) => setUpd({ ...upd, title: e.target.value })} /></Field>
            <Field label="Update"><textarea style={{ ...INPUT, minHeight: 90 }} value={upd.body} onChange={(e) => setUpd({ ...upd, body: e.target.value })} /></Field>
            <button style={{ ...PRIMARY, marginTop: 8 }} disabled={busy === "u"} onClick={postUpdate}>Post update</button>
          </Card>
        )}
      </div>
    </div>
  );
}
