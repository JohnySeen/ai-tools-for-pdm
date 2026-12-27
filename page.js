function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

export function renderPage(state, message = '', isError = false) {
  const feeding = state.lastFeeding;
  const feedingDetails = feeding
    ? `<p class="feeding-details"><time datetime="${escapeHtml(feeding.fed_at)}">${escapeHtml(new Intl.DateTimeFormat('ru-RU', {
      timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(new Date(feeding.fed_at)))}</time> · <span class="booked-name">${escapeHtml(feeding.employee_name)}</span></p>`
    : '<p class="feeding-details">Кормление пока не отмечали.</p>';
  const date = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', year: 'numeric',
  }).format(new Date(`${state.date}T12:00:00+03:00`));
  const cards = state.slots.map((slot) => {
    const booked = slot.booked_by !== null;
    return `<li class="slot ${booked ? 'booked' : 'free'}">
      <div class="slot-heading">
        <h3><time datetime="${escapeHtml(state.date)}T${escapeHtml(slot.slot_time)}:00+03:00">${escapeHtml(slot.slot_time)}</time></h3>
        <span class="badge">${booked ? 'Занят' : 'Свободен'}</span>
      </div>
      ${booked
        ? `<p class="booked-name">${escapeHtml(slot.booked_by)}</p><p class="slot-note">На прогулку с Борисом</p>`
        : `<form action="/book" method="post">
          <input type="hidden" name="slot_id" value="${slot.id}">
          <label for="name-${slot.id}">ФИО для прогулки в ${escapeHtml(slot.slot_time)}</label>
          <div class="form-row">
            <input id="name-${slot.id}" name="employee_name" type="text" placeholder="Анна Тестова" required autocomplete="off" aria-describedby="synthetic-note">
            <button type="submit">Записаться в ${escapeHtml(slot.slot_time)}</button>
          </div>
        </form>`}
    </li>`;
  }).join('');

  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Кто выгуливает Бориса</title>
  <link rel="stylesheet" href="/style.css">
</head>
<body>
  <main>
    <header>
      <p class="eyebrow">Догяндекс · офисные прогулки</p>
      <h1>Кто выгуливает Бориса <span aria-hidden="true">🐕</span></h1>
      <p class="intro">Борис ждёт прогулки. Выберите свободное время и запишитесь.</p>
    </header>
    <section aria-labelledby="today-heading">
      <div class="section-heading">
        <div><p class="eyebrow">Сегодня · московское время</p><h2 id="today-heading"><time datetime="${escapeHtml(state.date)}">${escapeHtml(date)}</time></h2></div>
        <span class="count">${state.slots.filter((slot) => slot.booked_by === null).length} из 5 свободны</span>
      </div>
      <p id="synthetic-note" class="hint">Учебный проект: используйте только синтетические ФИО, например «Анна Тестова».</p>
      ${message ? `<div class="message ${isError ? 'error' : 'success'}" role="${isError ? 'alert' : 'status'}">${escapeHtml(message)}</div>` : ''}
      <ul class="slots">${cards}</ul>
    </section>
    <section class="feeding" aria-labelledby="feeding-heading">
      <h2 id="feeding-heading">Последнее кормление</h2>
      ${feedingDetails}
      <p class="slot-note">Время по Москве</p>
      <form action="/feed" method="post">
        <label for="feeding-name">ФИО сотрудника, который покормил Бориса</label>
        <div class="form-row">
          <input id="feeding-name" name="employee_name" type="text" placeholder="Илья Примеров" required autocomplete="off" aria-describedby="synthetic-note">
          <button type="submit">Отметить кормление</button>
        </div>
      </form>
    </section>
    <footer>Одна прогулка — один сотрудник. Запись сохраняется после обновления страницы.</footer>
  </main>
</body>
</html>`;
}
