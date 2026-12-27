import { createAppServer } from './app.js';
import { openDatabase, slotsForToday } from './db.js';

const db = openDatabase();
slotsForToday(db);

const server = createAppServer(db);

server.listen(3000, '127.0.0.1', () => {
  console.log('Кто выгуливает Бориса: http://127.0.0.1:3000');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => db.close()));
}
