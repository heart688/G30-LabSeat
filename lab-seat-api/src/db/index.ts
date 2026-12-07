import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { REPLAY_ENABLED } from '../config.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const defaultDataDir = path.resolve(here, '../../data')

export const DATA_DIR = process.env.LABSEAT_DATA_DIR ?? defaultDataDir
export const DB_PATH = path.join(DATA_DIR, 'labseat.db')

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  seat_id TEXT NOT NULL,
  seat_label TEXT NOT NULL,
  floor TEXT NOT NULL,
  area TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  status TEXT NOT NULL,
  release_reason TEXT,
  created_at TEXT NOT NULL,
  released_at TEXT,
  checked_in_at TEXT,
  attendance_verified_at TEXT,
  away_requested_at TEXT,
  returned_at TEXT,
  demonstration INTEGER
);

CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_seat_status ON bookings(seat_id, status);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);

CREATE TABLE IF NOT EXISTS penalty_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  booking_id TEXT NOT NULL REFERENCES bookings(id),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_penalty_user ON penalty_events(user_id, created_at);

CREATE TABLE IF NOT EXISTS detections (
  id TEXT PRIMARY KEY,
  seat_id TEXT NOT NULL,
  is_occupied INTEGER NOT NULL,
  timestamp TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_detections_seat ON detections(seat_id, timestamp);

CREATE TABLE IF NOT EXISTS empty_since (
  seat_id TEXT PRIMARY KEY,
  since TEXT NOT NULL
);
-- Attendance and verified strikes are independent of the legacy simulation tables.
CREATE TABLE IF NOT EXISTS observations (
  event_id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  seat_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('person_present', 'items_only', 'vacant', 'unknown')),
  observed_at TEXT NOT NULL,
  booking_id TEXT REFERENCES bookings(id)
);
CREATE INDEX IF NOT EXISTS idx_observations_seat_time ON observations(seat_id, observed_at DESC);

CREATE TABLE IF NOT EXISTS latest_observations (
  seat_id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES observations(event_id)
);

CREATE TABLE IF NOT EXISTS booking_evidence (
  booking_id TEXT PRIMARY KEY REFERENCES bookings(id),
  source_id TEXT,
  state TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  absence_since TEXT,
  vacancy_since TEXT,
  saw_person INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS seat_holds (
  seat_id TEXT PRIMARY KEY,
  booking_id TEXT REFERENCES bookings(id),
  reason TEXT NOT NULL,
  since TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS verified_penalties (
  booking_id TEXT PRIMARY KEY REFERENCES bookings(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL CHECK(reason = 'late'),
  verified_at TEXT NOT NULL,
  overturned_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_verified_penalties_user_time ON verified_penalties(user_id, verified_at DESC);

CREATE TABLE IF NOT EXISTS booking_reviews (
  booking_id TEXT PRIMARY KEY REFERENCES bookings(id),
  message TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'penalty_appeal',
  status TEXT NOT NULL CHECK(status IN ('pending', 'upheld', 'overturned')),
  requested_at TEXT NOT NULL,
  resolved_at TEXT,
  note TEXT
);

CREATE TABLE IF NOT EXISTS seat_clearances (
  id TEXT PRIMARY KEY,
  seat_id TEXT NOT NULL,
  note TEXT NOT NULL,
  cleared_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_mode (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  mode TEXT NOT NULL
);
`

const attendanceColumns = {
  checked_in_at: 'TEXT',
  attendance_verified_at: 'TEXT',
  away_requested_at: 'TEXT',
  returned_at: 'TEXT',
  demonstration: 'INTEGER',
} as const

let db: Database.Database | null = null

export function getDb(): Database.Database {
  if (db) return db

  fs.mkdirSync(DATA_DIR, { recursive: true })
  const connection = new Database(DB_PATH)
  try {
    connection.pragma('journal_mode = WAL')
    connection.pragma('foreign_keys = ON')
    connection.transaction(() => {
      connection.exec(SCHEMA)
      const stored = connection.prepare('SELECT mode FROM app_mode WHERE id = 1').get() as { mode: string } | undefined
      const configured = REPLAY_ENABLED ? 'replay' : 'normal'
      const hasExistingRecords = !stored && REPLAY_ENABLED && connection.prepare('SELECT 1 FROM users LIMIT 1').get()
      if ((stored && stored.mode !== configured) || hasExistingRecords) {
        throw new Error('This database belongs to a different mode. Use a separate LABSEAT_DATA_DIR for replay.')
      }
      if (!stored) connection.prepare('INSERT INTO app_mode (id, mode) VALUES (1, ?)').run(configured)
      for (const [table, columns] of Object.entries({
        bookings: attendanceColumns,
        booking_evidence: { vacancy_since: 'TEXT', source_id: 'TEXT' },
        booking_reviews: { kind: "TEXT NOT NULL DEFAULT 'penalty_appeal'" },
      })) {
        const fields = connection.pragma(`table_info(${table})`) as { name: string }[]
        const existing = new Set(fields.map(({ name }) => name))
        for (const [name, type] of Object.entries(columns)) {
          if (!existing.has(name)) connection.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`)
        }
      }
      if (!connection.prepare('SELECT 1 FROM latest_observations LIMIT 1').get()) {
        connection.exec(`INSERT INTO latest_observations (seat_id, event_id)
          SELECT seat_id, event_id FROM observations AS observation WHERE rowid = (
            SELECT newer.rowid FROM observations AS newer WHERE newer.seat_id = observation.seat_id
            ORDER BY newer.observed_at DESC, newer.rowid DESC LIMIT 1
          )`)
      }
    }).immediate()
  } catch (error) {
    connection.close()
    throw error
  }
  db = connection

  console.log(`SQLite ready at ${DB_PATH}`)
  return db
}

export function closeDb() {
  if (db) {
    db.close()
    db = null
  }
}
