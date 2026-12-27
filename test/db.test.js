import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { currentDate, openDatabase, slotsForToday, slotTimes } from '../db.js';

test('SQLite: схема из spec.md, пять слотов, повторная инициализация и открытие файла', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'boris-db-test-')), 'test.sqlite');
  let db = openDatabase(path);
  try {
    const spec = readFileSync(new URL('../spec.md', import.meta.url), 'utf8');
    const normalize = (sql) => sql.replace('IF NOT EXISTS ', '').replace(/\s+/g, ' ').trim().replace(/;$/, '');
    for (const table of ['walk_slots', 'feedings']) {
      const expected = spec.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\([\\s\\S]*?;`))[0];
      const actual = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table).sql;
      assert.equal(normalize(actual), normalize(expected));
    }
    const first = slotsForToday(db);
    assert.equal(first.date, currentDate());
    assert.deepEqual(first.slots.map((slot) => slot.slot_time), slotTimes);
    assert.ok(first.slots.every((slot) => slot.booked_by === null && slot.booked_at === null));
    assert.deepEqual(slotsForToday(db), first);
    db.close();
    db = openDatabase(path);
    assert.deepEqual(slotsForToday(db), first);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM walk_slots').get().count, 5);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM feedings').get().count, 0);
  } finally {
    db.close();
  }
});

test('текущая дата вычисляется по московскому времени на границе суток', () => {
  assert.equal(currentDate(new Date('2026-12-28T20:59:59Z')), '2026-12-28');
  assert.equal(currentDate(new Date('2026-12-28T21:00:00Z')), '2026-12-29');
});
