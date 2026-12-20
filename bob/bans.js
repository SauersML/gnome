// Bob chooses a public guest ID. The room resolves it without exposing the IP.
const HOUR = 60 * 60 * 1000
const WEEK = 7 * 24 * HOUR
const validNetwork = value => typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value)
const validGuest = value => typeof value === 'string' && /^[0-9A-F]{8}$/.test(value)

export function initBans(sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS network_bans(network TEXT PRIMARY KEY, expires INTEGER NOT NULL)')
  sql.exec('CREATE INDEX IF NOT EXISTS ban_time ON network_bans(expires)')
  sql.exec('CREATE TABLE IF NOT EXISTS guest_network(guest TEXT PRIMARY KEY, network TEXT NOT NULL, expires INTEGER NOT NULL)')
  sql.exec('CREATE INDEX IF NOT EXISTS guest_time ON guest_network(expires)')
  sql.exec('CREATE TABLE IF NOT EXISTS guest_bans(guest TEXT PRIMARY KEY, expires INTEGER NOT NULL)')
  sql.exec('CREATE INDEX IF NOT EXISTS guest_ban_time ON guest_bans(expires)')
  // Retire rejection counts. The transcript and active bans stay intact.
  sql.exec('DROP TABLE IF EXISTS abuse_events')
}

function expire(sql, now) {
  sql.exec('DELETE FROM network_bans WHERE expires<=?', now)
  sql.exec('DELETE FROM guest_network WHERE expires<=?', now)
  sql.exec('DELETE FROM guest_bans WHERE expires<=?', now)
}

export function rememberGuest(sql, network, guest, now = Date.now()) {
  if (validGuest(guest) && validNetwork(network))
    sql.exec('INSERT OR REPLACE INTO guest_network VALUES(?,?,?)',guest,network.toLowerCase(),now+WEEK)
}

function restrict(sql, network, until) {
  sql.exec('INSERT INTO network_bans VALUES(?,?) ON CONFLICT(network) DO UPDATE SET expires=MAX(expires,excluded.expires)',network,until)
}

export function isBanned(sql, network, now = Date.now(), guest) {
  expire(sql, now)
  if (validGuest(guest)) {
    const active = sql.exec('SELECT expires FROM guest_bans WHERE guest=?', guest).toArray()[0]
    if (active) {
      if (validNetwork(network)) restrict(sql, network.toLowerCase(), active.expires)
      return true
    }
  }
  return validNetwork(network) &&
    sql.exec('SELECT 1 FROM network_bans WHERE network=?',network.toLowerCase()).toArray().length > 0
}

export function applyBan(sql, guest, now = Date.now()) {
  if (!validGuest(guest)) return false
  expire(sql,now)
  const record = sql.exec('SELECT network FROM guest_network WHERE guest=?',guest).toArray()[0]
  // A guest who posted before address mapping began can still be banned.
  // Resolve their address when they next attempt to post.
  if (!record && !sql.exec('SELECT 1 FROM turns WHERE guestId=? LIMIT 1',guest).toArray().length)
    return false
  sql.exec('INSERT OR REPLACE INTO guest_bans VALUES(?,?)',guest,now+HOUR)
  if (record) restrict(sql,record.network,now+HOUR)
  return true
}
