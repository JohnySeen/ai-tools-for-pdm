import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { createAppServer } from '../app.js';
import { currentDate, openDatabase, slotsForToday } from '../db.js';

function testPath() {
  return join(mkdtempSync(join(tmpdir(), 'boris-booking-test-')), 'test.sqlite');
}

test('HTML-форма: подтверждение через redirect, конфликт устаревшей формы и безопасное отображение ФИО', async () => {
  const db = openDatabase(testPath());
  const server = createAppServer(db);
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = `http://127.0.0.1:${server.address().port}`;
    const initial = await fetch(url);
    assert.match(initial.headers.get('content-type'), /text\/html/);
    const html = await initial.text();
    assert.equal((html.match(/<li class="slot /g) ?? []).length, 5);
    const id = slotsForToday(db).slots[0].id;
    const submit = (name) => fetch(`${url}/book`, {
      method: 'POST', body: new URLSearchParams({ slot_id: String(id), employee_name: name }), redirect: 'manual',
    });
    assert.equal((await submit('   ')).status, 400);
    const result = await submit('Анна <Тестова>');
    assert.equal(result.status, 303);
    const confirmed = await (await fetch(new URL(result.headers.get('location'), url))).text();
    assert.match(confirmed, /Вы записаны на прогулку/);
    assert.match(confirmed, /Анна &lt;Тестова&gt;/);
    assert.doesNotMatch(confirmed, /Анна <Тестова>/);
    assert.doesNotMatch(confirmed, new RegExp(`name="slot_id" value="${id}"`));
    const conflict = await submit('Илья Примеров');
    assert.equal(conflict.status, 409);
    assert.match(await conflict.text(), /Этот слот уже занят/);
    const refreshed = await (await fetch(url)).text();
    assert.match(refreshed, /Анна &lt;Тестова&gt;/);
    assert.equal((await fetch(`${url}/style.css`)).status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});

test('HTTP: проверка ввода, запись, конфликт, сохранение и запрет прошлой даты', async () => {
  const path = testPath();
  const db = openDatabase(path);
  const server = createAppServer(db);
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = `http://127.0.0.1:${server.address().port}`;
    const first = await (await fetch(`${url}/api/slots`)).json();
    const id = first.slots[0].id;
    const book = async (target, body, raw = false) => {
      const response = await fetch(`${url}/api/slots/${target}/book`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: raw ? body : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    };
    for (const body of [null, {}, [], { employee_name: 123 }, { employee_name: ' \t\n ' }]) {
      assert.equal((await book(id, body)).status, 400);
    }
    assert.equal((await book(id, '{', true)).status, 400);
    assert.equal((await book('bad', { employee_name: 'Анна Тестова' })).status, 400);
    assert.ok(slotsForToday(db).slots.every((slot) => slot.booked_by === null));

    const normalized = await book(first.slots[1].id, { employee_name: '  Анна \t Тестова  ' });
    assert.equal(normalized.status, 201);
    assert.equal(normalized.body.slot.booked_by, 'Анна Тестова');

    const results = await Promise.all([
      book(id, { employee_name: '  Анна   Тестова  ' }),
      book(id, { employee_name: 'Илья Примеров' }),
    ]);
    assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
    const winner = results.find((result) => result.status === 201).body.slot;
    assert.ok(['Анна Тестова', 'Илья Примеров'].includes(winner.booked_by));
    assert.ok(Number.isFinite(Date.parse(winner.booked_at)));
    const conflict = await book(id, { employee_name: 'Пётр Тестов' });
    assert.equal(conflict.status, 409);
    assert.match(conflict.body.message, /уже занят/);
    const refreshed = await (await fetch(`${url}/api/slots`)).json();
    assert.deepEqual(refreshed.slots[0], winner);
    const reopened = openDatabase(path);
    try {
      assert.deepEqual(JSON.parse(JSON.stringify(slotsForToday(reopened).slots[0])), winner);
    } finally { reopened.close(); }

    const old = db.prepare('INSERT INTO walk_slots (walk_date, slot_time) VALUES (?, ?)').run('2000-01-01', '09:00');
    assert.equal((await book(Number(old.lastInsertRowid), { employee_name: 'Анна Тестова' })).status, 404);
    assert.equal((await book(999999, { employee_name: 'Анна Тестова' })).status, 404);
    assert.equal(db.prepare('SELECT booked_by FROM walk_slots WHERE id = ?').get(old.lastInsertRowid).booked_by, null);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});

test('два независимых подключения SQLite конкурируют за один слот', async () => {
  const path = testPath();
  const db = openDatabase(path);
  const id = slotsForToday(db).slots[0].id;
  const workers = [];
  try {
    for (const name of ['Анна Тестова', 'Илья Примеров']) {
      const worker = new Worker(`
        const { parentPort, workerData } = require('node:worker_threads');
        (async () => {
          const { openDatabase, bookSlot } = await import(workerData.module);
          const db = openDatabase(workerData.path);
          parentPort.once('message', () => {
            try { parentPort.postMessage(bookSlot(db, workerData.id, workerData.name)); }
            finally { db.close(); }
          });
          parentPort.postMessage('ready');
        })();
      `, { eval: true, workerData: { module: new URL('../db.js', import.meta.url).href, path, id, name } });
      workers.push(worker);
      assert.deepEqual(await once(worker, 'message'), ['ready']);
    }
    const pending = workers.map((worker) => once(worker, 'message'));
    workers.forEach((worker) => worker.postMessage('book'));
    const results = (await Promise.all(pending)).map(([result]) => result);
    assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
    const winner = results.find((result) => result.status === 201).slot;
    const saved = db.prepare('SELECT * FROM walk_slots WHERE id = ?').get(id);
    assert.equal(saved.walk_date, currentDate());
    assert.equal(saved.booked_by, winner.booked_by);
    assert.equal(saved.booked_at, winner.booked_at);
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
    db.close();
  }
});
