/**
 * Write one row to audit_log using the supplied pool or transaction connection.
 * Errors intentionally propagate so callers can abort the related mutation.
 */
async function auditLog(
  db,
  user,
  action,
  entity,
  entityId,
  entityLabel,
  changes = null,
) {
  await db.execute(
    `INSERT INTO audit_log (user_id, username, action, entity, entity_id, entity_label, changes)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      user?.id ?? null,
      user?.username ?? "system",
      action,
      entity,
      entityId ?? null,
      entityLabel,
      changes ? JSON.stringify(changes) : null,
    ],
  );
}

module.exports = { auditLog };
