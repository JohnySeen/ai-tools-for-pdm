import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createAppServer } from '../app.js';
import { openDatabase, lastFeeding, recordFeeding, slotsForToday } from '../db.js';

test('кормление: пустое состояние, валидация, последняя отметка, время и сохранение в SQLite', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'boris-feeding-test-')), 'test.sqlite');
  const db = openDatabase(path);
  const server = createAppServer(db);
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = `http://127.0.0.1:${server.address().port}`;
    const page = async () => (await fetch(url)).text();
    const count = () => db.prepare('SELECT COUNT(*) AS count FROM feedings').get().count;
    const slots = slotsForToday(db);
    assert.equal(lastFeeding(db), null);
    assert.match(await page(), /Кормление пока не отмечали/);
    for (const name of [null, 123, {}, '', ' \t\n ']) {
      assert.equal(recordFeeding(db, name).status, 400);
    }
    const submit = (name) => fetch(`${url}/feed`, {
      method: 'POST', body: new URLSearchParams({ employee_name: name }), redirect: 'manual',
    });
    const invalid = await submit('   ');
    assert.equal(invalid.status, 400);
    assert.match(await invalid.text(), /Введите непустое ФИО для отметки кормления/);
    assert.equal(count(), 0);

    const result = await submit('  Анна \t Тестова  ');
    assert.equal(result.status, 303);
    const first = lastFeeding(db);
    assert.equal(first.employee_name, 'Анна Тестова');
    assert.ok(Number.isFinite(Date.parse(first.fed_at)));
    const confirmed = await (await fetch(new URL(result.headers.get('location'), url))).text();
    assert.match(confirmed, /Кормление отмечено. Карточка обновлена/);
    assert.ok(confirmed.includes(`datetime="${first.fed_at}"`));
    assert.match(confirmed, /Анна Тестова/);
    await page();
    assert.equal(count(), 1, 'обновление страницы не добавляет отметку');

    const next = await submit('Илья <Примеров>');
    assert.equal(next.status, 303);
    const latest = lastFeeding(db);
    assert.ok(latest.id > first.id);
    const html = await page();
    const card = html.match(/<section class="feeding"[\s\S]*?<\/section>/)[0];
    assert.match(card, /Илья &lt;Примеров&gt;/);
    assert.doesNotMatch(card, /Илья <Примеров>|Анна Тестова/);
    const expectedTime = new Intl.DateTimeFormat('ru-RU', {
      timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(new Date(latest.fed_at));
    assert.ok(card.includes(expectedTime));
    assert.equal(count(), 2);
    const reopened = openDatabase(path);
    try { assert.deepEqual(lastFeeding(reopened), latest); }
    finally { reopened.close(); }
    assert.deepEqual(slotsForToday(db), slots, 'кормление не меняет прогулки');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});
