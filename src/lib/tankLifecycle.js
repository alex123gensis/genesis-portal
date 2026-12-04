// Turns a tank's raw audit-log rows (every column change, oldest first)
// into a readable life cycle: a list of MOVES, grouped into CYCLES by the
// job number in force at the time. Only lifecycle-relevant columns become
// moves; edits to capacity, test dates, remarks etc. are left to the
// History tab.
//
// A cycle starts whenever manual_job_number changes to a new non-empty
// value (or the tank goes to a job-less repo / lease). Everything until the
// next job change belongs to that cycle, including the Empty In / cleaning /
// repair that closes it and the return to Available.

const MOVE_FIELDS = {
  status:                    { label: "Status",              kind: "status" },
  manual_job_number:         { label: "Job",                 kind: "job" },
  customer:                  { label: "Customer",            kind: "info" },
  pol:                       { label: "POL",                 kind: "info" },
  pod:                       { label: "POD",                 kind: "info" },
  depot:                     { label: "Depot",               kind: "place" },
  depot_operator:            { label: "Depot operator",      kind: "place" },
  return_depot:              { label: "Return depot",        kind: "place" },
  depot_out_lifecycle_date:  { label: "Depot Out (export)",  kind: "date" },
  pickup_date:               { label: "Pick-up date",        kind: "date" },
  survey_offered_date:       { label: "Offered for survey",  kind: "date" },
  survey_result:             { label: "Survey result",       kind: "info" },
  survey_result_date:        { label: "Survey result date",  kind: "date" },
  survey_reject_reason:      { label: "Survey rejection",    kind: "info" },
  release_order_no:          { label: "Release order no.",   kind: "info" },
  release_order_date:        { label: "Release order date",  kind: "date" },
  fcl_gate_in_export:        { label: "FCL gate-in",         kind: "date" },
  vessel_sailing_date:       { label: "Vessel sailed",       kind: "date" },
  atd_pol:                   { label: "ATD POL",             kind: "date" },
  planned_vessel_eta:        { label: "Planned ETA",         kind: "date" },
  eta_pod:                   { label: "ETA POD",             kind: "date" },
  vessel_arrival:            { label: "Vessel arrived",      kind: "date" },
  ata_pod:                   { label: "ATA POD",             kind: "date" },
  empty_in_depot_date:       { label: "Empty In",            kind: "date" },
  clean_start_date:          { label: "Cleaning started",    kind: "date" },
  clean_end_date:            { label: "Cleaning finished",   kind: "date" },
  repair_start_date:         { label: "Repair started",      kind: "date" },
  repair_complete_date:      { label: "Repair complete",     kind: "date" },
  lease_depot_out_date:      { label: "Depot Out (lease)",   kind: "date" },
  lease_depot_in_date:       { label: "Empty In (lease)",    kind: "date" },
  lease_start_date:          { label: "Lease start",         kind: "date" },
  lease_end_date:            { label: "Lease end",           kind: "date" },
  repo_depot_out_date:       { label: "Depot Out (repo)",    kind: "date" },
  repo_depot_in_date:        { label: "Depot In (repo)",     kind: "date" },
  local_lease_rate_daily:    { label: "Lease rate ($/day)",  kind: "info" },
  bl_no:                     { label: "BL No.",              kind: "info" },
  carrier:                   { label: "Carrier",             kind: "info" },
  removed_at:                { label: "Removed from fleet",  kind: "status" },
};

export const isMoveField = (f) => f in MOVE_FIELDS;

const blank = (v) => v === null || v === undefined || String(v).trim() === "";

// One move per relevant log row. Rows written in the same second by the
// same user (one Save that touched several columns) share a `batch` so the
// UI can show them as one step.
export function buildMoves(logRows) {
  const moves = [];
  for (const r of logRows) {
    const def = MOVE_FIELDS[r.field_name];
    if (!def) continue;
    // a date/info cleared to blank is only interesting when it closes a cycle
    if (blank(r.new_value) && def.kind !== "status" && def.kind !== "job") continue;
    const at = new Date(r.changed_at);
    moves.push({
      id: r.id,
      at,
      batch: `${Math.floor(at.getTime() / 1000)}|${r.changed_by_email || ""}`,
      field: r.field_name,
      label: def.label,
      kind: def.kind,
      from: blank(r.old_value) ? "" : String(r.old_value),
      to: blank(r.new_value) ? "" : String(r.new_value),
      by: r.changed_by_email || "",
    });
  }
  return moves;
}

// Groups moves into cycles by the job in force. `currentJob` is the tank's
// job today, used when the log holds no job change at all (tank was put on
// its job before the log existed).
export function buildCycles(moves, currentJob) {
  const cycles = [];
  let job = null;         // job in force
  let cur = null;         // open cycle

  // Job in force before the first logged change: the old value of the
  // first job change, else the current job.
  const firstJobMove = moves.find((m) => m.kind === "job");
  job = firstJobMove ? firstJobMove.from : (currentJob || "");

  const open = (jobNo, at) => {
    cur = { job: jobNo || "", startedAt: at, endedAt: null, moves: [], customer: "", pol: "", pod: "", type: "" };
    cycles.push(cur);
    return cur;
  };
  cur = open(job, moves[0]?.at || null);

  const absorb = (c, m) => { c.moves.push(m); };

  // Summary (customer, route, type) is worked out from the moves that ended
  // up in the cycle, after any carrying across.
  const summarise = (c) => {
    for (const m of c.moves) {
      if (m.field === "customer" && m.to) c.customer = m.to;
      if (m.field === "pol" && m.to) c.pol = m.to;
      if (m.field === "pod" && m.to) c.pod = m.to;
      if (m.kind === "status") {
        if (m.to === "ON LEASE") c.type = "LEASE";
        else if (m.to === "MT REPO") c.type = "REPO";
        else if (["MT ALLOCATED", "DEPOT OUT", "EXPORT OUT", "FCL", "FCL LONG ON DEMURRAGE", "IN TRANSIT"].includes(m.to) && !c.type) c.type = "EXPORT";
      }
      if (m.field === "lease_depot_out_date" && !c.type) c.type = "LEASE";
      if (m.field === "repo_depot_out_date" && !c.type) c.type = "REPO";
    }
    return c;
  };

  for (const m of moves) {
    if (m.kind === "job" && m.to !== job) {
      job = m.to;
      if (m.to) {
        // A new job starts a new cycle. Columns saved in the same breath
        // (status -> MT ALLOCATED, customer, POL/POD) may have been logged a
        // moment before the job row; pull those across so the cycle is whole.
        const carried = [];
        while (cur.moves.length && cur.moves[cur.moves.length - 1].batch === m.batch) carried.unshift(cur.moves.pop());
        cur.endedAt = carried[0]?.at || m.at;
        cur = open(job, carried[0]?.at || m.at);
        carried.forEach((c) => absorb(cur, c));
      }
      // job cleared (Empty In / de-allocate): stays in the cycle it closes
    }
    absorb(cur, m);
  }
  return cycles.filter((c) => c.moves.length > 0).map(summarise);
}

// Flat rows for Excel: one line per move with the cycle's job beside it.
export function timelineRows(tankNumber, cycles) {
  const rows = [];
  cycles.forEach((c, i) => {
    c.moves.forEach((m) => {
      rows.push({
        tank: tankNumber,
        cycle: i + 1,
        job: c.job || "(no job)",
        type: c.type || "",
        when: m.at.toISOString().slice(0, 19).replace("T", " "),
        move: m.label,
        from: m.from,
        to: m.to,
        by: m.by,
      });
    });
  });
  return rows;
}
