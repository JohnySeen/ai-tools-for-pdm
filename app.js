import { createServer } from 'node:http';
import { bookSlot, slotsForToday, lastFeeding, recordFeeding } from './db.js';
import { readFileSync } from 'node:fs';
import { renderPage } from './page.js';

const stylesheet = readFileSync(new URL('./public/style.css', import.meta.url), 'utf8');

function sendPage(response, status, db, message = '', isError = false) {
  const html = renderPage({ ...slotsForToday(db), lastFeeding: lastFeeding(db) }, message, isError);
  response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(html);
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 8192) throw new Error('Слишком большой запрос');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createAppServer(db) {
  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (request.method === 'GET' && url.pathname === '/') {
        const state = slotsForToday(db);
        const booked = state.slots.find((slot) => String(slot.id) === url.searchParams.get('booked') && slot.booked_by !== null);
        const feeding = lastFeeding(db);
        const message = booked ? `Вы записаны на прогулку в ${booked.slot_time}: ${booked.booked_by}.`
          : feeding && String(feeding.id) === url.searchParams.get('fed') ? 'Кормление отмечено. Карточка обновлена.' : '';
        sendPage(response, 200, db, message);
        return;
      }
      if (request.method === 'GET' && url.pathname === '/style.css') {
        response.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
        response.end(stylesheet);
        return;
      }
      if (request.method === 'POST' && ['/book', '/feed'].includes(url.pathname)) {
        if (request.headers['content-type']?.split(';')[0].trim() !== 'application/x-www-form-urlencoded') {
          sendPage(response, 415, db, 'Не удалось прочитать форму. Обновите страницу и попробуйте ещё раз.', true);
          return;
        }
        let form;
        try { form = new URLSearchParams(await readBody(request)); }
        catch {
          sendPage(response, 400, db, 'Слишком большой запрос. Сократите ФИО и попробуйте ещё раз.', true);
          return;
        }
        const rawId = form.get('slot_id') ?? '';
        const id = /^\d+$/.test(rawId) ? Number(rawId) : NaN;
        const result = url.pathname === '/feed'
          ? recordFeeding(db, form.get('employee_name'))
          : bookSlot(db, id, form.get('employee_name'));
        if (result.status === 201) {
          const location = result.feeding ? `/?fed=${result.feeding.id}` : `/?booked=${result.slot.id}`;
          response.writeHead(303, { Location: location, 'Cache-Control': 'no-store' });
          response.end();
        } else {
          sendPage(response, result.status, db, result.message, true);
        }
        return;
      }
      if (request.method === 'GET' && url.pathname === '/api/slots') {
        sendJson(response, 200, slotsForToday(db));
        return;
      }
      const booking = request.url.match(/^\/api\/slots\/([^/]+)\/book$/);
      if (request.method === 'POST' && booking) {
        if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
          sendJson(response, 415, { message: 'Отправьте запрос в формате application/json' });
          return;
        }
        let body;
        try {
          body = JSON.parse(await readBody(request));
        } catch {
          sendJson(response, 400, { message: 'Ожидается корректный JSON размером не более 8 КБ' });
          return;
        }
        const id = /^\d+$/.test(booking[1]) ? Number(booking[1]) : NaN;
        const { status, ...result } = bookSlot(db, id, body?.employee_name);
        sendJson(response, status, result);
        return;
      }
      sendJson(response, 404, { message: 'Не найдено' });
    } catch (error) {
      console.error(error);
      sendJson(response, 500, { message: 'Не удалось выполнить запрос. Попробуйте ещё раз.' });
    }
  });
}
