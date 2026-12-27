import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export const databasePath = fileURLToPath(new URL('./boris.sqlite', import.meta.url));
export const slotTimes = ['09:00', '11:00', '13:00', '15:00', '17:00'];

function normalizedName(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : '';
}

export function currentDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const value = (type) => parts.find((part) => part.type === type).value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}

export function openDatabase(path = databasePath) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(`
CREATE TABLE IF NOT EXISTS walk_slots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  walk_date TEXT NOT NULL,
  slot_time TEXT NOT NULL,
  booked_by TEXT,
  booked_at TEXT,
  UNIQUE (walk_date, slot_time),
  CHECK (
    (booked_by IS NULL AND booked_at IS NULL)
    OR
    (booked_by IS NOT NULL AND booked_at IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS feedings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_name TEXT NOT NULL,
  fed_at TEXT NOT NULL
);
  `);
  return db;
}

export function slotsForToday(db) {
  const date = currentDate();
  const insert = db.prepare(`
    INSERT INTO walk_slots (walk_date, slot_time) VALUES (?, ?)
    ON CONFLICT (walk_date, slot_time) DO NOTHING
  `);
  db.exec('BEGIN');
  try {
    for (const time of slotTimes) insert.run(date, time);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  const slots = db.prepare(`
    SELECT id, walk_date, slot_time, booked_by, booked_at
    FROM walk_slots WHERE walk_date = ? ORDER BY slot_time
  `).all(date);
  return { date, slots };
}

export function bookSlot(db, id, employeeName) {
  if (!Number.isSafeInteger(id) || id < 1) {
    return { status: 400, message: 'Некорректный номер слота' };
  }
  const name = normalizedName(employeeName);
  if (!name) {
    return { status: 400, message: 'Введите непустое ФИО' };
  }
  const date = currentDate();
  // Условие проверяется SQLite в той же операции, которая записывает ФИО.
  const slot = db.prepare(`
    UPDATE walk_slots SET booked_by = ?, booked_at = ?
    WHERE id = ? AND walk_date = ? AND booked_by IS NULL
    RETURNING id, walk_date, slot_time, booked_by, booked_at
  `).get(name, new Date().toISOString(), id, date);
  if (slot) return { status: 201, message: 'Вы записаны на прогулку', slot };

  const existing = db.prepare('SELECT id FROM walk_slots WHERE id = ? AND walk_date = ?').get(id, date);
  return existing
    ? { status: 409, message: 'Этот слот уже занят. Выберите другой свободный слот.' }
    : { status: 404, message: 'Слот на текущую дату не найден' };
}

export function lastFeeding(db) {
  return db.prepare('SELECT id, employee_name, fed_at FROM feedings ORDER BY id DESC LIMIT 1').get() ?? null;
}

export function recordFeeding(db, employeeName) {
  const name = normalizedName(employeeName);
  if (!name) return { status: 400, message: 'Введите непустое ФИО для отметки кормления' };
  const feeding = db.prepare(`
    INSERT INTO feedings (employee_name, fed_at) VALUES (?, ?)
    RETURNING id, employee_name, fed_at
  `).get(name, new Date().toISOString());
  return { status: 201, message: 'Кормление отмечено', feeding };
}
