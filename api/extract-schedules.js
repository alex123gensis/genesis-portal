// Vercel serverless function: reads a pasted email / WhatsApp message and
// screenshots with Claude and returns { sailings, rates } as JSON.
// Needs ANTHROPIC_API_KEY in the Vercel project's Environment Variables.
// Optional ANTHROPIC_MODEL overrides the model.

const MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";

function prompt(today) {
  return `You extract shipping data for Genesis Chemical Tank Containers, an ISO tank operator in Dubai.
Today is ${today}. Read the message and any screenshots (schedule tables, monthly rate cards / tariffs, WhatsApp chats, emails).
Reply with only a JSON object {"sailings":[...],"rates":[...]}. Use "" when a value is not stated; never invent. All money is USD.

"sailings": one object per vessel + voyage sailing. Keys: vessel, voyage, operator (shipping line / slot operator / agent), service, pol, etd (ISO date YYYY-MM-DD of departure from POL; infer the year from today), pod, eta (as written), via (transship port, "Direct" or ""), cutoff, rotation (short "Port 22 Oct · Port 24 Oct" list when several ports), slot_rate (only if quoted for this specific sailing, e.g. "USD 4000 / 20'"), dg_surcharge, dg ("Accepted","Not accepted","Restricted","Not stated"), dg_notes, space ("Offered","Requested","Confirmed","Awaiting"), notes (under 25 words).

"rates": slot rates not tied to one sailing (monthly rate cards, tariffs, rate sheets by route). One object per operator + POL + POD + month (+ terms variant). Keys: operator, month (YYYY-MM the rate applies to), pol, pod, via, rate20 (laden 20' rate, number only; GFS tariffs: OF-D20), rate40, empty20 (empty/MT rate, GFS OF-M20), empty40, dg ("Accepted","Not accepted","Restricted","Not stated"; "NA" for DG means "Not accepted"), dg_sur20 (DG/IMCO surcharge, number only), dg_sur40, valid_till (YYYY-MM-DD or ""), equipment, terms (key conditions incl. FIFO/FI-CY, quote no., reefer/flexi, extra surcharges; under 30 words).
Use full port names (Nhava Sheva, Mundra, Jebel Ali, Fujairah, Khor Fakkan, Khalifa, Jeddah, Sokhna, Aqaba, King Abdullah Port, Umm Qasr, Dammam, Sohar...).
If there is nothing of either kind, reply {"sailings":[],"rates":[]}.`;
}

function parseJson(text) {
  const t = String(text || "").trim();
  try { return JSON.parse(t); } catch { /* fall through */ }
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) { try { return JSON.parse(fence[1]); } catch { /* fall through */ } }
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error("Claude's reply was not readable JSON");
}

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  const key = (process.env.ANTHROPIC_API_KEY || "").trim();   /* trimmed: a stray space or line break pasted into Vercel gives "invalid x-api-key" */
  if (!key) {
    res.status(501).json({ error: "Import is not switched on yet: add ANTHROPIC_API_KEY in Vercel > Project > Settings > Environment Variables, then redeploy." });
    return;
  }
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const text = String(body.text || "").slice(0, 60000);
  const images = Array.isArray(body.images) ? body.images.slice(0, 6) : [];
  if (!text.trim() && !images.length) { res.status(400).json({ error: "Paste a message or add a screenshot first." }); return; }
  const today = /^\d{4}-\d{2}-\d{2}$/.test(body.today || "") ? body.today : new Date().toISOString().slice(0, 10);

  const content = [];
  for (const d of images) {
    const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(String(d || ""));
    if (m) content.push({ type: "image", source: { type: "base64", media_type: m[1], data: m[2] } });
  }
  content.push({ type: "text", text: `${prompt(today)}\n\nMessage:\n${text || "(none - see screenshots)"}` });

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 8000, messages: [{ role: "user", content }] }),
    });
    const j = await r.json();
    if (!r.ok) { res.status(502).json({ error: (j && j.error && j.error.message) || `Claude API error ${r.status}` }); return; }
    const reply = (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
    const out = parseJson(reply);
    res.status(200).json({
      sailings: Array.isArray(out.sailings) ? out.sailings : [],
      rates: Array.isArray(out.rates) ? out.rates : [],
    });
  } catch (e) {
    res.status(500).json({ error: `Couldn't read that: ${e.message || e}` });
  }
}
