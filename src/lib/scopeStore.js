// App-wide holder for the signed-in user's region scope (see lib/scope.js).
// Set once by App after login; read by the stage tabs, Tank Detail and the
// write helpers so an out-of-scope edit is stopped with a clear message
// before it reaches the database (which refuses it anyway - Inventory 074).
import { inScope, scopeFromProfile, scopeLabel, SCOPE_DENIED, portCountry } from "./scope.js";

const store = { scope: scopeFromProfile(null), portMap: {}, userId: null };

export function setScopeContext({ profile, portMap, userId }) {
  store.scope = scopeFromProfile(profile);
  store.portMap = portMap || {};
  store.userId = userId || null;
}
export function currentScope() { return store.scope; }
// ISO2 country of a port / depot name from the port master loaded at login (null when unknown)
export function portIso(p) { return portCountry(p, store.portMap); }
export function currentScopeLabel() { return scopeLabel(store.scope); }

// tank = app object (camelCase)
export function tankInScope(tank) {
  if (!tank) return true;
  return inScope(store.scope, { pol: tank.pol, pod: tank.pod, extraCountry: tank.country || tank.depot, customer: tank.customer }, store.portMap, store.userId);
}
export function assertTankInScope(tank) {
  if (!tankInScope(tank)) throw new Error(SCOPE_DENIED);
}
export { SCOPE_DENIED };
