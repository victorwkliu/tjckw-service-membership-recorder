/**
 * Repeatable security migration for the development Firestore project.
 *
 * What it does, in order. Every step is idempotent: running it again after a
 * success plans zero writes.
 *   catalog        Initialize the permission index in roleCatalog/app and store
 *                  permissions only in that index (single source of truth).
 *   adminRegistry  Create or repair adminRegistry/app from the approved
 *                  administrators in users/.
 *   votingCopy     Copy legacy members/{id}.corporateVoting into
 *                  memberVoting/{id}. Never overwrites an existing document.
 *   votingClear    Remove the legacy field from member documents, only where
 *                  memberVoting already holds an identical copy that was read
 *                  from the database in this run. Opt in with --clear-legacy.
 *
 * A dry run is the default. Nothing is written without --apply, and applying to
 * a real project needs --confirm-project and --backup-confirmed (see
 * security-migration-cli.js). The planner is pure and has no Firebase imports.
 */
'use strict';

const Model = require('./church-model.js');

const PHASES = ['catalog', 'adminRegistry', 'votingCopy', 'votingClear'];
const BATCH_LIMIT = 400;

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isBlank(value) {
  return value === null || value === undefined || value === '';
}

function votingIsBlank(voting) {
  return Object.values(voting || {}).every(isBlank);
}

function stampFields(operator, now) {
  return { updatedAt: now, updatedBy: 'migration:' + operator };
}

function planCatalog(raw, ctx) {
  const findings = [];
  const writes = [];
  if (!raw) {
    findings.push({ severity: 'info', code: 'catalog-missing', message: 'roleCatalog/app does not exist. The app seeds the default catalog and its index when an administrator signs in.' });
    return { findings, writes };
  }
  const hasIndex = Model.indexShapeValid(raw.index);
  const drift = hasIndex ? Model.permissionDrift(raw) : [];
  const roleRecords = Object.values(raw.roles || {});
  const storesRolePermissions = roleRecords.some((role) => role && role.permissions);
  const legacyAdminList = Object.prototype.hasOwnProperty.call(raw, 'administratorUids');

  let source = raw;
  if (hasIndex && ctx.preferRolePermissions) {
    // The operator chose the role-level permissions over the enforced index.
    source = Object.assign({}, raw, { index: undefined });
    if (drift.length) findings.push({ severity: 'high', code: 'access-change', message: 'Role-level permissions replace the enforced index. Access changes for these roles.', drift });
  } else if (drift.length) {
    findings.push({ severity: 'warning', code: 'permission-drift', message: 'Role-level permissions disagree with the enforced index. The index stays authoritative, so no access changes.', drift });
  }
  const catalog = Model.normalizeRoleCatalog(source);
  if (!catalog) {
    const check = Model.validateRoleCatalog(source);
    findings.push({ severity: 'error', code: 'catalog-invalid', message: 'roleCatalog/app is not a valid role catalog. Fix it before migrating.', errors: check.errors });
    return { findings, writes };
  }
  const target = Model.serializeRoleCatalog(catalog);
  const indexChanged = !Model.deepEqual(raw.index || null, target.index);
  if (!hasIndex) {
    findings.push({ severity: 'info', code: 'index-missing', message: 'The permission index is missing. It will be created from the role permissions stored in the catalog. Until then only administrators can read church records.' });
  }
  if (storesRolePermissions) findings.push({ severity: 'info', code: 'role-permissions-removed', message: 'Role-level permission copies will be removed. The index is the only stored permission configuration.' });
  if (legacyAdminList) findings.push({ severity: 'info', code: 'legacy-administrator-list-removed', message: 'The administratorUids field in the catalog is legacy. adminRegistry/app replaces it.' });
  if (!hasIndex || indexChanged || storesRolePermissions || legacyAdminList) {
    writes.push({
      phase: 'catalog',
      path: 'roleCatalog/app',
      kind: 'set',
      data: Object.assign({}, target, { revision: (Number(raw.revision) || 0) + 1 }, stampFields(ctx.operator, ctx.now)),
      reason: 'Store permissions only in the enforced index'
    });
  }
  return { findings, writes };
}

function planAdminRegistry(users, registryRaw, ctx) {
  const findings = [];
  const writes = [];
  const people = Object.entries(users || {}).map(([uid, data]) => Object.assign({}, data, { uid }));
  const approved = Model.approvedAdministrators(people).map((person) => person.uid).sort();
  if (!approved.length) {
    findings.push({ severity: 'error', code: 'no-approved-administrator', message: 'No approved administrator exists. Create one in the console first; the registry cannot be empty.' });
    return { findings, writes };
  }
  if (approved.length > Model.MAX_ADMINISTRATORS) {
    findings.push({ severity: 'error', code: 'too-many-administrators', message: 'More than ' + Model.MAX_ADMINISTRATORS + ' approved administrators.' });
    return { findings, writes };
  }
  const listed = registryRaw && Array.isArray(registryRaw.uids) ? registryRaw.uids : null;
  if (!listed) {
    findings.push({ severity: 'info', code: 'registry-missing', message: 'adminRegistry/app will list ' + approved.length + ' approved administrator(s).' });
    writes.push({
      phase: 'adminRegistry',
      path: 'adminRegistry/app',
      kind: 'set',
      data: Object.assign({ uids: approved, revision: (Number(registryRaw && registryRaw.revision) || 0) + 1 }, stampFields(ctx.operator, ctx.now)),
      reason: 'Create the administrator list'
    });
    return { findings, writes };
  }
  const drift = Model.adminRegistryDrift(listed, people);
  if (drift.missing.length || drift.extra.length) {
    findings.push({ severity: 'warning', code: 'registry-drift', message: 'The administrator list does not match the approved administrators.', drift });
    writes.push({
      phase: 'adminRegistry',
      path: 'adminRegistry/app',
      kind: 'set',
      data: Object.assign({ uids: approved, revision: (Number(registryRaw.revision) || 0) + 1 }, stampFields(ctx.operator, ctx.now)),
      reason: 'Repair the administrator list'
    });
  }
  return { findings, writes };
}

function planVoting(members, memberVoting, ctx) {
  const findings = [];
  const writes = [];
  const counts = { legacy: 0, blank: 0, toCopy: 0, alreadyCopied: 0, conflicts: 0, toClear: 0, orphans: 0 };
  const copiedOrMatching = new Set();
  const ids = Object.keys(members || {}).sort();
  for (const id of ids) {
    const member = members[id];
    const legacy = member && member.corporateVoting;
    if (legacy === undefined) continue;
    counts.legacy += 1;
    if (!isPlainObject(legacy)) {
      findings.push({ severity: 'warning', code: 'voting-not-a-map', memberId: id, message: 'members/' + id + '.corporateVoting is not a map. It is left in place.' });
      continue;
    }
    if (votingIsBlank(legacy)) {
      counts.blank += 1;
      copiedOrMatching.add(id);
      continue;
    }
    const existing = memberVoting && memberVoting[id];
    if (!existing) {
      counts.toCopy += 1;
      writes.push({
        phase: 'votingCopy',
        path: 'memberVoting/' + id,
        kind: 'create',
        data: Object.assign({
          id,
          memberId: id,
          corporateVoting: Model.clone(legacy),
          archived: member.archived === true,
          createdAt: ctx.now,
          createdBy: 'migration:' + ctx.operator,
          revision: 1
        }, stampFields(ctx.operator, ctx.now)),
        reason: 'Copy legacy corporate voting fields'
      });
    } else if (Model.deepEqual(existing.corporateVoting, legacy)) {
      counts.alreadyCopied += 1;
      copiedOrMatching.add(id);
    } else {
      counts.conflicts += 1;
      findings.push({ severity: 'high', code: 'voting-conflict', memberId: id, message: 'members/' + id + ' and memberVoting/' + id + ' hold different corporate voting values. Neither is changed. Resolve by hand.' });
    }
  }
  for (const id of Object.keys(memberVoting || {})) {
    if (!members || !Object.prototype.hasOwnProperty.call(members, id)) {
      counts.orphans += 1;
      findings.push({ severity: 'info', code: 'voting-orphan', memberId: id, message: 'memberVoting/' + id + ' has no member document.' });
    }
  }
  if (ctx.clearLegacy) {
    for (const id of ids) {
      if (!copiedOrMatching.has(id)) continue;
      counts.toClear += 1;
      writes.push({
        phase: 'votingClear',
        path: 'members/' + id,
        kind: 'update',
        data: Object.assign({ revision: (Number(members[id].revision) || 0) + 1 }, stampFields(ctx.operator, ctx.now)),
        deleteFields: ['corporateVoting'],
        reason: 'Remove the legacy field after verifying memberVoting holds the same values'
      });
    }
  }
  return { findings, writes, counts };
}

/**
 * snapshot: { roleCatalog, users: {uid: data}, adminRegistry, members: {id: data}, memberVoting: {id: data} }
 * options:  { operator, now, phases, clearLegacy, preferRolePermissions }
 */
function planMigration(snapshot, options) {
  const opts = options || {};
  const ctx = {
    operator: String(opts.operator || 'unknown'),
    now: opts.now || new Date().toISOString(),
    clearLegacy: opts.clearLegacy === true,
    preferRolePermissions: opts.preferRolePermissions === true
  };
  const wanted = new Set(Array.isArray(opts.phases) && opts.phases.length ? opts.phases : PHASES.filter((phase) => phase !== 'votingClear' || ctx.clearLegacy));
  if (ctx.clearLegacy) wanted.add('votingClear');
  const unknown = [...wanted].filter((phase) => !PHASES.includes(phase));
  if (unknown.length) throw new Error('Unknown migration phase: ' + unknown.join(', '));

  const findings = [];
  let writes = [];
  const summary = {};
  if (wanted.has('catalog')) {
    const part = planCatalog(snapshot.roleCatalog, ctx);
    findings.push(...part.findings);
    writes = writes.concat(part.writes);
  }
  if (wanted.has('adminRegistry')) {
    const part = planAdminRegistry(snapshot.users, snapshot.adminRegistry, ctx);
    findings.push(...part.findings);
    writes = writes.concat(part.writes);
  }
  if (wanted.has('votingCopy') || wanted.has('votingClear')) {
    const clearCtx = Object.assign({}, ctx, { clearLegacy: wanted.has('votingClear') });
    const part = planVoting(snapshot.members, snapshot.memberVoting, clearCtx);
    findings.push(...part.findings);
    writes = writes.concat(part.writes.filter((write) => wanted.has(write.phase)));
    summary.voting = part.counts;
  }
  const blocking = findings.filter((item) => item.severity === 'error');
  const byPhase = {};
  for (const write of writes) byPhase[write.phase] = (byPhase[write.phase] || 0) + 1;
  return {
    operator: ctx.operator,
    now: ctx.now,
    phases: [...wanted],
    findings,
    blocked: blocking.length > 0,
    writes: blocking.length ? [] : writes,
    writesByPhase: blocking.length ? {} : byPhase,
    summary
  };
}

async function readSnapshot(adapter) {
  const [roleCatalog, adminRegistry, usersMap, members, memberVoting] = await Promise.all([
    adapter.readDoc('roleCatalog/app'),
    adapter.readDoc('adminRegistry/app'),
    adapter.readCollection('users'),
    adapter.readCollection('members'),
    adapter.readCollection('memberVoting')
  ]);
  return { roleCatalog, adminRegistry, users: usersMap, members, memberVoting };
}

function auditWrite(plan, phase, count, adapter) {
  const stamp = plan.now.replace(/[^0-9A-Za-z]/g, '');
  const id = 'migration_' + phase + '_' + stamp;
  return {
    phase: 'audit',
    path: 'auditLogs/' + id,
    kind: 'create',
    data: {
      id,
      actorUid: 'migration:' + plan.operator,
      action: 'migration.' + phase,
      at: plan.now,
      serverAt: adapter.serverTimestamp(),
      area: 'migration',
      details: { writes: count }
    }
  };
}

async function applyPlan(adapter, plan) {
  if (plan.blocked) throw new Error('The plan has blocking findings. Nothing was written.');
  const applied = {};
  for (const phase of PHASES) {
    const phaseWrites = plan.writes.filter((write) => write.phase === phase);
    if (!phaseWrites.length) continue;
    for (let i = 0; i < phaseWrites.length; i += BATCH_LIMIT) {
      await adapter.commit(phaseWrites.slice(i, i + BATCH_LIMIT));
    }
    await adapter.commit([auditWrite(plan, phase, phaseWrites.length, adapter)]);
    applied[phase] = phaseWrites.length;
  }
  return applied;
}

/**
 * Dry run unless options.apply is true. After applying, the database is read
 * again and re-planned. `remaining.writes` is empty when the run converged.
 */
async function runMigration(adapter, options) {
  const opts = options || {};
  const before = await readSnapshot(adapter);
  const plan = planMigration(before, opts);
  const result = { plan, applied: null, remaining: null, dryRun: opts.apply !== true };
  if (opts.apply !== true || plan.blocked) return result;
  result.applied = await applyPlan(adapter, plan);
  const after = await readSnapshot(adapter);
  result.remaining = planMigration(after, Object.assign({}, opts, { now: new Date().toISOString() }));
  return result;
}

module.exports = {
  PHASES,
  planCatalog,
  planAdminRegistry,
  planVoting,
  planMigration,
  readSnapshot,
  applyPlan,
  runMigration
};
