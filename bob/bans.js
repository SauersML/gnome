// Only the server supplies the opaque network digest and guest ID. Never store
// prompts or IP addresses here. The room serializes these synchronous calls.
const WINDOW = 10 * 60 * 1000
const DURATION = 60 * 60 * 1000
const MAX_EVENTS = 4096
const MAX_BANS = 512
const validNetwork = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value)
const validGuest = (value) => typeof value === 'string' && /^[0-9A-F]{8}$/.test(value)

export function initBans(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS abuse_events(
    id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, network TEXT NOT NULL,
    guest TEXT NOT NULL, ambiguous INTEGER NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('slur','repeat'))
  )`)
  sql.exec('CREATE INDEX IF NOT EXISTS abuse_time ON abuse_events(ts)')
  sql.exec('CREATE INDEX IF NOT EXISTS abuse_guest ON abuse_events(guest,network)')
  sql.exec(
    'CREATE TABLE IF NOT EXISTS network_bans(network TEXT PRIMARY KEY, expires INTEGER NOT NULL)',
  )
  sql.exec('CREATE INDEX IF NOT EXISTS ban_time ON network_bans(expires)')
}

function expire(sql, now) {
  sql.exec('DELETE FROM abuse_events WHERE ts<=?', now - WINDOW)
  sql.exec('DELETE FROM network_bans WHERE expires<=?', now)
}

function active(sql, network) {
  return sql.exec('SELECT 1 FROM network_bans WHERE network=?', network).toArray().length > 0
}

export function isBanned(sql, network, now = Date.now()) {
  expire(sql, now)
  return validNetwork(network) && active(sql, network.toLowerCase())
}

export function noteAbuse(sql, network, viewerId, kind, now = Date.now()) {
  if (!validNetwork(network) || !validGuest(viewerId) || (kind !== 'slur' && kind !== 'repeat'))
    return false
  if (isBanned(sql, network, now)) return false
  network = network.toLowerCase()
  // Preserve the ambiguity marker for this ID even when an older event
  // later falls out of the bounded event log.
  const collision =
    sql
      .exec('SELECT 1 FROM abuse_events WHERE guest=? AND network<>? LIMIT 1', viewerId, network)
      .toArray().length > 0
  if (collision)
    sql.exec('UPDATE abuse_events SET ambiguous=1 WHERE guest=? AND ambiguous=0', viewerId)
  sql.exec(
    'INSERT INTO abuse_events(ts,network,guest,kind,ambiguous) VALUES(?,?,?,?,?)',
    now,
    network,
    viewerId,
    kind,
    Number(collision),
  )
  sql.exec(
    'DELETE FROM abuse_events WHERE id <= (SELECT MAX(id) FROM abuse_events) - ?',
    MAX_EVENTS,
  )
  return true
}

// Browser IDs can rotate. Count rejected requests per network and present
// one recent ID per network to Bob. Reject an ambiguous ID even if just one
// of the networks involved would have crossed the abuse threshold.
function candidates(sql, now) {
  expire(sql, now)
  return sql
    .exec(
      `
    WITH totals AS (
      SELECT network, MAX(id) AS latest, SUM(kind='slur') AS slurs, SUM(kind='repeat') AS repeats
      FROM abuse_events WHERE ts<=? GROUP BY network HAVING slurs>=2 OR repeats>=4
    )
    SELECT e.guest AS guestId,t.network,t.slurs,t.repeats FROM totals t
    JOIN abuse_events e ON e.id=t.latest
    WHERE e.ambiguous=0 AND NOT EXISTS(SELECT 1 FROM network_bans b WHERE b.network=t.network)
    ORDER BY t.latest DESC`,
      now,
    )
    .toArray()
}

export function eligibleBans(sql, now = Date.now()) {
  return candidates(sql, now).map(({ guestId, slurs, repeats }) => ({ guestId, slurs, repeats }))
}

export function applyBan(sql, guestId, now = Date.now()) {
  if (!validGuest(guestId)) return false
  const target = candidates(sql, now).find((row) => row.guestId === guestId)
  if (!target) return false
  return (
    sql
      .exec(
        `INSERT INTO network_bans(network,expires)
    SELECT ?,? WHERE (SELECT COUNT(*) FROM network_bans) < ?
    ON CONFLICT(network) DO NOTHING RETURNING 1`,
        target.network,
        now + DURATION,
        MAX_BANS,
      )
      .toArray().length === 1
  )
}
